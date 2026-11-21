package local.ops;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import java.io.*;
import java.net.BindException;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.*;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * 模拟 ERP（金蝶 K3Cloud，本地联调用）。
 * 接口清单照 E:\wms_yini application-cs.yml 的 kerp.* 与 erp.url；返回格式照 WMS 的解析代码：
 * KingDeeErpUtil.klogin 取 Context.SessionId / KDSVCSessionId，ErpApiFactory 等取 ResponseStatus.IsSuccess
 * （LJBusinessService.Save、YNBusinessService.Save 判断 "1"，其余判断 "true"）、SuccessEntitys[0].Number，
 * DynamicFormService.Save 取 Result.ResponseStatus / Result.NeedReturnData[0].FEntity。
 */
final class ErpMock implements AutoCloseable {
    static final int MAX_BODY = 16 * 1024 * 1024;
    private static final int MAX_REQUESTS = 300;
    private static final int MAX_STORED = 1024 * 1024;
    static final List<String> MODES = Arrays.asList("success", "fail", "http500", "timeout", "custom");
    private static final Pattern FORM_ID = Pattern.compile("\"(?:formid|FormId|formId)\"\\s*:\\s*\"([^\"]+)\"|\"parameters\"\\s*:\\s*\\[\\s*\"([A-Za-z][A-Za-z0-9_]*)\"");
    private static final String[] BILL_KEYS = {"FBillNo", "mesNo", "billNo", "BillNo", "MesBillNo", "poCode", "FNumber", "Number"};
    private static final Pattern COOKIE_SESSION = Pattern.compile("kdservice-sessionid=([^;\\s]+)");

    enum Style { LOGIN, STATUS_TRUE, STATUS_ONE, RESULT, MATERIAL, QUERY, MES }

    static final class Endpoint {
        final String id, label, service, match;
        final Style style;
        final List<Map<String, Object>> keys = new ArrayList<>();
        volatile String mode = "success";
        volatile String customBody = "";
        volatile String failMessage = "模拟 ERP 校验失败";
        int count;
        Endpoint(String id, String label, String service, String match, Style style, String... keyPathNote) {
            this.id = id; this.label = label; this.service = service; this.match = match.toLowerCase(Locale.ROOT); this.style = style;
            for (int i = 0; i < keyPathNote.length; i += 3) keys.add(OpsServer.map("key", keyPathNote[i], "path", keyPathNote[i + 1], "note", keyPathNote[i + 2]));
        }
    }

    private final List<Endpoint> endpoints = new ArrayList<>();
    private final Deque<Map<String, Object>> requests = new ArrayDeque<>();
    private final Set<String> sessions = Collections.synchronizedSet(new LinkedHashSet<>());
    private final int port;
    private final String bind;
    private HttpServer server;
    private ExecutorService executor;
    private String serverError;
    private int sequence, billSequence;

