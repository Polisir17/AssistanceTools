$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
. (Join-Path $projectRoot 'backend\windows\reader-process.ps1')
$folder = Join-Path $projectRoot ('.runtime\reader-tests-' + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $folder -Force | Out-Null
$checks = 0
try {
    $fixtures = @(
        @{ name = 'empty.txt'; bytes = [byte[]]@() },
        @{ name = '中文 空格.txt'; bytes = [Text.Encoding]::UTF8.GetBytes("中文`r`nline`n`0end") },
        @{ name = 'bom.txt'; bytes = [byte[]]@(239,187,191,65,13,10) },
        @{ name = 'binary.xlsx'; bytes = [byte[]](0..255) },
        @{ name = 'no-extension'; bytes = [byte[]]@(255,254,65,0,0,0) }
    )
    foreach ($fixture in $fixtures) {
        $inputPath = Join-Path $folder $fixture.name
        $payload = Join-Path $folder 'payload.bin'
        [IO.File]::WriteAllBytes($inputPath, $fixture.bytes)
        $result = Read-WithNotepadProcess $inputPath $payload
        if ([Convert]::ToBase64String([IO.File]::ReadAllBytes($payload)) -cne [Convert]::ToBase64String($fixture.bytes)) { throw ("Byte preservation failed: " + $fixture.name) }
        if ($result.processId -le 0 -or $result.size -ne $fixture.bytes.Length) { throw 'Reader result invalid.' }
        $checks++
    }
    $failed = $false
    try { Read-WithNotepadProcess (Join-Path $folder 'missing.txt') (Join-Path $folder 'failure.bin') } catch { $failed = $true }
    if (-not $failed -or (Test-Path -LiteralPath (Join-Path $folder 'failure.bin'))) { throw 'Failed read must discard payload.' }
    $checks++
    $large = Join-Path $folder 'large.bin'
    $stream = [IO.File]::Create($large)
    try { $stream.SetLength(10MB + 1) } finally { $stream.Dispose() }
    $payload = Join-Path $folder 'large-payload.bin'
    $result = Read-WithNotepadProcess $large $payload
    if ($result.size -ne (10MB + 1) -or (Get-FileHash -LiteralPath $large).Hash -ne (Get-FileHash -LiteralPath $payload).Hash) { throw 'Files larger than the former 10 MB limit must copy exactly.' }
    $checks++
    Write-Host "Project-owned reader checks passed ($checks cases)."
} finally {
    $resolved = [IO.Path]::GetFullPath($folder)
    $expected = [IO.Path]::GetFullPath((Join-Path $projectRoot '.runtime')) + '\'
    if (-not $resolved.StartsWith($expected, [StringComparison]::OrdinalIgnoreCase)) { throw 'Unsafe test cleanup path.' }
    Get-ChildItem -LiteralPath $resolved -File | ForEach-Object { Remove-Item -LiteralPath $_.FullName }
    Remove-Item -LiteralPath $resolved
}
