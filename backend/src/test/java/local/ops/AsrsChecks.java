package local.ops;

import com.sun.net.httpserver.HttpServer;
import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.concurrent.atomic.AtomicInteger;

/** 模拟立库：接收路由、成功码、应答方式、登录签名、回调和 token 过期重登，用假 WMS 验证，不连真实 WMS。 */
public final class AsrsChecks {
    private static void check(boolean condition, String message) { if (!condition) throw new AssertionError(message); }
    private static String[] post(String url, String body) throws IOException {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setRequestMethod("POST"); c.setDoOutput(true); c.setReadTimeout(5000);
        try (OutputStream out = c.getOutputStream()) { out.write(body.getBytes(StandardCharsets.UTF_8)); }
        int status = c.getResponseCode();
        InputStream in = status >= 400 ? c.getErrorStream() : c.getInputStream();
        return new String[]{String.valueOf(status), new String(AsrsMock.readBody(in), StandardCharsets.UTF_8)};
    }
    private static final String TEST_SECRET = "test-secret-01";
    private static Properties testConfig() { Properties p = new Properties(); p.setProperty("asrs.secret.WCS_ASRS_01", TEST_SECRET); p.setProperty("asrs.secret.WCS_ASRS_02", "test-secret-02"); return p; }
    private static int freePort() throws IOException { try (ServerSocket s = new ServerSocket(0)) { return s.getLocalPort(); } }
    @SuppressWarnings("unchecked")
    public static void main(String[] args) throws Exception {
        AtomicInteger logins = new AtomicInteger();
        List<String> received = Collections.synchronizedList(new ArrayList<>());
        String[] validToken = {null};
        HttpServer wms = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        wms.createContext("/wcs/", ex -> {
            String body = new String(AsrsMock.readBody(ex.getRequestBody()), StandardCharsets.UTF_8);
            String path = ex.getRequestURI().getPath(), resp;
            if (path.equals("/wcs/auth/login")) {
                String ts = body.replaceAll(".*\"timestamp\":(\\d+).*", "$1");
                boolean signed = body.contains("\"appId\":\"WCS_ASRS_01\"") && body.contains(AsrsMock.sign("WCS_ASRS_01" + TEST_SECRET + ts));
                if (signed) validToken[0] = "tk" + logins.incrementAndGet();
                resp = signed ? "{\"code\":\"0\",\"data\":{\"token\":\"" + validToken[0] + "\"}}" : "{\"code\":\"40102\",\"msg\":\"签名校验失败\"}";
            } else if (!String.valueOf(validToken[0]).equals(ex.getRequestHeaders().getFirst("X-Wcs-Token"))) {
                resp = "{\"code\":\"40106\",\"msg\":\"token 无效\"}";
            } else {
                received.add(path + "?" + ex.getRequestURI().getRawQuery() + " " + body);
                resp = path.endsWith("baseView") ? "{\"code\":\"00000\",\"data\":{\"ITEM_NO\":\"A\"}}" : "{\"code\":\"00000\",\"msg\":\"请求成功\"}";
            }
            byte[] bytes = resp.getBytes(StandardCharsets.UTF_8);
            ex.sendResponseHeaders(200, bytes.length); ex.getResponseBody().write(bytes); ex.close();
        });
        wms.start();
        int port = freePort();
        try (AsrsMock mock = new AsrsMock(port, "127.0.0.1", "http://127.0.0.1:" + wms.getAddress().getPort() + "/", testConfig())) {
            mock.start();
            check(Boolean.TRUE.equals(mock.snapshot().get("running")), "mock should run");
            try (AsrsMock second = new AsrsMock(port, "127.0.0.1", "http://localhost:82")) {
                second.start();
                check(String.valueOf(second.snapshot().get("error")).contains("已被占用"), "port conflict reported");
            }
            String base = "http://127.0.0.1:" + port;
            String[] r = post(base + "/api/CALLLJTSLMES/WCS003", "{\"BILL_NO\":\"CGRK1\",\"DETAILS\":[]}");
            check(r[0].equals("200") && r[1].contains("\"code\":\"00000\""), "client 01 success code");
            r = post(base + "/api/wms/createOutOrder", "{\"BILL_NO\":\"D1\"}");
            check(r[1].contains("\"code\":\"200\""), "client 02 success code is 200");
            post(base + "/api/wms/createOutOrder", "{\"BILL_NO\":\"D1\"}");
            post(base + "/api/CALLLJTSLMES/WCS007", "[{\"VEND_PC\":\"V1\"}]");
            mock.setMode("WCS_ASRS_03", "fail");
            r = post(base + "/admin-api/datalink/publish/wms/inventoryCommand", "{\"BILL_NO\":\"PD1\"}");
            check(r[1].contains("50000"), "fail mode");
            mock.setMode("WCS_ASRS_03", "http500");
            check(post(base + "/admin-api/datalink/publish/add-inbound-task", "{}")[0].equals("500"), "http500 mode");

            List<Map<String, Object>> tasks = (List<Map<String, Object>>) mock.snapshot().get("tasks");
            check(tasks.size() == 6, "six tasks recorded");
            Map<String, Object> latest = tasks.get(0), wcs008 = tasks.get(1), wcs007 = tasks.get(2), dup = tasks.get(3), first = tasks.get(5);
            check(latest.get("api").equals("WCS003") && latest.get("appId").equals("WCS_ASRS_03"), "route client 03");
            check(wcs008.get("api").equals("WCS008") && wcs008.get("billNo").equals("PD1"), "route WCS008");
            check(wcs007.get("billNo").equals("V1"), "WCS007 keyed by VEND_PC");
            check(dup.get("repeat").equals(1) && dup.get("appId").equals("WCS_ASRS_02"), "duplicate detected");
            check(first.get("billNo").equals("CGRK1"), "bill no extracted");

            Map<String, Object> cb = mock.callback((Integer) first.get("id"), "WCS004", "WCS_ASRS_01", "{\"BILL_NO\":\"CGRK1\"}");
            check(Boolean.TRUE.equals(cb.get("ok")) && logins.get() == 1, "callback logs in once and succeeds");
            check(received.get(0).startsWith("/wcs/shelFeedback"), "WCS004 path");
            validToken[0] = "rotated"; // 服务端 token 失效，应自动重登
            cb = mock.callback((Integer) first.get("id"), "WCS004", "WCS_ASRS_01", "{\"BILL_NO\":\"CGRK1\"}");
            check(Boolean.TRUE.equals(cb.get("ok")) && logins.get() == 2, "relogin after token expired");
            Map<String, Object> q = mock.query("WCS_ASRS_01", "WCS002", "XH 01/中");
            check(Boolean.TRUE.equals(q.get("ok")) && received.get(received.size() - 1).contains("INVENTORY_BATCH=XH+01%2F%E4%B8%AD"), "WCS002 query encoded");
            check(Boolean.FALSE.equals(mock.login("WCS_ASRS_02").get("ok")), "fake WMS rejects other appId");
            check(((List<?>) ((List<Map<String, Object>>) mock.snapshot().get("tasks")).get(5).get("callbacks")).size() == 2, "callbacks recorded");
            boolean rejected = false;
            try { mock.callback((Integer) first.get("id"), "WCS003", "WCS_ASRS_01", "{}"); } catch (IllegalArgumentException expected) { rejected = true; }
            check(rejected, "only WCS004/006/009 callbacks");
            rejected = false;
            try { mock.setWmsBase("file:///c:/"); } catch (IllegalArgumentException expected) { rejected = true; }
            check(rejected, "only http(s) WMS base");
            mock.stop();
            check(Boolean.FALSE.equals(mock.snapshot().get("running")), "stopped");
        } finally { wms.stop(0); }
        System.out.println("ASRS mock checks passed (routing, success codes, failure modes, duplicates, login, callback, token refresh, query).");
    }
}