    ErpMock(int port, String bind) {
        this.port = port; this.bind = bind;
        String lj = "/k3cloud/LJXNY.K3Cloud.BOS.WebApi.LJBusinessService.";
        String ljScm = "/K3Cloud/LJXNY.K3.SCM.WebAPI.ServiceStub.BusinessService.";
        String yn = "/k3cloud/YNRP.K3.BOS.WebApi.ServicesStub.YNBusinessService.";
        String ynStub = "/K3Cloud/YNRP.K3.BOS.WebApi.ServicesStub.";
        String dyn = "/K3Cloud/Kingdee.BOS.WebApi.ServicesStub.DynamicFormService.";
        endpoints.add(new Endpoint("login", "登录", "AuthService.LoginByAppSecret", "AuthService.LoginByAppSecret", Style.LOGIN,
                "login", "/k3cloud/Kingdee.BOS.WebApi.ServicesStub.AuthService.LoginByAppSecret.common.kdsvc", "登录"));
        endpoints.add(new Endpoint("ljSave", "生产汇报单保存", "LJBusinessService.Save", "LJBusinessService.Save,", Style.STATUS_ONE,
                "bill", lj + "Save,LJXNY.K3Cloud.BOS.WebApi.common.kdsvc", "单据保存",
                "erpProduction", lj + "Save,LJXNY.K3Cloud.BOS.WebApi.common.kdsvc", "生产汇报"));
        endpoints.add(new Endpoint("ljCommonSave", "其他出库 / 盘亏 / 盘盈 / 状态转换", "LJBusinessService.commonSave", "LJBusinessService.commonSave", Style.STATUS_TRUE,
                "erpOtherOutboundOrder", lj + "commonSave,LJXNY.K3Cloud.BOS.WebApi.common.kdsvc", "其他出库单",
                "erpInventoryLossOrder", lj + "commonSave,LJXNY.K3Cloud.BOS.WebApi.common.kdsvc", "盘亏单",
                "erpInventorySurplusOrder", lj + "commonSave,LJXNY.K3Cloud.BOS.WebApi.common.kdsvc", "盘盈单",
                "wToStatus", lj + "commonSave,LJXNY.K3Cloud.BOS.WebApi.common.kdsvc", "状态转换单"));
        endpoints.add(new Endpoint("ljUnAudit", "单据反审核删除", "LJBusinessService.commonUnAudit", "LJBusinessService.commonUnAudit", Style.STATUS_TRUE,
                "documentDeletion", lj + "commonUnAudit,LJXNY.K3Cloud.BOS.WebApi.common.kdsvc", "单据删除"));
        endpoints.add(new Endpoint("ynQuery", "物料查询", "YNBusinessService.Query", "YNBusinessService.Query", Style.MATERIAL,
                "sysItem", "/K3Cloud/YNRP.K3.BOS.WebApi.ServicesStub.YNBusinessService.Query,YNRP.K3.BOS.WebApi.ServicesStub.common.kdsvc", "物料基本单位"));
        endpoints.add(new Endpoint("ynSave", "生产入库汇报", "YNBusinessService.Save", "YNBusinessService.Save,", Style.STATUS_ONE,
                "productionReceipt", "/K3Cloud/YNRP.K3.BOS.WebApi.ServicesStub.YNBusinessService.Save,YNRP.K3.BOS.WebApi.ServicesStub.common.kdsvc", "生产入库汇报"));
        endpoints.add(new Endpoint("ynCommonSave", "其他入库 / 组织间调拨", "YNBusinessService.commonSave", "YNBusinessService.commonSave", Style.STATUS_TRUE,
                "erpOtherInboundOrder", yn + "commonSave,YNRP.K3.BOS.WebApi.ServicesStub.common.kdsvc", "其他入库单",
                "inOrganization", yn + "commonSave,YNRP.K3.BOS.WebApi.ServicesStub.common.kdsvc", "直接调拨（组织间）"));
        endpoints.add(new Endpoint("ynPush", "下推（YN）", "YNRP BusinessService.ExcutePushService", "YNRP.K3.BOS.WebApi.ServicesStub.BusinessService.ExcutePushService", Style.STATUS_TRUE,
                "saleOutBoundOrder", ynStub + "BusinessService.ExcutePushService,YNRP.K3.BOS.WebApi.ServicesStub.common.kdsvc", "销售出库单",
                "productionReceiptAc", ynStub + "BusinessService.ExcutePushService,YNRP.K3.BOS.WebApi.ServicesStub.common.kdsvc", "生产入库",
                "productionRtnMaterial", ynStub + "BusinessService.ExcutePushService,YNRP.K3.BOS.WebApi.ServicesStub.common.kdsvc", "生产退料单"));
        endpoints.add(new Endpoint("ljPush", "下推（LJ）", "LJXNY BusinessService.ExcutePushService", "LJXNY.K3.SCM.WebAPI.ServiceStub.BusinessService.ExcutePushService", Style.STATUS_TRUE,
                "materialReq", ljScm + "ExcutePushService,LJXNY.K3.SCM.WebAPI.ServiceStub.common.kdsvc", "领料申请",
                "directAllocation", ljScm + "ExcutePushService,LJXNY.K3.SCM.WebAPI.ServiceStub.common.kdsvc", "直接调拨",
                "productionWarehous", ljScm + "ExcutePushService,LJXNY.K3.SCM.WebAPI.ServiceStub.common.kdsvc", "生产入库",
                "saleReturnOrder", ljScm + "ExcutePushService,LJXNY.K3.SCM.WebAPI.ServiceStub.common.kdsvc", "采购退料",
                "purchaseReceipt", ljScm + "ExcutePushService,LJXNY.K3.SCM.WebAPI.ServiceStub.common.kdsvc", "采购入库单",
                "productionReplenishment", ljScm + "ExcutePushService,LJXNY.K3.SCM.WebAPI.ServiceStub.common.kdsvc", "生产补料单"));
        endpoints.add(new Endpoint("unlock", "库存解锁", "ExcuteStkUnLockService", "ExcuteStkUnLockService", Style.STATUS_TRUE,
                "unlock", ljScm + "ExcuteStkUnLockService,LJXNY.K3.SCM.WebAPI.ServiceStub.common.kdsvc", "库存解锁"));
        endpoints.add(new Endpoint("lock", "库存锁定", "ExcuteStkLockService", "ExcuteStkLockService", Style.STATUS_TRUE,
                "lockErpInventory", ljScm + "ExcuteStkLockService,LJXNY.K3.SCM.WebAPI.ServiceStub.common.kdsvc", "锁定库存"));
        endpoints.add(new Endpoint("pickMtrl", "生产领料", "WmsInboundService.PickMtrl", "WmsInboundService.PickMtrl", Style.STATUS_TRUE,
                "productionMaterial", "/K3Cloud/RBI.T1.Business.WmsInbound.WmsInboundService.PickMtrl,RBI.T1.Shell.WmsInbound.common.kdsvc", "生产领料"));
        endpoints.add(new Endpoint("dynSave", "标准保存（报废 / 其他入库）", "DynamicFormService.Save", "DynamicFormService.Save.", Style.RESULT,
                "scrapReport", dyn + "Save.common.kdsvc", "工单报废 / 生产入库",
                "scrapReportOther", dyn + "Save.common.kdsvc", "其他入库单"));
        endpoints.add(new Endpoint("billQuery", "单据查询", "DynamicFormService.BillQuery", "DynamicFormService.BillQuery.", Style.QUERY,
                "serchShopErpId", dyn + "BillQuery.common.kdsvc", "车间 ERP ID",
                "scrapReasonUrl", dyn + "BillQuery.common.kdsvc", "报废原因"));
        endpoints.add(new Endpoint("execBillQuery", "表单数据查询", "DynamicFormService.ExecuteBillQuery", "DynamicFormService.ExecuteBillQuery.", Style.QUERY,
                "purchaseItem", dyn + "ExecuteBillQuery.common.kdsvc", "采购订单 / 物料 / 供应商同步"));
        endpoints.add(new Endpoint("mesSync", "MES 同步（erp.url Feign）", "/s-api-sync-*", "/s-api-sync-", Style.MES,
                "erp.url", "/s-api-sync-main-order-return/queryMainOrder 等", "主工单 / 物料 / BOM / 库存 / 报工"));
    }

