$ErrorActionPreference = 'Stop'

function Get-ReaderExecutable {
    $source = Join-Path $PSScriptRoot 'NotepadReader.cs'
    $version = (Get-FileHash -LiteralPath $source -Algorithm SHA256).Hash.ToLowerInvariant()
    $directory = Join-Path (Split-Path -Parent $PSScriptRoot) ("target\notepad-reader\" + $version)
    $executable = Join-Path $directory 'notepad.exe'
    if (Test-Path -LiteralPath $executable -PathType Leaf) { return $executable }
    New-Item -ItemType Directory -Path $directory -Force | Out-Null
    $temporary = Join-Path $directory ([Guid]::NewGuid().ToString('N') + '.exe')
    $compiler = Join-Path ([Runtime.InteropServices.RuntimeEnvironment]::GetRuntimeDirectory()) 'csc.exe'
    try {
        $diagnostics = & $compiler /nologo /target:winexe /optimize+ "/out:$temporary" $source 2>&1
        if ($LASTEXITCODE -ne 0) { throw ("读取进程编译失败：" + ($diagnostics -join "`n")) }
        try { [IO.File]::Move($temporary, $executable) }
        catch { if (-not (Test-Path -LiteralPath $executable -PathType Leaf)) { throw } }
    } finally { if (Test-Path -LiteralPath $temporary) { Remove-Item -LiteralPath $temporary } }
    return $executable
}

function Read-WithNotepadProcess([string]$InputPath, [string]$PayloadPath, [scriptblock]$OnProgress) {
    $inputFullPath = [IO.Path]::GetFullPath($InputPath)
    $payloadFullPath = [IO.Path]::GetFullPath($PayloadPath)
    if ($inputFullPath.Equals($payloadFullPath, [StringComparison]::OrdinalIgnoreCase)) { throw '读取缓存不能覆盖输入文件。' }
    $executable = Get-ReaderExecutable
    $start = New-Object Diagnostics.ProcessStartInfo
    $start.FileName = $executable
    $start.Arguments = '"' + $inputFullPath + '"'
    $start.UseShellExecute = $false
    $start.CreateNoWindow = $true
    $start.RedirectStandardOutput = $true
    $start.RedirectStandardError = $true
    $start.StandardErrorEncoding = [Text.Encoding]::UTF8
    $process = New-Object Diagnostics.Process
    $process.StartInfo = $start
    $stream = $null
    $succeeded = $false
    $started = $false
    try {
        if (-not $process.Start()) { throw '读取进程未能启动。' }
        $started = $true
        $readerId = $process.Id
        $stream = New-Object IO.FileStream($payloadFullPath, [IO.FileMode]::Create, [IO.FileAccess]::Write, [IO.FileShare]::None)
        # Consume binary stdout without any text decoding or re-encoding.
        $transfer = $process.StandardOutput.BaseStream.CopyToAsync($stream)
        $errorText = $process.StandardError.ReadToEndAsync()
        # Large transfers have no total time limit. Abort only a stalled transfer.
        $lastBytes = [long]0
        $lastActivity = [Diagnostics.Stopwatch]::StartNew()
        while (-not $process.WaitForExit(1000)) {
            if ($transfer.IsFaulted) { $null = $transfer.GetAwaiter().GetResult() }
            $copiedBytes = (New-Object IO.FileInfo($payloadFullPath)).Length
            if ($copiedBytes -ne $lastBytes) { $lastBytes = $copiedBytes; $lastActivity.Restart() }
            if ($OnProgress) { & $OnProgress $copiedBytes }
            if ($lastActivity.Elapsed.TotalSeconds -gt 120) { throw '读取进程连续 120 秒未传输数据，已停止。' }
        }
        $null = $transfer.GetAwaiter().GetResult()
        $errorMessage = $errorText.GetAwaiter().GetResult()
        if ($process.ExitCode -ne 0) { throw ("读取进程失败：" + $errorMessage.Trim()) }
        $stream.Flush($true)
        $length = $stream.Length
        $succeeded = $true
        return @{ executable = $executable; processId = $readerId; size = $length }
    } finally {
        if ($started -and -not $process.HasExited) { $process.Kill(); $process.WaitForExit() }
        if ($stream) { $stream.Dispose() }
        $process.Dispose()
        if (-not $succeeded -and (Test-Path -LiteralPath $payloadFullPath)) { Remove-Item -LiteralPath $payloadFullPath }
    }
}
