package local.ops;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.text.SimpleDateFormat;
import java.util.*;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * 模拟立库（本地联调用）。
 * 在 59693 端口接收 WMS 下发的 WCS003/WCS005/WCS007/WCS008，按 wcs.asrs.clients 的路径识别是哪台立库、哪个接口，
 * 并按该立库的 success-code 应答；页面上可以用对应 appId 登录 WMS，回调 WCS004/WCS006/WCS009，查询 WCS001/WCS002。
 * 立库配置照 E:\wms_yini application-cs.yml，密钥是 cs 测试环境的值。
 */
final class AsrsMock implements AutoCloseable {
    static final int MAX_BODY = 2 * 1024 * 1024;
    private static final int MAX_TASKS = 200;
    private static final Pattern WCS_PATH = Pattern.compile("(WCS00[0-9])$", Pattern.CASE_INSENSITIVE);
    private static final Pattern BILL_NO = Pattern.compile("\"BILL_NO\"\\s*:\\s*\"([^\"]*)\"");
    private static final Pattern VEND_PC = Pattern.compile("\"VEND_PC\"\\s*:\\s*\"([^\"]*)\"");
    private static final Pattern TOKEN = Pattern.compile("\"token\"\\s*:\\s*\"([^\"]+)\"");
    private static final Pattern TOKEN_EXPIRED = Pattern.compile("\"code\"\\s*:\\s*\"?4010[56]");
    private static final Pattern RESP_CODE = Pattern.compile("\"code\"\\s*:\\s*\"?([^\",}\\s]*)");
    static final List<String> MODES = Arrays.asList("success", "fail", "http500", "timeout");
    /** WMS 收立库回调 / 被立库查询的接口 */
    static final Map<String, String> WMS_PATHS = new LinkedHashMap<>();
    static {
        WMS_PATHS.put("WCS001", "/wcs/material?ITEM_NO=");
        WMS_PATHS.put("WCS002", "/wcs/material/baseView?INVENTORY_BATCH=");
        WMS_PATHS.put("WCS004", "/wcs/shelFeedback");
        WMS_PATHS.put("WCS006", "/wcs/materialOffShelfOrderWms");
        WMS_PATHS.put("WCS009", "/wcs/inventoryResult");
    }

    static final class Client {
        final String appId, secret, successCode;
        final List<String> warehouses;
        final Map<String, String> paths = new LinkedHashMap<>(); // 接收路径 -> 接口
        volatile String mode = "success";
        String token;
        long tokenExpires;
        Client(String appId, String secret, String successCode, List<String> warehouses, String... pathApi) {
            this.appId = appId; this.secret = secret; this.successCode = successCode; this.warehouses = warehouses;
            for (int i = 0; i < pathApi.length; i += 2) paths.put(pathApi[i], pathApi[i + 1]);
        }
    }

    private final List<Client> clients = new ArrayList<>();
    private final Deque<Map<String, Object>> tasks = new ArrayDeque<>();
    private final int port;
    private final String bind;
    private volatile String wmsBase;
    private HttpServer server;
    private ExecutorService executor;
    private String serverError;
    private int sequence;

    AsrsMock(int port, String bind, String wmsBase) { this(port, bind, wmsBase, new Properties()); }

    /** appSecret 读取 backend/config.properties 的 asrs.secret.<appId>，或环境变量 ASRS_SECRET_<appId>，不写进代码。 */
    private static String secret(Properties config, String appId) {
        String value = config.getProperty("asrs.secret." + appId);
        if (value == null || value.trim().isEmpty()) value = System.getenv("ASRS_SECRET_" + appId);
        return value == null ? "" : value.trim();
    }

    AsrsMock(int port, String bind, String wmsBase, Properties config) {
        this.port = port; this.bind = bind; this.wmsBase = normalizeBase(wmsBase);
        clients.add(new Client("WCS_ASRS_01", secret(config, "WCS_ASRS_01"), "00000", Collections.singletonList("LK003"),
                "/api/CALLLJTSLMES/WCS003", "WCS003", "/api/CALLLJTSLMES/WCS005", "WCS005",
                "/api/CALLLJTSLMES/WCS007", "WCS007", "/api/CALLLJTSLMES/WCS008", "WCS008"));
        clients.add(new Client("WCS_ASRS_02", secret(config, "WCS_ASRS_02"), "200", Collections.singletonList("LK001"),
                "/api/wms/createInOrder", "WCS003", "/api/wms/createOutOrder", "WCS005",
                "/api/wms/verifyMaterialStu", "WCS007", "/api/wms/createCheckOrder", "WCS008"));
        clients.add(new Client("WCS_ASRS_03", secret(config, "WCS_ASRS_03"), "00000", Arrays.asList("LK002", "LK005"),
                "/admin-api/datalink/publish/add-inbound-task", "WCS003", "/admin-api/datalink/publish/add-outbound-task", "WCS005",
                "/admin-api/datalink/publish/update-material-status", "WCS007", "/admin-api/datalink/publish/wms/inventoryCommand", "WCS008"));
    }