    // ==================== 启停 ====================

    synchronized void start() {
        if (server != null) return;
        try {
            HttpServer created = HttpServer.create(new InetSocketAddress(bind, port), 0);
            created.createContext("/", this::receive);
            executor = Executors.newCachedThreadPool();
            created.setExecutor(executor);
            created.start();
            server = created; serverError = null;
            System.out.println("ERP mock: http://" + bind + ":" + port);
        } catch (BindException ex) {
            serverError = "端口 " + port + " 已被占用，请先关闭占用该端口的程序再启动。";
        } catch (IOException ex) {
            serverError = "模拟 ERP 启动失败：" + ex.getMessage();
        }
    }

    synchronized void stop() {
        if (server != null) { server.stop(0); server = null; }
        if (executor != null) { executor.shutdownNow(); executor = null; }
        serverError = null;
    }

    @Override public void close() { stop(); }

    // ==================== 接收 WMS 请求 ====================

    private void receive(HttpExchange exchange) throws IOException {
        long started = System.currentTimeMillis();
        String path = exchange.getRequestURI().getPath();
        String method = exchange.getRequestMethod();
        String body = "";
        Map<String, Object> entry = null;
        try {
            body = new String(readBody(exchange.getRequestBody()), StandardCharsets.UTF_8);
            Endpoint endpoint = match(path);
            String cookie = exchange.getRequestHeaders().getFirst("Cookie");
            String mode = endpoint == null ? "success" : endpoint.mode;
            int status = 200;
            String response;
            if (endpoint == null) { status = 404; response = "{\"Message\":\"模拟 ERP 未识别该接口\",\"Path\":" + Json.quote(path) + "}"; }
            else if (mode.equals("http500")) { status = 500; response = "<html><body><h1>500 - 模拟 ERP 内部错误</h1></body></html>"; }
            else if (mode.equals("custom")) response = endpoint.customBody;
            else response = build(endpoint, mode.equals("fail"), body, path);
            entry = record(endpoint, method, path, exchange.getRequestURI().getRawQuery(), body, cookie, status, response, mode);
            if (mode.equals("timeout")) Thread.sleep(20000);
            entry.put("durationMs", System.currentTimeMillis() - started);
            System.out.println("[ERP mock] " + (endpoint == null ? "?" : endpoint.id) + " " + entry.get("billNo") + " <- " + path + " : HTTP " + status + " " + mode);
            respond(exchange, status, response, mode.equals("http500") ? "text/html; charset=utf-8" : "application/json; charset=utf-8");
        } catch (Exception ex) {
            if (ex instanceof InterruptedException) Thread.currentThread().interrupt();
            String response = "{\"Message\":" + Json.quote(String.valueOf(ex.getMessage())) + "}";
            if (entry == null) record(match(path), method, path, exchange.getRequestURI().getRawQuery(), body, null, 500, response, "error");
            try { respond(exchange, 500, response, "application/json; charset=utf-8"); } catch (IOException ignored) { }
        } finally { exchange.close(); }
    }

