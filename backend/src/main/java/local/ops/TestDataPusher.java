package local.ops;

import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.util.*;

/** 批量造测试数据：把页面拼好的报文转发给 WMS 的 ERP/MES 推送接口（浏览器直接调 82 会跨域）。 */
final class TestDataPusher {
    private TestDataPusher() {}

    static final String DEFAULT_ESB = "http://localhost:82/uinfor-esb/graph/execute";
    static final String DEFAULT_MES = "http://localhost:82/uinfor-mes/graph/execute";

    static Map<String, Object> push(String apiUrl, String body) {
        String url = apiUrl == null ? "" : apiUrl.trim();
        if (!url.startsWith("http://") && !url.startsWith("https://")) throw new IllegalArgumentException("接口地址要以 http:// 或 https:// 开头。");
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("url", url);
        long start = System.currentTimeMillis();
        HttpURLConnection connection = null;
        try {
            connection = (HttpURLConnection) new URL(url).openConnection();
            connection.setRequestMethod("POST");
            connection.setConnectTimeout(5000); connection.setReadTimeout(120000);
            byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
            connection.setDoOutput(true);
            connection.setRequestProperty("Content-Type", "application/json;charset=UTF-8");
            connection.setRequestProperty("Accept", "application/json");
            connection.setFixedLengthStreamingMode(bytes.length);
            try (OutputStream out = connection.getOutputStream()) { out.write(bytes); }
            int status = connection.getResponseCode();
            InputStream in = status >= 400 ? connection.getErrorStream() : connection.getInputStream();
            result.put("status", status);
            result.put("response", in == null ? "" : new String(ErpMock.readBody(in), StandardCharsets.UTF_8));
        } catch (IOException ex) {
            result.put("status", 0);
            result.put("response", "连接 WMS 失败：" + ex.getMessage());
        } finally {
            if (connection != null) connection.disconnect();
        }
        result.put("ms", System.currentTimeMillis() - start);
        return result;
    }
}