    // ==================== 模拟立库服务启停 ====================

    synchronized void start() {
        if (server != null) return;
        try {
            HttpServer created = HttpServer.create(new InetSocketAddress(bind, port), 0);
            created.createContext("/", this::receive);
            executor = Executors.newCachedThreadPool();
            created.setExecutor(executor);
            created.start();
            server = created; serverError = null;
            System.out.println("ASRS mock: http://" + bind + ":" + port);
        } catch (BindException ex) {
            serverError = "端口 " + port + " 已被占用（tools/asrs-mock.js 或另一个模拟立库可能还在运行），请先关闭再启动。";
        } catch (IOException ex) {
            serverError = "模拟立库启动失败：" + ex.getMessage();
        }
    }

    synchronized void stop() {
        if (server != null) { server.stop(0); server = null; }
        if (executor != null) { executor.shutdownNow(); executor = null; }
        serverError = null;
    }

    @Override public void close() { stop(); }

    // ==================== 接收 WMS 下发 ====================

    private void receive(HttpExchange exchange) throws IOException {
        try {
            String path = exchange.getRequestURI().getPath();
            if (!"POST".equals(exchange.getRequestMethod())) { respond(exchange, 405, "{\"code\":\"405\",\"msg\":\"模拟立库只接收 POST\"}"); return; }
            String body = new String(readBody(exchange.getRequestBody()), StandardCharsets.UTF_8);
            Client client = null; String api = null;
            for (Client c : clients) { String a = c.paths.get(path); if (a != null) { client = c; api = a; break; } }
            if (api == null) { Matcher m = WCS_PATH.matcher(path); api = m.find() ? m.group(1).toUpperCase(Locale.ROOT) : "未知接口"; }
            String mode = client == null ? "success" : client.mode;
            String code = client == null ? "00000" : client.successCode;
            String result = mode.equals("fail") ? "模拟业务失败（code=50000）" : mode.equals("http500") ? "模拟 HTTP 500" : mode.equals("timeout") ? "模拟超时（20 秒后才应答，WMS 15 秒超时）" : "已应答成功（code=" + code + "）";
            Map<String, Object> task = record(client == null ? "" : client.appId, api, path, body, "WMS 推送", result);
            System.out.println("[ASRS mock] " + api + " " + task.get("billNo") + " <- " + path + " : " + result);
            if (mode.equals("timeout")) Thread.sleep(20000);
            if (mode.equals("http500")) respond(exchange, 500, "{\"code\":\"500\",\"msg\":\"模拟立库内部错误\"}");
            else if (mode.equals("fail")) respond(exchange, 200, "{\"code\":\"50000\",\"msg\":\"模拟立库处理失败\",\"data\":null}");
            else respond(exchange, 200, "{\"code\":" + Json.quote(code) + ",\"msg\":\"模拟立库已接收\",\"data\":null}");
        } catch (Exception ex) {
            if (ex instanceof InterruptedException) Thread.currentThread().interrupt();
            respond(exchange, 500, "{\"code\":\"500\",\"msg\":" + Json.quote(String.valueOf(ex.getMessage())) + "}");
        } finally { exchange.close(); }
    }

    private static void respond(HttpExchange exchange, int status, String body) throws IOException {
        byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
        exchange.getResponseHeaders().set("Content-Type", "application/json;charset=UTF-8");
        exchange.sendResponseHeaders(status, bytes.length);
        try (OutputStream out = exchange.getResponseBody()) { out.write(bytes); }
    }

