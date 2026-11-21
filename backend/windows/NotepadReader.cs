using System;
using System.IO;
using System.Text;

// Project-owned, windowless reader. The executable is named notepad.exe;
// it never starts Windows Notepad and never opens or writes an output file.
internal static class NotepadReader {
    private const long MaxBytes = 500L * 1024 * 1024;
    [STAThread]
    private static int Main(string[] args) {
        try {
            if (args.Length != 1) throw new ArgumentException("Expected one input file path.");
            using (var input = new FileStream(Path.GetFullPath(args[0]), FileMode.Open, FileAccess.Read, FileShare.Read)) {
                if (input.Length > MaxBytes) throw new IOException("Input file exceeds 500 MB.");
                using (var output = Console.OpenStandardOutput()) {
                    byte[] buffer = new byte[65536];
                    int count;
                    long total = 0;
                    while ((count = input.Read(buffer, 0, buffer.Length)) > 0) {
                        total += count;
                        if (total > MaxBytes) throw new IOException("Input file exceeds 500 MB.");
                        output.Write(buffer, 0, count);
                    }
                    output.Flush();
                }
            }
            return 0;
        } catch (Exception error) {
            Console.Error.WriteLine(error.GetBaseException().Message);
            return 1;
        }
    }
}
