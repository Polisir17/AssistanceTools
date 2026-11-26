package local.ops;

import com.sun.net.httpserver.HttpServer;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.*;

public final class TestDataChecks {
    public static void main(String[] args) throws Exception {
        List<String> seen = Collections.synchronizedList(new ArrayList<String>());
        HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/", exchange -> {
            String body = new String(ErpMock.readBody(exchange.getRequestBody()), StandardCharsets.UTF_8);
            seen.add(exchange.getRequestURI().getPath() + " " + body);
            byte[] out = "{\"success\":true,\"msg\":\"ok\"}".getBytes(StandardCharsets.UTF_8);
            exchange.sendResponseHeaders(200, out.length);
            exchange.getResponseBody().write(out);
            exchange.close();
        });
        server.start();
        try {
            String base = "http://127.0.0.1:" + server.getAddress().getPort();
            Map<String, Object> esb = TestDataPusher.push(base + "/uinfor-esb/graph/execute", "{\"中文\":1}");
            check(Integer.valueOf(200).equals(esb.get("status")), "esb status");
            check(String.valueOf(esb.get("response")).contains("\"success\":true"), "esb response");
            check(seen.get(0).equals("/uinfor-esb/graph/execute {\"中文\":1}"), "esb path/body: " + seen.get(0));
            TestDataPusher.push(" " + base + "/uinfor-mes/graph/execute ", "{}");
            check(seen.get(1).startsWith("/uinfor-mes/graph/execute "), "mes path: " + seen.get(1));
            check(rejects(() -> TestDataPusher.push("localhost:82/uinfor-esb/graph/execute", "{}")), "url without scheme rejected");
        } finally { server.stop(0); }
        Map<String, Object> down = TestDataPusher.push("http://127.0.0.1:1/uinfor-esb/graph/execute", "{}");
        check(Integer.valueOf(0).equals(down.get("status")), "connection failure reported");
        System.out.println("TestData checks passed.");
    }
    private static boolean rejects(Runnable action) {
        try { action.run(); return false; } catch (IllegalArgumentException expected) { return true; }
    }
    private static void check(boolean ok, String message) { if (!ok) throw new AssertionError(message); }
}
