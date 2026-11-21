$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
& (Join-Path $PSScriptRoot 'build-backend.ps1') -SkipDriver
$classes = Join-Path $projectRoot 'backend\target\classes'
$testClasses = Join-Path $projectRoot 'backend\target\test-classes'
New-Item -ItemType Directory -Path $testClasses -Force | Out-Null
& javac -encoding UTF-8 -source 1.8 -target 1.8 -cp $classes -d $testClasses (Join-Path $projectRoot 'backend\src\test\java\local\ops\LargeFileChecks.java')
if ($LASTEXITCODE -ne 0) { throw 'Large-file test compilation failed.' }
& java -Xmx64m -cp "$classes;$testClasses" local.ops.LargeFileChecks $projectRoot
if ($LASTEXITCODE -ne 0) { throw '500 MB integration check failed.' }
