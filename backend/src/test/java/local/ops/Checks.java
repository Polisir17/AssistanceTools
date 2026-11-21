package local.ops;

import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.util.*;

public final class Checks {
    static void check(boolean condition) { if (!condition) throw new AssertionError(); }
    public static void main(String[] args) throws Exception {
        check(Json.quote("中文\n\"\\").equals("\"中文\\n\\\"\\\\\""));
        check(Json.object(OpsServer.map("records", Arrays.asList(OpsServer.map("id", 1, "ok", true)))).equals("{\"records\":[{\"id\":1,\"ok\":true}]}"));
        check(OpsServer.validHost("127.0.0.1:8333", 8333));
        check(!OpsServer.validHost("evil.test:8333", 8333));
        check(!OpsServer.validOrigin("https://evil.test", 8333));
        check(OpsServer.validOrigin("http://127.0.0.1:5174", 8333));
        OpsServer.Job job = new OpsServer.Job("test");
        job.progress("reading", "正在从记事本复制");
        check(job.json().contains("\"stage\":\"reading\""));
        job.finish(OpsServer.map("status", "success", "path", "E:\\output.txt"));
        check(job.done && job.json().contains("\"status\":\"success\""));
        Path result = Files.createTempFile("ops-check-", ".properties");
        try {
            Files.write(result, Arrays.asList("name=" + Base64.getEncoder().encodeToString("中文.log".getBytes(StandardCharsets.UTF_8))), StandardCharsets.UTF_8);
            check(Bridge.readResult(result).get("name").equals("中文.log"));
            Files.write(result, Arrays.asList("name=not-base64!"), StandardCharsets.UTF_8);
            boolean failed = false; try { Bridge.readResult(result); } catch (java.io.IOException expected) { failed = true; } check(failed);
        } finally { Files.deleteIfExists(result); }
        System.out.println("Java checks passed (10 cases).");
    }
}
