package local.ops;

import com.sun.net.httpserver.*;
import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicBoolean;

public final class OpsServer {
    private final Path root, runtime;
    private final Bridge bridge;
    private final Database database;
    private final WmsPackages packages;
    private final AsrsMock asrs;
    private final ErpMock erp;
    private final PreparedExports exports;
    private final Map<String, Session> sessions = new ConcurrentHashMap<>();
    private final Map<String, Job> jobs = new ConcurrentHashMap<>();
    private final AtomicBoolean busy = new AtomicBoolean();
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private final boolean windows = System.getProperty("os.name").toLowerCase(Locale.ROOT).contains("windows");
    private final int port;
    static final class Job {
        final Map<String, Object> result = new LinkedHashMap<>();
        volatile boolean done;
        final long created = System.currentTimeMillis();
        Job(String id) { result.put("jobId", id); result.put("status", "running"); }
        synchronized String json() { return Json.object(result); }
        synchronized void progress(String stage, String message) { result.put("stage", stage); result.put("message", message); }
        synchronized void finish(Map<String, Object> values) { result.putAll(values); done = true; }
    }
    static Properties loadConfig(Path root) throws IOException {
        Properties p = new Properties();
        Path file = root.resolve("backend/config.properties");
        if (Files.exists(file)) try (Reader reader = Files.newBufferedReader(file, StandardCharsets.UTF_8)) { p.load(reader); }
        return p;
    }
    private OpsServer(Path root, int port) throws IOException {
        this.root = root; this.port = port; bridge = new Bridge(root); database = new Database(root);
        packages = new WmsPackages(root);
        asrs = new AsrsMock(Integer.getInteger("ops.asrs.port", 59693), System.getProperty("ops.asrs.bind", "127.0.0.1"), System.getProperty("ops.asrs.wms", "http://localhost:82"), loadConfig(root));
        erp = new ErpMock(Integer.getInteger("ops.erp.port", 1234), System.getProperty("ops.erp.bind", "127.0.0.1"));
        exports = new PreparedExports(Paths.get(System.getProperty("ops.export.dir", "E:\\code\\hello_world\\tempFile")));
        runtime = Files.createTempDirectory("ops-tool-");
        Runtime.getRuntime().addShutdownHook(new Thread(() -> {
            worker.shutdownNow();
            packages.close();
            asrs.close();
            erp.close();
            // Each session owns a flat directory; never recursively remove user-selected paths.
            for (Session session : sessions.values()) cleanup(session.folder);
            try { Files.deleteIfExists(runtime); } catch (IOException ignored) { }
        }));
    }
    private void start() throws IOException {
        HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", port), 0);
        server.createContext("/api/", this::api);
        server.createContext("/", this::staticFile);
        server.setExecutor(Executors.newFixedThreadPool(8)); server.start();
        asrs.start();
        erp.start();
        System.out.println("Ops Tool: http://127.0.0.1:" + port);
    }
    public static void main(String[] args) throws Exception {
        Path root = Paths.get(System.getProperty("ops.root", ".")).toAbsolutePath().normalize();
        int port = Integer.parseInt(System.getProperty("ops.port", "8333"));
        if (!Files.isRegularFile(root.resolve("backend/windows/bridge.ps1"))) throw new IOException("Run from the project root or pass -Dops.root=<project path>.");
        new OpsServer(root, port).start();
    }
    private void api(HttpExchange exchange) throws IOException {
        try {
            String path = exchange.getRequestURI().getPath();
            String method = exchange.getRequestMethod();
            if (!validHost(exchange.getRequestHeaders().getFirst("Host"), port)) { reply(exchange, 403, map("message", "不允许的访问来源。")); return; }
            if (method.equals("GET") && path.equals("/api/packages")) { reply(exchange, 200, packages.snapshot()); return; }
            if (method.equals("GET") && path.equals("/api/asrs")) { reply(exchange, 200, asrs.snapshot()); return; }
            if (method.equals("GET") && path.equals("/api/erp")) { reply(exchange, 200, erp.snapshot()); return; }
            if (method.equals("GET") && path.equals("/api/testdata")) { reply(exchange, 200, map("esbUrl", TestDataPusher.DEFAULT_ESB, "mesUrl", TestDataPusher.DEFAULT_MES)); return; }
            if (method.equals("GET") && path.equals("/api/erp/request")) {
                try { reply(exchange, 200, erp.detail(Integer.parseInt(query(exchange.getRequestURI().getRawQuery()).getOrDefault("id", "0")))); }
                catch (IllegalArgumentException ex) { reply(exchange, 404, map("message", ex.getMessage())); }
                return;
            }
            if (method.equals("GET") && path.equals("/api/health")) { reply(exchange, 200, map("name", "运维小工具", "javaVersion", System.getProperty("java.version"), "windows", windows, "busy", busy.get(), "exportDirectory", exports.directory.toString(), "databaseConfigured", database.configured, "databaseConnected", database.check(), "databaseMessage", database.message())); return; }
            if (method.equals("GET") && path.equals("/api/history")) {
                try { reply(exchange, 200, map("records", database.history())); }
                catch (java.sql.SQLException ex) { reply(exchange, 200, map("records", Collections.emptyList(), "message", "数据库记录暂不可用：" + ex.getMessage())); }
                return;
            }
            if (method.equals("GET") && path.startsWith("/api/jobs/")) {
                Job job = jobs.get(path.substring("/api/jobs/".length()));
                if (job == null) { reply(exchange, 404, map("message", "任务不存在。")); return; }
                write(exchange, 200, "application/json; charset=utf-8", job.json().getBytes(StandardCharsets.UTF_8)); return;
            }
            if (!method.equals("POST")) { reply(exchange, 405, map("message", "请求方法不支持。")); return; }
            if (!"1".equals(exchange.getRequestHeaders().getFirst("X-Ops-Request")) || !validOrigin(exchange.getRequestHeaders().getFirst("Origin"), port)) { reply(exchange, 403, map("message", "请求来源无效，请从本机工具页面操作。")); return; }
            if (path.startsWith("/api/asrs/")) { asrsAction(exchange, path.substring("/api/asrs/".length())); return; }
            if (path.startsWith("/api/erp/")) { erpAction(exchange, path.substring("/api/erp/".length())); return; }
            if (path.equals("/api/testdata/push")) {
                Map<String, String> q = query(exchange.getRequestURI().getRawQuery());
                try { reply(exchange, 200, TestDataPusher.push(q.get("url"), body(exchange))); }
                catch (IllegalArgumentException ex) { reply(exchange, 400, map("message", ex.getMessage())); }
                return;
            }
            if (!windows) { reply(exchange, 400, map("message", "文件读取进程仅支持 Windows。")); return; }
            if (path.equals("/api/packages/wms") || path.equals("/api/packages/app")) {
                boolean started = packages.start(path.endsWith("/wms") ? "wms" : "app");
                reply(exchange, started ? 202 : 409, started ? packages.snapshot() : map("message", "已有打包任务正在运行，请等待完成。")); return;
            }
            String[] parts = path.split("/");
            if (parts.length == 5 && parts[2].equals("sessions") && parts[4].equals("export")) {
                Session prepared = sessions.get(parts[3]);
                if (prepared == null || prepared.sourcePath == null) { reply(exchange, 404, map("message", "导入文件不存在，请重新导入。")); return; }
                boolean overwrite = "overwrite=true".equals(exchange.getRequestURI().getRawQuery());
                Path destination = exports.destination(prepared);
                if (!overwrite && Files.exists(destination, LinkOption.NOFOLLOW_LINKS)) {
                    reply(exchange, 409, map("requiresOverwrite", true, "path", destination.toString(), "message", "目标目录已存在同名文件，是否覆盖？")); return;
                }
                startJob(exchange, prepared, "export", overwrite);
                return;
            }
            if (!path.equals("/api/files/import")) { reply(exchange, 404, map("message", "接口不存在。")); return; }
            String id = UUID.randomUUID().toString();
            Session session = new Session(id, Files.createDirectory(runtime.resolve(id))); sessions.put(id, session);
            if (!startJob(exchange, session, "import", false)) { sessions.remove(id); cleanup(session.folder); }
        } catch (Exception ex) { reply(exchange, 500, map("message", ex.getMessage() == null ? "操作失败。" : ex.getMessage())); }
        finally { exchange.close(); }
    }
    private void asrsAction(HttpExchange exchange, String action) throws IOException {
        Map<String, String> query = query(exchange.getRequestURI().getRawQuery());
        try {
            switch (action) {
                case "start": asrs.start(); break;
                case "stop": asrs.stop(); break;
                case "clear": asrs.clear(); break;
                case "config": asrs.setWmsBase(query.get("wmsBase")); break;
                case "mode": asrs.setMode(query.get("appId"), query.get("mode")); break;
                case "inject": asrs.inject(query.get("appId"), query.get("api"), body(exchange)); break;
                case "login": reply(exchange, 200, asrs.login(query.get("appId"))); return;
                case "query": reply(exchange, 200, asrs.query(query.get("appId"), query.get("api"), query.get("value"))); return;
                case "callback": reply(exchange, 200, asrs.callback(Integer.parseInt(query.getOrDefault("task", "0")), query.get("api"), query.get("appId"), body(exchange))); return;
                default: reply(exchange, 404, map("message", "接口不存在。")); return;
            }
            reply(exchange, 200, asrs.snapshot());
        } catch (IllegalArgumentException ex) { reply(exchange, 400, map("message", ex.getMessage())); }
        catch (IOException ex) { reply(exchange, 502, map("message", "连接 WMS 失败：" + ex.getMessage())); }
    }
    private void erpAction(HttpExchange exchange, String action) throws IOException {
        Map<String, String> query = query(exchange.getRequestURI().getRawQuery());
        try {
            switch (action) {
                case "start": erp.start(); break;
                case "stop": erp.stop(); break;
                case "clear": erp.clear(); break;
                case "all": erp.configureAll(query.get("mode")); break;
                case "config": {
                    String text = body(exchange);
                    erp.configure(query.get("id"), query.get("mode"), query.get("failMessage"), query.containsKey("custom") ? text : null);
                    break;
                }
                case "preview": reply(exchange, 200, map("response", erp.preview(query.get("id"), body(exchange)))); return;
                default: reply(exchange, 404, map("message", "接口不存在。")); return;
            }
            reply(exchange, 200, erp.snapshot());
        } catch (IllegalArgumentException ex) { reply(exchange, 400, map("message", ex.getMessage())); }
    }
    private static String body(HttpExchange exchange) throws IOException { return new String(ErpMock.readBody(exchange.getRequestBody()), StandardCharsets.UTF_8); }
    static Map<String, String> query(String raw) throws UnsupportedEncodingException {
        Map<String, String> values = new HashMap<>();
        if (raw == null || raw.isEmpty()) return values;
        for (String pair : raw.split("&")) {
            int eq = pair.indexOf('=');
            if (eq > 0) values.put(URLDecoder.decode(pair.substring(0, eq), "UTF-8"), URLDecoder.decode(pair.substring(eq + 1), "UTF-8"));
        }
        return values;
    }
    private boolean startJob(HttpExchange exchange, Session session, String action, boolean overwrite) throws IOException {
        if (!busy.compareAndSet(false, true)) { reply(exchange, 409, map("message", "其他操作正在进行，请等待完成。")); return false; }
        try {
            jobs.entrySet().removeIf(entry -> entry.getValue().done && System.currentTimeMillis() - entry.getValue().created > 3600000);
            String id = UUID.randomUUID().toString(); Job job = new Job(id); jobs.put(id, job);
            worker.submit(() -> execute(session, job, action, overwrite));
            reply(exchange, 202, map("jobId", id)); return true;
        } catch (IOException | RuntimeException ex) { busy.set(false); throw ex; }
    }
    private void execute(Session session, Job job, String action, boolean overwrite) {
        boolean retained = action.equals("export");
        try {
            Map<String, String> result = bridge.run(action, session, job::progress);
            if ("true".equals(result.get("cancelled"))) { String warning = database.record(session, action, "cancelled", null, result.get("message")); job.finish(map("status", "cancelled", "message", result.get("message"), "databaseWarning", warning)); return; }
            if (!"true".equals(result.get("ok"))) throw new IOException(result.getOrDefault("message", "本地操作失败。"));
            if (action.equals("import")) {
                session.sourcePath = result.get("sourcePath"); session.name = result.get("name"); session.size = result.get("size"); session.outputName = result.get("outputName");
                Path destination = exports.destination(session);
                String warning = database.record(session, action, "success", null, result.get("message"));
                retained = true;
                job.finish(map("status", "success", "sessionId", session.id, "name", session.name, "size", session.size, "outputName", session.outputName, "exportPath", destination.toString(), "message", result.get("message"), "databaseWarning", warning));
                return;
            }
            session.format = result.get("format");
            String generatedName = result.get("generatedName");
            if (generatedName == null || generatedName.contains("/") || generatedName.contains("\\")) throw new IOException("本地桥接未返回有效的生成文件名。");
            session.generated = session.folder.resolve(generatedName).normalize();
            if (!session.generated.getParent().equals(session.folder) || !Files.isRegularFile(session.generated, LinkOption.NOFOLLOW_LINKS)) throw new IOException("本地桥接生成文件无效。");
            job.progress("verifying", "读取完成，正在分块校验文件…");
            session.checksum = PreparedExports.checksum(session.generated);
            job.progress("writing", "正在分块写入并校验输出文件…");
            Path saved = exports.write(session, overwrite);
            String warning = database.record(session, action, "success", saved.toString(), result.get("message"));
            retained = false;
            job.finish(map("status", "success", "path", saved.toString(), "outputSize", result.get("outputSize"), "format", session.format, "notepadProcessId", result.get("notepadProcessId"), "readerExecutable", result.get("readerExecutable"), "sha256", hex(session.checksum), "message", "自建 notepad.exe 进程读取完成，Java 已按字节写入并导出。", "databaseWarning", warning));
        } catch (FileAlreadyExistsException ex) {
            job.finish(map("status", "conflict", "requiresOverwrite", true, "path", ex.getFile(), "message", "同名文件已存在，是否覆盖？"));
        } catch (Exception ex) {
            database.record(session, action, "error", null, ex.getMessage());
            job.finish(map("status", "error", "message", ex.getMessage() == null ? "操作失败。" : ex.getMessage()));
        } finally { if (!retained) { sessions.remove(session.id); cleanup(session.folder); } busy.set(false); }
    }
    private static void cleanup(Path folder) {
        try (DirectoryStream<Path> files = Files.newDirectoryStream(folder)) {
            for (Path file : files) if (Files.isRegularFile(file, LinkOption.NOFOLLOW_LINKS)) Files.deleteIfExists(file);
        } catch (IOException ignored) { }
        try { Files.deleteIfExists(folder); } catch (IOException ignored) { }
    }
    static boolean validHost(String host, int port) { return host != null && (host.equals("127.0.0.1:" + port) || host.equals("localhost:" + port)); }
    static boolean validOrigin(String origin, int port) { return origin == null || origin.equals("http://127.0.0.1:" + port) || origin.equals("http://localhost:" + port) || origin.equals("http://127.0.0.1:5174") || origin.equals("http://localhost:5174"); }
    static Map<String, Object> map(Object... entries) {
        Map<String, Object> values = new LinkedHashMap<>();
        for (int i = 0; i < entries.length; i += 2) values.put((String)entries[i], entries[i + 1]);
        return values;
    }
    private static String hex(byte[] bytes) {
        StringBuilder value = new StringBuilder();
        for (byte b : bytes) value.append(String.format("%02x", b & 0xff));
        return value.toString();
    }
    private void staticFile(HttpExchange exchange) throws IOException {
        try {
            if (!validHost(exchange.getRequestHeaders().getFirst("Host"), port)) { reply(exchange, 403, map("message", "不允许的访问来源。")); return; }
            if (!exchange.getRequestMethod().equals("GET")) { reply(exchange, 405, map("message", "请求方法不支持。")); return; }
            Path dist = root.resolve("frontend/dist").normalize(); String uri = exchange.getRequestURI().getPath();
            Path file = dist.resolve(uri.equals("/") ? "index.html" : uri.substring(1)).normalize();
            if (!file.startsWith(dist) || !Files.isRegularFile(file)) { reply(exchange, 404, map("message", "页面未构建，请运行启动脚本或前端开发服务器。")); return; }
            String name = file.getFileName().toString(); String type = name.endsWith(".html") ? "text/html; charset=utf-8" : name.endsWith(".js") ? "text/javascript; charset=utf-8" : name.endsWith(".css") ? "text/css; charset=utf-8" : "application/octet-stream";
            write(exchange, 200, type, Files.readAllBytes(file));
        } finally { exchange.close(); }
    }
    private static void reply(HttpExchange exchange, int code, Map<String, Object> body) throws IOException { write(exchange, code, "application/json; charset=utf-8", Json.object(body).getBytes(StandardCharsets.UTF_8)); }
    private static void write(HttpExchange exchange, int code, String type, byte[] bytes) throws IOException {
        exchange.getResponseHeaders().set("Content-Type", type); exchange.getResponseHeaders().set("Cache-Control", "no-store"); exchange.getResponseHeaders().set("X-Content-Type-Options", "nosniff");
        exchange.sendResponseHeaders(code, bytes.length);
        try (OutputStream out = exchange.getResponseBody()) { out.write(bytes); }
    }
}
