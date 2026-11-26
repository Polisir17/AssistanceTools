$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
& (Join-Path $PSScriptRoot 'build-backend.ps1') -SkipDriver
$classes = Join-Path $projectRoot 'backend\target\classes'
$testClasses = Join-Path $projectRoot 'backend\target\test-classes'
New-Item -ItemType Directory -Force -Path $testClasses | Out-Null
$testSources = @(Get-ChildItem -LiteralPath (Join-Path $projectRoot 'backend\src\test\java\local\ops') -Filter '*.java' | ForEach-Object FullName)
& javac -encoding UTF-8 -source 1.8 -target 1.8 -cp $classes -d $testClasses @testSources
if ($LASTEXITCODE -ne 0) { throw 'Java test compilation failed.' }
& java -cp "$classes;$testClasses" local.ops.Checks
if ($LASTEXITCODE -ne 0) { throw 'Java checks failed.' }
& java -cp "$classes;$testClasses" local.ops.PackageChecks
if ($LASTEXITCODE -ne 0) { throw 'Packaging checks failed.' }
& java -cp "$classes;$testClasses" local.ops.ExportChecks
if ($LASTEXITCODE -ne 0) { throw 'Fixed-directory export checks failed.' }
& java -cp "$classes;$testClasses" local.ops.AsrsChecks
if ($LASTEXITCODE -ne 0) { throw 'ASRS mock checks failed.' }
& java -cp "$classes;$testClasses" local.ops.TestDataChecks
if ($LASTEXITCODE -ne 0) { throw 'Test data checks failed.' }
& (Join-Path $PSScriptRoot 'test-bridge-data.ps1')
& (Join-Path $PSScriptRoot 'test-formats.ps1')
Push-Location -LiteralPath (Join-Path $projectRoot 'frontend')
try { & npm.cmd test; if ($LASTEXITCODE -ne 0) { throw 'Frontend checks failed.' } } finally { Pop-Location }