    Endpoint match(String path) {
        String lower = path.toLowerCase(Locale.ROOT);
        for (Endpoint e : endpoints) if (lower.contains(e.match)) return e;
        return null;
    }

    /** 按 WMS 解析代码需要的结构生成应答 */
    String build(Endpoint endpoint, boolean fail, String body, String path) {
        String message = endpoint.failMessage == null || endpoint.failMessage.trim().isEmpty() ? "模拟 ERP 校验失败" : endpoint.failMessage.trim();
        String errors = "[{\"FieldName\":null,\"Message\":" + Json.quote(message) + ",\"DIndex\":0}]";
        switch (endpoint.style) {
            case LOGIN: {
                if (fail) return "{\"Message\":" + Json.quote(message) + ",\"MessageCode\":\"CheckPasswordPolicy\",\"LoginResultType\":0,\"Context\":null,\"KDSVCSessionId\":null,\"IsSuccessByAPI\":false}";
                String session = UUID.randomUUID().toString().replace("-", "");
                String kd = UUID.randomUUID().toString();
                sessions.add(kd);
                while (sessions.size() > 500) { Iterator<String> it = sessions.iterator(); it.next(); it.remove(); }
                return "{\"Message\":null,\"MessageCode\":\"CheckPasswordPolicy\",\"LoginResultType\":1,"
                        + "\"Context\":{\"UserLocale\":\"zh-CN\",\"LogLocale\":\"zh-CN\",\"DBid\":\"64d4a4f6a2b0ea\",\"DatabaseType\":3,\"SessionId\":\"" + session + "\","
                        + "\"UseLanguages\":[{\"LocaleId\":2052,\"LocaleName\":\"中文(简体/中国)\",\"Alias\":\"CN\"}],\"UserId\":100001,\"UserName\":\"Administrator\",\"CustomName\":\"模拟ERP\",\"DisplayVersion\":\"8.0.0\",\"DataCenterName\":\"模拟数据中心\",\"UserToken\":\"" + UUID.randomUUID() + "\",\"CurrentOrganizationInfo\":{\"ID\":1,\"AcctOrgType\":\"1\",\"Name\":\"模拟组织\",\"FunctionIds\":[101,102,103,104,107,108,109,110,111,112,113,114]},\"IsCH_ZH_AutoTrans\":false,\"ClientType\":32,\"WeiboAuthInfo\":null,\"UTimeZone\":null,\"STimeZone\":null,\"GDCID\":\"\",\"Gsid\":null,\"TRLevel\":0,\"ProductEdition\":0,\"DataCenterNumber\":\"\"},"
                        + "\"KDSVCSessionId\":\"" + kd + "\",\"FormId\":null,\"RedirectFormParam\":null,\"FormInputObject\":null,\"ErrorStackTrace\":null,\"Lcid\":0,\"AccessToken\":null,\"KdAccessResult\":null,\"IsSuccessByAPI\":true}";
            }
            case STATUS_TRUE: {
                if (fail) return "{\"ResponseStatus\":{\"ErrorCode\":500,\"IsSuccess\":false,\"Errors\":" + errors + ",\"SuccessEntitys\":[],\"SuccessMessages\":[],\"MsgCode\":11}}";
                String number = nextNumber(formId(body));
                long id = 100000 + billSequence;
                return "{\"ResponseStatus\":{\"IsSuccess\":true,\"Errors\":[],\"SuccessEntitys\":[{\"Id\":" + id + ",\"Number\":\"" + number + "\",\"DIndex\":0}],\"SuccessMessages\":[],\"MsgCode\":0},"
                        + "\"Id\":" + id + ",\"Number\":\"" + number + "\",\"NeedReturnData\":[{}]}";
            }
            case STATUS_ONE: {
                if (fail) return "{\"ResponseStatus\":{\"IsSuccess\":0,\"Errors\":" + errors + ",\"SuccessEntitys\":[],\"SuccessMessages\":[]}}";
                String number = nextNumber(formId(body));
                long id = 100000 + billSequence;
                return "{\"ResponseStatus\":{\"IsSuccess\":1,\"Errors\":[],\"SuccessEntitys\":[{\"Id\":" + id + ",\"Number\":\"" + number + "\",\"DIndex\":0}],"
                        + "\"SuccessMessages\":[{\"BillNo\":\"" + number + "\",\"Id\":" + id + ",\"Entries\":[{\"Id\":" + (id * 10 + 1) + ",\"Seq\":1}]}]},"
                        + "\"Id\":" + id + ",\"Number\":\"" + number + "\"}";
            }
            case RESULT: {
                String status = fail
                        ? "{\"ErrorCode\":500,\"IsSuccess\":false,\"Errors\":" + errors + ",\"SuccessEntitys\":[],\"SuccessMessages\":[],\"MsgCode\":11}"
                        : null;
                if (fail) return "{\"Result\":{\"ResponseStatus\":" + status + "},\"ResponseStatus\":" + status + "}";
                String number = nextNumber(formId(body));
                long id = 100000 + billSequence;
                status = "{\"IsSuccess\":true,\"Errors\":[],\"SuccessEntitys\":[{\"Id\":" + id + ",\"Number\":\"" + number + "\",\"DIndex\":0}],\"SuccessMessages\":[],\"MsgCode\":0}";
                return "{\"Result\":{\"ResponseStatus\":" + status + ",\"Id\":" + id + ",\"Number\":\"" + number + "\",\"NeedReturnData\":[{\"FID\":" + id + ",\"FBillNo\":\"" + number + "\",\"FEntity\":" + entityEcho(body, id) + "}]},"
                        // 部分 WMS 代码在判断 Result.ResponseStatus 后又取顶层 ResponseStatus.SuccessEntitys，一并给出，避免空指针
                        + "\"ResponseStatus\":" + status + "}";
            }
            case MATERIAL: {
                if (fail) return "{\"ResponseStatus\":{\"IsSuccess\":false,\"Errors\":" + errors + "},\"Data\":[]}";
                String number = find(Pattern.compile("\"Number\"\\s*:\\s*\"([^\"]*)\""), body);
                return "{\"ResponseStatus\":{\"IsSuccess\":true,\"Errors\":[]},\"Data\":[{\"Number\":" + Json.quote(number) + ",\"Name\":\"模拟物料\",\"BaseUnit\":\"Pcs\",\"Specification\":\"\"}]}";
            }
            case QUERY:
                if (fail) return "[[{\"Result\":{\"ResponseStatus\":{\"ErrorCode\":500,\"IsSuccess\":false,\"Errors\":" + errors + ",\"SuccessEntitys\":[],\"SuccessMessages\":[],\"MsgCode\":9}}}]]";
                return "[]";
            case MES:
            default:
                if (fail) return "{\"code\":500,\"msg\":" + Json.quote(message) + "}";
                return path.toLowerCase(Locale.ROOT).contains("/finditem/") ? "{}" : "[]";
        }
    }

