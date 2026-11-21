package local.ops;

import java.io.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.util.*;
import java.util.concurrent.TimeUnit;
import java.util.function.BiConsumer;

final class Bridge {
    private final Path script;
    Bridge(Path root) { script = root.resolve("backend/windows/bridge.ps1"); }
    Map<String, String> run(String action, Session session, BiConsumer<String, String> progress) throws Exception {
        Path result = session.folder.resolve("result.properties");
        Files.deleteIfExists(result);
        List<String> args = new ArrayList<>(Arrays.asList("powershell.exe", "-NoLogo", "-NoProfile", "-STA", "-ExecutionPolicy", "Bypass", "-File", script.toString(), "-Action", action, "-Workspace", session.folder.toString(), "-ResultFile", result.toString()));
        if (action.equals("export")) Collections.addAll(args, "-InputPath", session.sourcePath);
        Process process = new ProcessBuilder(args).redirectOutput(session.folder.resolve("bridge.log").toFile()).redirectErrorStream(true).start();
        try {
            long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(1260);
            Path progressFile = session.folder.resolve("progress.properties");
            String previousMessage = null;
            while (!process.waitFor(200, TimeUnit.MILLISECONDS)) {
                if (action.equals("import") && System.nanoTime() > deadline) { process.destroyForcibly(); throw new IOException("文件选择超时，请重新导入。"); }
                if (Files.exists(progressFile)) {
                    try {
                        Map<String, String> update = readResult(progressFile);
                        String message = update.get("message");
                        if (!Objects.equals(message, previousMessage)) { previousMessage = message; progress.accept(update.get("stage"), message); }
                    } catch (IOException ignored) { }
                }
            }
            if (!Files.exists(result)) throw new IOException("Windows 桥接未正常完成，请查看运行日志。");
            return readResult(result);
        } finally { if (process.isAlive()) process.destroyForcibly(); }
    }
    static Map<String, String> readResult(Path path) throws IOException {
        Properties properties = new Properties();
        try (Reader reader = Files.newBufferedReader(path, StandardCharsets.UTF_8)) { properties.load(reader); }
        Map<String, String> result = new LinkedHashMap<>();
        try {
            for (String key : properties.stringPropertyNames()) result.put(key, new String(Base64.getDecoder().decode(properties.getProperty(key)), StandardCharsets.UTF_8));
        } catch (IllegalArgumentException ex) { throw new IOException("本地桥接响应无效。", ex); }
        return result;
    }
}
