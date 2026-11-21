package local.ops;

import java.io.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.time.Instant;
import java.util.*;
import java.util.concurrent.*;

/** Local builds only. No application startup or database logging. */
final class WmsPackages implements AutoCloseable {
    private final Path root, output;
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private final Map<String, Object> state = new LinkedHashMap<>();
    private final Deque<String> logs = new ArrayDeque<>();
    private Process process;
    private String buildPid;
    private boolean running, closed;

    WmsPackages(Path root) {
        this.root = root;
        output = root.resolve("testPackageWms");
        state.put("status", "idle");
        state.put("message", "选择项目，开始打包。");
    }

    synchronized Map<String, Object> snapshot() {
        Map<String, Object> result = new LinkedHashMap<>(state);
        result.put("outputDirectory", output.toString());
        result.put("logs", new ArrayList<>(logs));
        return result;
    }

    synchronized boolean start(String target) {
        if (!target.equals("wms") && !target.equals("app")) throw new IllegalArgumentException("未知打包项目。");
        if (running || closed) return false;
        running = true;
        logs.clear(); state.clear();
        state.put("status", "running"); state.put("target", target);
        state.put("startedAt", Instant.now().toString());
        state.put("message", target.equals("wms") ? "正在构建 WMS 测试包…" : "正在构建 WMS APP Debug 包…");
        worker.submit(() -> build(target));
        return true;
    }

    synchronized void log(String line) {
        if (logs.size() >= 400) logs.removeFirst();
        logs.addLast(line.length() > 2000 ? line.substring(0, 2000) : line);
    }

    private void build(String target) {
        try {
            Path script = root.resolve("scripts/package-wms.ps1");
            if (!Files.isRegularFile(script)) throw new IOException("缺少打包脚本：" + script);
            String powershell = Paths.get(System.getenv("SystemRoot"), "System32", "WindowsPowerShell", "v1.0", "powershell.exe").toString();
            ProcessBuilder builder = new ProcessBuilder(powershell, "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", script.toString(), "-Target", target);
            builder.directory(root.toFile()); builder.redirectErrorStream(true);
            // Reuse the JDK running this tool, even when the login PATH differs.
            Path jdk = Paths.get(System.getProperty("java.home"));
            if (jdk.getFileName().toString().equalsIgnoreCase("jre")) jdk = jdk.getParent();
            builder.environment().put("JAVA_HOME", jdk.toString());
            synchronized (this) {
                if (closed) throw new IOException("服务正在关闭。");
                process = builder.start();
            }
            try (BufferedReader reader = new BufferedReader(new InputStreamReader(process.getInputStream(), StandardCharsets.UTF_8))) {
                String line;
                while ((line = reader.readLine()) != null) {
                    if (line.matches("__OPS_BUILD_PID:[0-9]+")) {
                        synchronized (this) { buildPid = line.substring("__OPS_BUILD_PID:".length()); }
                    } else log(line);
                }
            }
            int code = process.waitFor();
            if (code != 0) throw new IOException("打包失败（退出码 " + code + "），请查看下方构建日志。");
            Path artifact = output.resolve(target.equals("wms") ? "ROOT.jar" : "wms-app-debug.apk");
            if (!Files.isRegularFile(artifact) || Files.size(artifact) == 0) throw new IOException("未找到有效的输出包：" + artifact);
            synchronized (this) {
                state.put("status", "success"); state.put("path", artifact.toString()); state.put("size", Files.size(artifact));
                state.put("message", "打包完成，已覆盖保存到输出目录。");
            }
        } catch (Exception ex) {
            if (ex instanceof InterruptedException) Thread.currentThread().interrupt();
            log(ex.getMessage() == null ? ex.toString() : ex.getMessage());
            synchronized (this) { state.put("status", "error"); state.put("message", ex.getMessage()); }
        } finally {
            synchronized (this) { state.put("finishedAt", Instant.now().toString()); running = false; process = null; buildPid = null; }
        }
    }

    @Override public synchronized void close() {
        closed = true;
        if (process != null && process.isAlive()) {
            try {
                if (buildPid != null) {
                    String taskkill = Paths.get(System.getenv("SystemRoot"), "System32", "taskkill.exe").toString();
                    new ProcessBuilder(taskkill, "/PID", buildPid, "/T", "/F").start();
                } else process.destroyForcibly();
            } catch (IOException ex) { process.destroyForcibly(); }
        }
        worker.shutdownNow();
    }
}
