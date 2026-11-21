package local.ops;

import java.io.*;
import java.nio.channels.FileChannel;
import java.nio.file.*;
import java.security.*;
import java.util.Arrays;

final class PreparedExports {
    final Path directory;
    PreparedExports(Path directory) { this.directory = directory.toAbsolutePath().normalize(); }
    static byte[] checksum(byte[] content) {
        return digest().digest(content);
    }
    private static MessageDigest digest() {
        try { return MessageDigest.getInstance("SHA-256"); }
        catch (NoSuchAlgorithmException impossible) { throw new IllegalStateException(impossible); }
    }
    static byte[] checksum(Path path) throws IOException {
        MessageDigest digest = digest();
        byte[] buffer = new byte[65536];
        try (InputStream input = Files.newInputStream(path)) {
            int count;
            while ((count = input.read(buffer)) != -1) digest.update(buffer, 0, count);
        }
        return digest.digest();
    }
    Path destination(Session session) throws IOException {
        if (session.outputName == null || session.outputName.isEmpty() || session.outputName.contains("/") || session.outputName.contains("\\")) throw new IOException("输出文件名无效，请重新处理文件。");
        Path target = directory.resolve(session.outputName).normalize();
        if (!directory.equals(target.getParent())) throw new IOException("输出路径必须位于指定导出目录内。");
        if (session.sourcePath != null && target.toString().equalsIgnoreCase(Paths.get(session.sourcePath).toAbsolutePath().normalize().toString())) throw new IOException("输出文件不能覆盖输入文件。");
        return target;
    }
    Path write(Session session, boolean overwrite) throws IOException {
        if (session.generated == null || session.checksum == null) throw new IOException("文件尚未生成，请先选择文件并处理。");
        Path target = destination(session);
        Files.createDirectories(directory);
        if (Files.exists(target, LinkOption.NOFOLLOW_LINKS) && !overwrite) throw new FileAlreadyExistsException(target.toString());
        Path stage = Files.createTempFile(directory, ".ops-export-", ".tmp");
        try {
            MessageDigest digest = digest();
            byte[] buffer = new byte[65536];
            try (InputStream input = Files.newInputStream(session.generated);
                 OutputStream output = Files.newOutputStream(stage, StandardOpenOption.WRITE, StandardOpenOption.TRUNCATE_EXISTING)) {
                int count;
                while ((count = input.read(buffer)) != -1) {
                    output.write(buffer, 0, count);
                    digest.update(buffer, 0, count);
                }
            }
            if (!Arrays.equals(digest.digest(), session.checksum)) throw new IOException("已生成文件的内容发生变化，原目标文件未更改，请重新处理输入文件。");
            if (!Arrays.equals(checksum(stage), session.checksum)) throw new IOException("二进制复制校验失败，原目标文件未更改。");
            try (FileChannel channel = FileChannel.open(stage, StandardOpenOption.WRITE)) { channel.force(true); }
            // Default move fails if another file appeared since the existence check.
            if (overwrite) Files.move(stage, target, StandardCopyOption.REPLACE_EXISTING);
            else Files.move(stage, target);
            return target;
        } finally { Files.deleteIfExists(stage); }
    }
}
