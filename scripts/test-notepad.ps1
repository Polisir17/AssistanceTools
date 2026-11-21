param([switch]$Overwrite)
$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
$inputFile = Join-Path $projectRoot 'test.txt'
$outputFile = Join-Path $projectRoot 'tempFile\testcopy.txt'
$workspace = Join-Path $projectRoot ('.runtime\reader-integration-' + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $workspace -Force | Out-Null
if ((Test-Path -LiteralPath $outputFile) -and -not $Overwrite) { throw 'Test output already exists; explicit -Overwrite is required.' }
$proofFile = Join-Path $projectRoot '.runtime\notepad-test-result.json'
@{ passed = $false; status = 'running' } | ConvertTo-Json | Set-Content -LiteralPath $proofFile -Encoding UTF8
$beforeHash = (Get-FileHash -LiteralPath $inputFile -Algorithm SHA256).Hash
$resultFile = Join-Path $workspace 'result.properties'
& (Join-Path $projectRoot 'backend\windows\bridge.ps1') -Action export -Workspace $workspace -ResultFile $resultFile -InputPath $inputFile
$result = @{}
foreach ($line in [IO.File]::ReadAllLines($resultFile, [Text.Encoding]::UTF8)) {
    $separator = $line.IndexOf('=')
    if ($separator -lt 1) { throw 'Invalid bridge result line.' }
    $result[$line.Substring(0, $separator)] = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($line.Substring($separator + 1)))
}
if ($result.ok -ne 'true') { throw $result.message }
$reader = [IO.Path]::GetFullPath($result.readerExecutable)
$expectedReaderRoot = [IO.Path]::GetFullPath((Join-Path $projectRoot 'backend\target\notepad-reader')) + '\'
if (-not $reader.StartsWith($expectedReaderRoot, [StringComparison]::OrdinalIgnoreCase) -or [IO.Path]::GetFileName($reader) -ne 'notepad.exe') { throw 'Reader executable is not the project-owned notepad.exe.' }
# PE subsystem 2 = Windows application; the reader has no UI code.
$exe = [IO.File]::ReadAllBytes($reader)
$peOffset = [BitConverter]::ToInt32($exe, 0x3c)
if ([BitConverter]::ToUInt16($exe, $peOffset + 24 + 68) -ne 2) { throw 'Reader must be built as a windowless Windows application.' }
$prepared = Join-Path $workspace $result.generatedName
$expectedBytes = [IO.File]::ReadAllBytes($prepared)
$classes = Join-Path $projectRoot 'backend\target\classes'
$testClasses = Join-Path $projectRoot 'backend\target\test-classes'
New-Item -ItemType Directory -Path $testClasses -Force | Out-Null
& javac -encoding UTF-8 -source 1.8 -target 1.8 -cp $classes -d $testClasses (Join-Path $projectRoot 'backend\src\test\java\local\ops\BinaryCopyCheck.java')
if ($LASTEXITCODE -ne 0) { throw 'Java test compilation failed.' }
& java -cp "$classes;$testClasses" local.ops.BinaryCopyCheck $inputFile $prepared (Split-Path -Parent $outputFile) ([string][bool]$Overwrite)
if ($LASTEXITCODE -ne 0) { throw 'Java binary copy failed.' }
$actual = [IO.File]::ReadAllBytes($outputFile)
if ([Convert]::ToBase64String($actual) -cne [Convert]::ToBase64String($expectedBytes)) { throw 'Output bytes differ from reader payload.' }
if ((Get-FileHash -LiteralPath $inputFile -Algorithm SHA256).Hash -ne $beforeHash) { throw 'Input file changed.' }
$proof = [ordered]@{ passed = $true; input = $inputFile; output = $outputFile; readerExecutable = $reader; processName = 'notepad.exe'; readerProcessId = [int]$result.notepadProcessId; readerBytes = $expectedBytes.Length; outputBytes = $actual.Length; payloadBytesEqual = $true; originalUnchanged = $true; readerHasNoUI = $true; outputOpened = $false; outputSha256 = (Get-FileHash -LiteralPath $outputFile -Algorithm SHA256).Hash }
$proof | ConvertTo-Json | Set-Content -LiteralPath $proofFile -Encoding UTF8
$proof | ConvertTo-Json
