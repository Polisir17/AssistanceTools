package local.ops;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;

public final class ExportChecks {
    private static int cases;
    private static void check(boolean ok) { if (!ok) throw new AssertionError(); cases++; }
    public static void main(String[] args) throws Exception {
        Path root = Files.createTempDirectory("ops-export-check-");
        Path directory = Files.createDirectory(root.resolve("导出 目录"));
        Path prepared = root.resolve("generated.txt");
        try {
            byte[] content = new byte[1024];
            for (int i = 0; i < content.length; i++) content[i] = (byte)(i % 256);
            Files.write(prepared, content);
            Session session = new Session("test", root);
            session.sourcePath = root.resolve("输入.txt").toString();
            session.outputName = "输入_副本.txt"; session.generated = prepared;
            session.checksum = PreparedExports.checksum(content);
            PreparedExports exports = new PreparedExports(directory);
            Path saved = exports.write(session, false);
            check(saved.getParent().equals(directory) && java.util.Arrays.equals(Files.readAllBytes(saved), content));
            Files.write(saved, "已有文件".getBytes(StandardCharsets.UTF_8));
            boolean conflict = false;
            try { exports.write(session, false); } catch (FileAlreadyExistsException expected) { conflict = true; }
            check(conflict);
            check(new String(Files.readAllBytes(saved), StandardCharsets.UTF_8).equals("已有文件"));
            check(Files.exists(prepared));
            exports.write(session, true);
            check(java.util.Arrays.equals(Files.readAllBytes(saved), content));
            Files.write(prepared, "被修改".getBytes(StandardCharsets.UTF_8));
            boolean altered = false;
            try { exports.write(session, true); } catch (IOException expected) { altered = true; }
            check(altered && java.util.Arrays.equals(Files.readAllBytes(saved), content));
            session.outputName = "../escape.txt";
            boolean escaped = false;
            try { exports.destination(session); } catch (IOException expected) { escaped = true; }
            check(escaped);
            session.outputName = "输入_副本.txt"; session.sourcePath = saved.toString();
            boolean sourceProtected = false;
            try { exports.write(session, true); } catch (IOException expected) { sourceProtected = true; }
            check(sourceProtected);
        } finally {
            try (DirectoryStream<Path> files = Files.newDirectoryStream(directory)) { for (Path file : files) Files.deleteIfExists(file); }
            Files.deleteIfExists(directory); Files.deleteIfExists(prepared); Files.deleteIfExists(root);
        }
        System.out.println("Fixed-directory export checks passed (" + cases + " cases).");
    }
}