    static byte[] readBody(InputStream in) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buffer = new byte[8192]; int n;
        while ((n = in.read(buffer)) > 0) {
            if (out.size() + n > MAX_BODY) throw new IOException("报文超过 2 MB。");
            out.write(buffer, 0, n);
        }
        return out.toByteArray();
    }

    /** 手工录入 / 造测试数据：不经过 HTTP，直接当成收到的任务 */
    Map<String, Object> inject(String appId, String api, String body) {
        client(appId);
        if (!Arrays.asList("WCS003", "WCS005", "WCS007", "WCS008").contains(api)) throw new IllegalArgumentException("只能录入 WCS003/WCS005/WCS007/WCS008 任务。");
        return record(appId, api, "（手工录入）", body, "手工录入", "未经 HTTP，仅供回调测试");
    }

    private synchronized Map<String, Object> record(String appId, String api, String path, String body, String source, String result) {
        String billNo = find(BILL_NO, body);
        if (billNo.isEmpty()) billNo = find(VEND_PC, body);
        int previous = 0;
        for (Map<String, Object> t : tasks) if (!billNo.isEmpty() && billNo.equals(t.get("billNo")) && api.equals(t.get("api")) && appId.equals(t.get("appId"))) previous++;
        Map<String, Object> task = new LinkedHashMap<>();
        task.put("id", ++sequence); task.put("time", now()); task.put("appId", appId); task.put("api", api); task.put("path", path);
        task.put("billNo", billNo); task.put("source", source); task.put("result", result); task.put("repeat", previous);
        task.put("body", body); task.put("callbacks", new ArrayList<Map<String, Object>>());
        tasks.addFirst(task);
        while (tasks.size() > MAX_TASKS) tasks.removeLast();
        return task;
    }

    synchronized void clear() { tasks.clear(); }

    // ==================== 回调 / 查询 WMS ====================

    Map<String, Object> login(String appId) throws IOException {
        Client client = client(appId);
        synchronized (client) { client.token = null; }
        String[] response = loginRequest(client);
        return OpsServer.map("ok", tokenOf(response[1]) != null, "status", Integer.valueOf(response[0]), "response", response[1], "url", wmsBase + "/wcs/auth/login");
    }

    Map<String, Object> callback(int taskId, String api, String appId, String body) throws IOException {
        if (!Arrays.asList("WCS004", "WCS006", "WCS009").contains(api)) throw new IllegalArgumentException("只能回调 WCS004/WCS006/WCS009。");
        Map<String, Object> task;
        synchronized (this) { task = tasks.stream().filter(t -> t.get("id").equals(taskId)).findFirst().orElse(null); }
        if (task == null) throw new IllegalArgumentException("任务不存在或已清空。");
        Client client = client(appId);
        String path = WMS_PATHS.get(api);
        Map<String, Object> entry = OpsServer.map("time", now(), "api", api, "appId", client.appId, "url", wmsBase + path, "request", body);
        try {
            String[] response = callWms(client, "POST", path, body);
            entry.put("status", Integer.valueOf(response[0])); entry.put("response", response[1]); entry.put("ok", succeeded(response));
        } catch (IOException ex) {
            entry.put("status", 0); entry.put("response", "调用 WMS 失败：" + ex.getMessage()); entry.put("ok", false);
        }
        synchronized (this) {
            @SuppressWarnings("unchecked") List<Map<String, Object>> callbacks = (List<Map<String, Object>>) task.get("callbacks");
            callbacks.add(entry);
        }
        System.out.println("[ASRS mock] " + api + " " + task.get("billNo") + " -> " + entry.get("status") + " " + entry.get("response"));
        return entry;
    }

    Map<String, Object> query(String appId, String api, String value) throws IOException {
        if (!api.equals("WCS001") && !api.equals("WCS002")) throw new IllegalArgumentException("只能查询 WCS001/WCS002。");
        if (value == null || value.trim().isEmpty()) throw new IllegalArgumentException(api.equals("WCS001") ? "请输入物料编码。" : "请输入包装条码。");
        String path = WMS_PATHS.get(api) + URLEncoder.encode(value.trim(), "UTF-8");
        String[] response = callWms(client(appId), "GET", path, null);
        return OpsServer.map("ok", succeeded(response), "status", Integer.valueOf(response[0]), "response", response[1], "url", wmsBase + path);
    }

    private String[] callWms(Client client, String method, String path, String body) throws IOException {
        String token = token(client, false);
        String[] response = http(method, wmsBase + path, body, token);
        if (TOKEN_EXPIRED.matcher(response[1]).find()) response = http(method, wmsBase + path, body, token(client, true));
        return response;
    }

    private String token(Client client, boolean refresh) throws IOException {
        synchronized (client) {
            if (!refresh && client.token != null && System.currentTimeMillis() < client.tokenExpires) return client.token;
            client.token = null;
        }
        String[] response = loginRequest(client);
        String token = tokenOf(response[1]);
        if (token == null) throw new IOException(client.appId + " 登录 WMS 失败（HTTP " + response[0] + "）：" + response[1]);
        synchronized (client) { client.token = token; client.tokenExpires = System.currentTimeMillis() + 3600_000L; }
        return token;
    }

    /** 登录换 token：sign = SHA256(appId + appSecret + timestamp) 大写 */
    private String[] loginRequest(Client client) throws IOException {
        if (client.secret.isEmpty()) throw new IOException(client.appId + " 未配置 appSecret：请在 backend/config.properties 中填写 asrs.secret." + client.appId + "，或设置环境变量 ASRS_SECRET_" + client.appId + " 后重启。");
        long timestamp = System.currentTimeMillis();
        String body = "{\"appId\":" + Json.quote(client.appId) + ",\"timestamp\":" + timestamp + ",\"sign\":" + Json.quote(sign(client.appId + client.secret + timestamp)) + "}";
        String[] response = http("POST", wmsBase + "/wcs/auth/login", body, null);
        String token = tokenOf(response[1]);
        if (token != null) synchronized (client) { client.token = token; client.tokenExpires = System.currentTimeMillis() + 3600_000L; }
        return response;
    }

    static String sign(String text) {
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256").digest(text.getBytes(StandardCharsets.UTF_8));
            StringBuilder hex = new StringBuilder();
            for (byte b : digest) hex.append(String.format("%02X", b & 0xff));
            return hex.toString();
        } catch (Exception ex) { throw new IllegalStateException(ex); }
    }

    private static String tokenOf(String response) { Matcher m = TOKEN.matcher(response); return m.find() ? m.group(1) : null; }

    /** HTTP 200 且 code 为 0 / 00000 / 200 视为成功；WMS 返回格式不统一，只作页面提示 */
    static boolean succeeded(String[] response) {
        if (!"200".equals(response[0])) return false;
        Matcher m = RESP_CODE.matcher(response[1]);
        if (!m.find()) return false;
        String code = m.group(1);
        return code.equals("0") || code.equals("00000") || code.equals("200");
    }

    private static String[] http(String method, String url, String body, String token) throws IOException {
        HttpURLConnection connection = (HttpURLConnection) new URL(url).openConnection();
        try {
            connection.setRequestMethod(method);
            connection.setConnectTimeout(5000); connection.setReadTimeout(30000);
            connection.setRequestProperty("Accept", "application/json");
            if (token != null) connection.setRequestProperty("X-Wcs-Token", token);
            if (body != null) {
                byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
                connection.setDoOutput(true);
                connection.setRequestProperty("Content-Type", "application/json;charset=UTF-8");
                connection.setFixedLengthStreamingMode(bytes.length);
                try (OutputStream out = connection.getOutputStream()) { out.write(bytes); }
            }
            int status = connection.getResponseCode();
            InputStream in = status >= 400 ? connection.getErrorStream() : connection.getInputStream();
            String text = in == null ? "" : new String(readBody(in), StandardCharsets.UTF_8);
            return new String[]{String.valueOf(status), text};
        } finally { connection.disconnect(); }
    }

    // ==================== 配置与状态 ====================

    void setWmsBase(String value) { wmsBase = normalizeBase(value); }

    void setMode(String appId, String mode) {
        if (!MODES.contains(mode)) throw new IllegalArgumentException("未知应答方式。");
        client(appId).mode = mode;
    }

    private static String normalizeBase(String value) {
        String base = value == null ? "" : value.trim();
        while (base.endsWith("/")) base = base.substring(0, base.length() - 1);
        if (!base.matches("https?://[^\\s/]+(/[^\\s]*)?")) throw new IllegalArgumentException("WMS 地址格式应为 http://主机:端口");
        return base;
    }

    private Client client(String appId) {
        for (Client c : clients) if (c.appId.equals(appId)) return c;
        throw new IllegalArgumentException("未知立库 appId：" + appId);
    }

    synchronized Map<String, Object> snapshot() {
        List<Map<String, Object>> clientList = new ArrayList<>();
        for (Client c : clients) {
            List<Map<String, Object>> paths = new ArrayList<>();
            for (Map.Entry<String, String> e : c.paths.entrySet()) paths.add(OpsServer.map("path", e.getKey(), "api", e.getValue()));
            boolean logged;
            synchronized (c) { logged = c.token != null && System.currentTimeMillis() < c.tokenExpires; }
            clientList.add(OpsServer.map("appId", c.appId, "successCode", c.successCode, "warehouses", c.warehouses, "mode", c.mode, "paths", paths, "loggedIn", logged));
        }
        List<Map<String, Object>> taskList = new ArrayList<>();
        for (Map<String, Object> t : tasks) {
            Map<String, Object> copy = new LinkedHashMap<>(t);
            copy.put("callbacks", new ArrayList<>((List<?>) t.get("callbacks")));
            taskList.add(copy);
        }
        return OpsServer.map("running", server != null, "address", "http://" + bind + ":" + port, "error", serverError, "wmsBase", wmsBase, "clients", clientList, "tasks", taskList);
    }

    private static String find(Pattern pattern, String text) { Matcher m = pattern.matcher(text); return m.find() ? m.group(1) : ""; }
    private static String now() { return new SimpleDateFormat("yyyy-MM-dd HH:mm:ss").format(new Date()); }
}