    /** 把请求里 Model.FEntity 的分录原样返回，并补上 FEntryID（WMS 用 NeedReturnData[0].FEntity 回写分录） */
    static String entityEcho(String body, long id) {
        try {
            Object root = MiniJson.parse(body);
            Object entity = findKey(root, "FEntity", 0);
            if (!(entity instanceof List)) return "[]";
            List<Object> out = new ArrayList<>();
            int i = 1;
            for (Object row : (List<?>) entity) {
                Map<String, Object> copy = new LinkedHashMap<>();
                copy.put("FEntryID", id * 10 + i);
                copy.put("FSeq", i);
                if (row instanceof Map) for (Map.Entry<?, ?> e : ((Map<?, ?>) row).entrySet()) if (!"FEntryID".equals(e.getKey())) copy.put(String.valueOf(e.getKey()), e.getValue());
                out.add(copy); i++;
            }
            return Json.value(out);
        } catch (RuntimeException ex) { return "[]"; }
    }

    private static Object findKey(Object node, String key, int depth) {
        if (depth > 64) return null;
        if (node instanceof Map) {
            Map<?, ?> map = (Map<?, ?>) node;
            if (map.containsKey(key)) return map.get(key);
            for (Object v : map.values()) { Object found = findKey(v, key, depth + 1); if (found != null) return found; }
        } else if (node instanceof List) {
            for (Object v : (List<?>) node) { Object found = findKey(v, key, depth + 1); if (found != null) return found; }
        }
        return null;
    }

