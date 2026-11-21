package local.ops;

import java.nio.file.*;
import java.util.Arrays;

public final class BinaryCopyCheck {
    public static void main(String[] args) throws Exception {
        Path input = Paths.get(args[0]).toAbsolutePath();
        Path prepared = Paths.get(args[1]).toAbsolutePath();
        Path directory = Paths.get(args[2]).toAbsolutePath();
        long size = Files.size(prepared);
        Session session = new Session("binary-integration", prepared.getParent());
        session.sourcePath = input.toString(); session.generated = prepared;
        String name = input.getFileName().toString(); int dot = name.lastIndexOf('.');
        session.outputName = dot > 0 ? name.substring(0, dot) + "copy" + name.substring(dot) : name + "copy";
        session.checksum = PreparedExports.checksum(prepared);
        Path saved = new PreparedExports(directory).write(session, Boolean.parseBoolean(args[3]));
        if (Files.size(saved) != size || !Arrays.equals(session.checksum, PreparedExports.checksum(saved))) throw new AssertionError("Binary output differs from reader payload.");
        System.out.println("Java binary copy verified: " + saved + " (" + size + " bytes)");
    }
}
