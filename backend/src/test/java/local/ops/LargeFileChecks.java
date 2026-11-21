package local.ops;

import java.io.OutputStream;
import java.nio.ByteBuffer;
import java.nio.channels.FileChannel;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.security.MessageDigest;
import java.util.*;

/** Local bridge and binary export integration only; no server or database is started. */
public final class LargeFileChecks {
    public static void main(String[] args) throws Exception {
        Path root = Paths.get(args[0]).toAbsolutePath().normalize();
        Path runtime = Files.createDirectories(root.resolve(".runtime"));
        Path workspace = Files.createTempDirectory(runtime, "large-file-check-");
        Path input = workspace.resolve("large-" + UUID.randomUUID() + ".bin");
        Path outputDirectory = Files.createDirectories(root.resolve("tempFile"));
        String name = input.getFileName().toString();
        Path saved = outputDirectory.resolve(name.substring(0, name.length() - 4) + "copy.bin");
        Path proof = runtime.resolve("large-file-test-result.json");
        Files.write(proof, "{\"passed\":false,\"status\":\"running\"}".getBytes(StandardCharsets.UTF_8));
        long size = 500L * 1024 * 1024;
        long start = System.nanoTime();
        try {
            byte[] block = new byte[1024 * 1024];
            new Random(5174).nextBytes(block);
            MessageDigest expected = MessageDigest.getInstance("SHA-256");
            try (OutputStream output = Files.newOutputStream(input, StandardOpenOption.CREATE_NEW)) {
                for (long written = 0; written < size; written += block.length) {
                    output.write(block); expected.update(block);
                }
            }
            byte[] expectedHash = expected.digest();
            Session session = new Session("large-integration", workspace);
            session.sourcePath = input.toString(); session.outputName = saved.getFileName().toString();
            Bridge bridge = new Bridge(root);
            Map<String, String> result = bridge.run("export", session, (stage, message) -> System.out.println(message));
            if (!"true".equals(result.get("ok"))) throw new AssertionError(result.get("message"));
            session.generated = workspace.resolve(result.get("generatedName"));
            session.checksum = PreparedExports.checksum(session.generated);
            if (Files.size(session.generated) != size || !Arrays.equals(expectedHash, session.checksum)) throw new AssertionError("Reader changed the 500 MB input.");
            Path actual = new PreparedExports(outputDirectory).write(session, false);
            if (!actual.equals(saved) || Files.size(actual) != size || !Arrays.equals(expectedHash, PreparedExports.checksum(actual))) throw new AssertionError("500 MB export differs from expected bytes.");
            if (Files.size(input) != size || !Arrays.equals(expectedHash, PreparedExports.checksum(input))) throw new AssertionError("Input changed during export.");
            System.out.println("500 MB read and binary export verified; checking upper boundary.");
            Path oversized = workspace.resolve("oversized.bin");
            try (FileChannel file = FileChannel.open(oversized, StandardOpenOption.CREATE_NEW, StandardOpenOption.WRITE)) {
                file.position(size); file.write(ByteBuffer.wrap(new byte[] { 1 }));
            }
            Session oversizedSession = new Session("oversized-integration", workspace);
            oversizedSession.sourcePath = oversized.toString();
            Map<String, String> rejected = bridge.run("export", oversizedSession, (stage, message) -> {});
            if (!"false".equals(rejected.get("ok")) || !rejected.getOrDefault("message", "").contains("500 MB")) throw new AssertionError("500 MB + 1 byte must be rejected.");
            if (Files.exists(session.generated) || !Arrays.equals(expectedHash, PreparedExports.checksum(saved))) throw new AssertionError("Rejected read left partial payload or changed saved output.");
            Map<String, Object> report = new LinkedHashMap<>();
            report.put("passed", true); report.put("testedBytes", size);
            report.put("javaMaxHeapMB", Runtime.getRuntime().maxMemory() / (1024 * 1024));
            report.put("readerExecutable", result.get("readerExecutable"));
            report.put("outputMatchesExpected", true); report.put("oversizedInputRejected", true);
            report.put("rejectedReadPreservedOutput", true); report.put("databaseAccessed", false);
            report.put("elapsedSeconds", (System.nanoTime() - start) / 1_000_000_000L);
            Files.write(proof, Json.object(report).getBytes(StandardCharsets.UTF_8));
            System.out.println(Json.object(report));
        } finally {
            deleteTestFile(saved);
            try (DirectoryStream<Path> files = Files.newDirectoryStream(workspace)) {
                for (Path file : files) deleteTestFile(file);
            }
            Files.deleteIfExists(workspace);
        }
    }
    private static void deleteTestFile(Path path) throws Exception {
        // Windows file scanning can briefly keep a large test file open.
        for (int attempt = 0; ; attempt++) {
            try { Files.deleteIfExists(path); return; }
            catch (FileSystemException locked) {
                if (attempt >= 30) throw locked;
                Thread.sleep(1000);
            }
        }
    }
}
