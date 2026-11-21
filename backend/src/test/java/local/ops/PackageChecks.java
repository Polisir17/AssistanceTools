package local.ops;

import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.util.*;

/** Exercises task state and process output without building or starting WMS. */
public final class PackageChecks {
    private static void check(boolean condition) { if (!condition) throw new AssertionError(); }
    private static Map<String, Object> finished(WmsPackages packages) throws Exception {
        long deadline = System.currentTimeMillis() + 15000;
        while (packages.snapshot().get("status").equals("running")) {
            if (System.currentTimeMillis() > deadline) throw new AssertionError("Build did not finish");
            Thread.sleep(30);
        }
        return packages.snapshot();
    }
    public static void main(String[] args) throws Exception {
        Path root = Files.createTempDirectory("ops-package-check-");
        Path scripts = Files.createDirectories(root.resolve("scripts"));
        Path output = Files.createDirectories(root.resolve("testPackageWms"));
        Path script = scripts.resolve("package-wms.ps1");
        try (WmsPackages packages = new WmsPackages(root)) {
            check(packages.snapshot().get("status").equals("idle"));
            boolean invalid = false;
            try { packages.start("../unexpected"); } catch (IllegalArgumentException expected) { invalid = true; }
            check(invalid);
            for (int i = 0; i < 450; i++) packages.log("line " + i);
            List<?> logs = (List<?>) packages.snapshot().get("logs");
            check(logs.size() == 400 && logs.get(0).equals("line 50"));
            Files.write(script, Arrays.asList("param([string]$Target)", "[Console]::OutputEncoding = New-Object Text.UTF8Encoding($false)", "Start-Sleep -Milliseconds 300", "Write-Output 'Build complete'", "exit 0"), StandardCharsets.UTF_8);
            Files.write(output.resolve("ROOT.jar"), new byte[]{1, 2, 3});
            check(packages.start("wms"));
            check(!packages.start("app"));
            Map<String, Object> success = finished(packages);
            check(success.get("status").equals("success") && success.get("size").equals(3L));
            check(((List<?>) success.get("logs")).contains("Build complete"));
            Files.write(script, Arrays.asList("param([string]$Target)", "Write-Output 'intentional failure'", "exit 7"), StandardCharsets.UTF_8);
            check(packages.start("app"));
            check(finished(packages).get("status").equals("error"));
            check(Files.size(output.resolve("ROOT.jar")) == 3);
            Files.write(script, Arrays.asList("param([string]$Target)", "exit 0"), StandardCharsets.UTF_8);
            check(packages.start("app"));
            check(finished(packages).get("status").equals("error"));
        } finally {
            Files.deleteIfExists(script); Files.deleteIfExists(scripts);
            Files.deleteIfExists(output.resolve("ROOT.jar")); Files.deleteIfExists(output); Files.deleteIfExists(root);
        }
        System.out.println("Packaging checks passed: validation, bounded logs, duplicate rejection, success, failure, missing output, old artifact retained.");
    }
}
