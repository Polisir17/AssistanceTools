package local.ops;

import java.nio.file.Path;

final class Session {
    final String id;
    final Path folder;
    volatile String sourcePath, name, format, size;
    volatile String outputName;
    volatile Path generated;
    volatile byte[] checksum;
    Session(String id, Path folder) { this.id = id; this.folder = folder; }
}