    private synchronized String nextNumber(String formId) {
        billSequence++;
        String prefix = formId == null || formId.isEmpty() ? "MOCK" : formId.replaceAll("[^A-Za-z0-9]", "").toUpperCase(Locale.ROOT);
        if (prefix.length() > 12) prefix = prefix.substring(0, 12);
        return prefix + new SimpleDateFormat("yyMMdd").format(new Date()) + String.format("%05d", billSequence);
    }

    static String formId(String body) {
        Matcher m = FORM_ID.matcher(body);
        if (!m.find()) return "";
        return m.group(1) != null ? m.group(1) : m.group(2);
    }

    static String billNo(String body) {
        for (String key : BILL_KEYS) {
            Matcher m = Pattern.compile("\"" + key + "\"\\s*:\\s*\"([^\"]+)\"").matcher(body);
            if (m.find()) return m.group(1);
        }
        return "";
    }

    private synchronized Map<String, Object> record(Endpoint endpoint, String method, String path, String query, String body, String cookie, int status, String response, String mode) {
        String bill = billNo(body);
        String form = endpoint != null && endpoint.style == Style.LOGIN ? "" : formId(body);
        String id = endpoint == null ? "" : endpoint.id;
        boolean ok = status == 200 && (mode.equals("success") || mode.equals("custom") || mode.equals("timeout"));
        int previous = 0;
        if (!bill.isEmpty()) for (Map<String, Object> r : requests) if (bill.equals(r.get("billNo")) && id.equals(r.get("endpointId")) && Boolean.TRUE.equals(r.get("ok"))) previous++;
        String session = find(COOKIE_SESSION, cookie == null ? "" : cookie);
        String cookieState = endpoint != null && endpoint.style == Style.LOGIN ? "—" : cookie == null || cookie.isEmpty() ? "未带 Cookie" : session.isEmpty() ? "Cookie 无会话" : sessions.contains(session) ? "会话有效" : "会话未知（可能是重启前登录的）";
        if (endpoint != null) endpoint.count++;
        Map<String, Object> entry = new LinkedHashMap<>();
        entry.put("id", ++sequence); entry.put("time", now()); entry.put("endpointId", id); entry.put("label", endpoint == null ? "未识别接口" : endpoint.label);
        entry.put("method", method); entry.put("path", path); entry.put("query", query); entry.put("formId", form); entry.put("billNo", bill);
        entry.put("status", status); entry.put("ok", ok); entry.put("mode", mode); entry.put("repeat", previous); entry.put("cookie", cookieState);
        entry.put("requestSize", body.length()); entry.put("request", clip(body)); entry.put("response", clip(response));
        requests.addFirst(entry);
        while (requests.size() > MAX_REQUESTS) requests.removeLast();
        return entry;
    }

    private static String clip(String text) { return text.length() > MAX_STORED ? text.substring(0, MAX_STORED) + "\n…（超过 1 MB，后面省略）" : text; }

    private static void respond(HttpExchange exchange, int status, String body, String type) throws IOException {
        byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
        exchange.getResponseHeaders().set("Content-Type", type);
        exchange.sendResponseHeaders(status, bytes.length == 0 ? -1 : bytes.length);
        if (bytes.length > 0) try (OutputStream out = exchange.getResponseBody()) { out.write(bytes); }
    }

    static byte[] readBody(InputStream in) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buffer = new byte[16384]; int n;
        while ((n = in.read(buffer)) > 0) {
            if (out.size() + n > MAX_BODY) throw new IOException("报文超过 16 MB。");
            out.write(buffer, 0, n);
        }
        return out.toByteArray();
    }

    // ==================== 页面操作 ====================

    void configure(String endpointId, String mode, String failMessage, String customBody) {
        Endpoint e = endpoint(endpointId);
        if (mode != null) { if (!MODES.contains(mode)) throw new IllegalArgumentException("未知应答方式。"); e.mode = mode; }
        if (failMessage != null) e.failMessage = failMessage;
        if (customBody != null) e.customBody = customBody;
    }

    void configureAll(String mode) {
        if (!MODES.contains(mode) || mode.equals("custom")) throw new IllegalArgumentException("未知应答方式。");
        for (Endpoint e : endpoints) e.mode = mode;
    }

    synchronized void clear() { requests.clear(); for (Endpoint e : endpoints) e.count = 0; }

    synchronized Map<String, Object> detail(int id) {
        for (Map<String, Object> r : requests) if (Integer.valueOf(id).equals(r.get("id"))) return new LinkedHashMap<>(r);
        throw new IllegalArgumentException("请求记录不存在或已清空。");
    }

    /** 不经过 HTTP 预览某接口当前的应答 */
    String preview(String endpointId, String body) {
        Endpoint e = endpoint(endpointId);
        if (e.mode.equals("custom")) return e.customBody;
        if (e.mode.equals("http500")) return "HTTP 500（HTML 错误页）";
        return build(e, e.mode.equals("fail"), body == null ? "" : body, e.style == Style.MES ? "/s-api-sync-x" : "");
    }

    private Endpoint endpoint(String id) {
        for (Endpoint e : endpoints) if (e.id.equals(id)) return e;
        throw new IllegalArgumentException("未知接口：" + id);
    }

    synchronized Map<String, Object> snapshot() {
        List<Map<String, Object>> list = new ArrayList<>();
        for (Endpoint e : endpoints) list.add(OpsServer.map("id", e.id, "label", e.label, "service", e.service, "style", e.style.name(), "mode", e.mode,
                "failMessage", e.failMessage, "customBody", e.customBody, "count", e.count, "keys", e.keys));
        List<Map<String, Object>> summary = new ArrayList<>();
        for (Map<String, Object> r : requests) {
            Map<String, Object> s = new LinkedHashMap<>(r);
            s.remove("request"); s.remove("response");
            summary.add(s);
        }
        return OpsServer.map("running", server != null, "address", "http://" + bind + ":" + port, "error", serverError, "endpoints", list, "requests", summary);
    }

    private static String find(Pattern pattern, String text) { Matcher m = pattern.matcher(text); return m.find() ? m.group(1) : ""; }
    private static String now() { return new SimpleDateFormat("yyyy-MM-dd HH:mm:ss").format(new Date()); }

    /** 最小 JSON 解析：只用于把请求分录回显，数值保留原文 */
    static final class MiniJson {
        private final String s; private int i;
        private MiniJson(String s) { this.s = s; }
        static Object parse(String text) { MiniJson p = new MiniJson(text); p.ws(); Object v = p.value(0); return v; }
        private void ws() { while (i < s.length() && Character.isWhitespace(s.charAt(i))) i++; }
        private Object value(int depth) {
            if (depth > 256) throw new IllegalArgumentException("too deep");
            ws();
            if (i >= s.length()) throw new IllegalArgumentException("eof");
            char c = s.charAt(i);
            if (c == '{') {
                i++; Map<String, Object> m = new LinkedHashMap<>(); ws();
                if (peek('}')) { i++; return m; }
                while (true) { ws(); String k = string(); ws(); expect(':'); m.put(k, value(depth + 1)); ws(); if (peek(',')) { i++; continue; } expect('}'); return m; }
            }
            if (c == '[') {
                i++; List<Object> l = new ArrayList<>(); ws();
                if (peek(']')) { i++; return l; }
                while (true) { l.add(value(depth + 1)); ws(); if (peek(',')) { i++; continue; } expect(']'); return l; }
            }
            if (c == '"') return string();
            if (s.startsWith("true", i)) { i += 4; return Boolean.TRUE; }
            if (s.startsWith("false", i)) { i += 5; return Boolean.FALSE; }
            if (s.startsWith("null", i)) { i += 4; return null; }
            int start = i;
            while (i < s.length() && "+-0123456789.eE".indexOf(s.charAt(i)) >= 0) i++;
            if (start == i) throw new IllegalArgumentException("bad json at " + i);
            return new java.math.BigDecimal(s.substring(start, i));
        }
        private boolean peek(char c) { return i < s.length() && s.charAt(i) == c; }
        private void expect(char c) { if (!peek(c)) throw new IllegalArgumentException("expected " + c + " at " + i); i++; }
        private String string() {
            expect('"'); StringBuilder b = new StringBuilder();
            while (i < s.length()) {
                char c = s.charAt(i++);
                if (c == '"') return b.toString();
                if (c != '\\') { b.append(c); continue; }
                char e = s.charAt(i++);
                switch (e) {
                    case 'n': b.append('\n'); break; case 't': b.append('\t'); break; case 'r': b.append('\r'); break;
                    case 'b': b.append('\b'); break; case 'f': b.append('\f'); break;
                    case 'u': b.append((char) Integer.parseInt(s.substring(i, i + 4), 16)); i += 4; break;
                    default: b.append(e);
                }
            }
            throw new IllegalArgumentException("unterminated string");
        }
    }
}
