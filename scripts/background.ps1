param([ValidateSet('Install', 'Uninstall', 'Start', 'Stop', 'Status', 'Run')][string]$Action = 'Status')
$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
$runtime = Join-Path $projectRoot '.runtime\background'
$configFile = Join-Path $runtime 'config.json'
$stateFile = Join-Path $runtime 'state.json'
$stopFile = Join-Path $runtime 'stop'
$lockFile = Join-Path $runtime 'supervisor.lock'
$rootHash = [Security.Cryptography.SHA256]::Create()
try { $id = ([BitConverter]::ToString($rootHash.ComputeHash([Text.Encoding]::UTF8.GetBytes($projectRoot.ToLowerInvariant())))).Replace('-', '').Substring(0, 12) }
finally { $rootHash.Dispose() }
$shortcutFile = Join-Path ([Environment]::GetFolderPath('Startup')) ("OpsTool-$id.lnk")
New-Item -ItemType Directory -Force -Path $runtime | Out-Null

function Test-Supervisor {
    if (-not (Test-Path -LiteralPath $stateFile)) { return $false }
    try {
        $state = Get-Content -LiteralPath $stateFile -Raw | ConvertFrom-Json
        $process = Get-CimInstance Win32_Process -Filter "ProcessId=$($state.supervisorPid)"
        return $null -ne $process -and $process.CommandLine.Contains((Join-Path $PSScriptRoot 'background.ps1')) -and $process.CommandLine.Contains('-Action Run')
    } catch { return $false }
}

function Write-Log([string]$message) {
    Add-Content -LiteralPath (Join-Path $runtime 'supervisor.log') -Encoding UTF8 -Value ("{0:yyyy-MM-dd HH:mm:ss} {1}" -f (Get-Date), $message)
}

if ($Action -eq 'Install') {
    # Resolve and save the JDK path now; login startup must not depend on IDEA or PATH.
    $javaPath = Join-Path (Split-Path -Parent (Get-Command javac.exe -ErrorAction Stop).Source) 'java.exe'
    $versionInfo = New-Object Diagnostics.ProcessStartInfo
    $versionInfo.FileName = $javaPath
    $versionInfo.Arguments = '-version'
    $versionInfo.UseShellExecute = $false
    $versionInfo.CreateNoWindow = $true
    $versionInfo.RedirectStandardError = $true
    $versionProcess = [Diagnostics.Process]::Start($versionInfo)
    try { $version = $versionProcess.StandardError.ReadToEnd(); $versionProcess.WaitForExit() }
    finally { $versionProcess.Dispose() }
    if ($version -notmatch 'version "1\.8\.') { throw 'This project requires JDK 1.8. Set javac.exe on PATH to JDK 1.8 before installing.' }
    & (Join-Path $PSScriptRoot 'build-backend.ps1')
    Push-Location -LiteralPath (Join-Path $projectRoot 'frontend')
    try {
        if (-not (Test-Path -LiteralPath 'node_modules')) {
            & npm.cmd ci --cache (Join-Path $projectRoot '.cache\npm')
            if ($LASTEXITCODE -ne 0) { throw 'Frontend dependency installation failed.' }
        }
        & npm.cmd run build
        if ($LASTEXITCODE -ne 0) { throw 'Frontend build failed.' }
    } finally { Pop-Location }
    if (-not (Test-Path -LiteralPath (Join-Path $projectRoot 'backend\config.properties'))) {
        throw 'Configure backend/config.properties before installing background startup.'
    }
    @{ javaPath = $javaPath } | ConvertTo-Json | Set-Content -LiteralPath $configFile -Encoding UTF8
    $shell = New-Object -ComObject WScript.Shell
    $shortcut = $shell.CreateShortcut($shortcutFile)
    $shortcut.TargetPath = Join-Path $env:SystemRoot 'System32\wscript.exe'
    $shortcut.Arguments = '//B //NoLogo "' + (Join-Path $PSScriptRoot 'background.vbs') + '"'
    $shortcut.WorkingDirectory = $projectRoot
    $shortcut.Description = 'Ops Tool - silent startup after Windows sign-in'
    $shortcut.WindowStyle = 7
    $shortcut.Save()
    Write-Host "Installed sign-in startup: $shortcutFile"
    $Action = 'Start'
}

if ($Action -eq 'Uninstall') {
    if (Test-Path -LiteralPath $shortcutFile) { Remove-Item -LiteralPath $shortcutFile }
    Write-Host 'Sign-in startup removed. The current background instance will also stop.'
    $Action = 'Stop'
}

if ($Action -eq 'Start') {
    if (-not (Test-Path -LiteralPath $configFile)) { throw 'Run this script with -Action Install first.' }
    if (Test-Supervisor) { Write-Host 'Background supervisor is already running.'; exit 0 }
    if (Test-Path -LiteralPath $stopFile) { Remove-Item -LiteralPath $stopFile }
    Start-Process -FilePath (Join-Path $env:SystemRoot 'System32\wscript.exe') -ArgumentList ('//B //NoLogo "' + (Join-Path $PSScriptRoot 'background.vbs') + '"') -WindowStyle Hidden | Out-Null
    for ($attempt = 0; $attempt -lt 20; $attempt++) {
        Start-Sleep -Milliseconds 500
        if (Test-Supervisor) { Write-Host 'Background supervisor started. Open http://127.0.0.1:8333'; exit 0 }
    }
    throw "Background startup failed. See $runtime\supervisor.log"
}

if ($Action -eq 'Stop') {
    Set-Content -LiteralPath $stopFile -Value 'stop' -Encoding ASCII
    for ($attempt = 0; $attempt -lt 30; $attempt++) {
        if (-not (Test-Supervisor)) { Write-Host 'Background instance stopped. Sign-in startup is unchanged unless Uninstall was used.'; exit 0 }
        Start-Sleep -Milliseconds 500
    }
    throw 'Supervisor did not stop within 15 seconds. Check the background logs.'
}

if ($Action -eq 'Status') {
    Write-Host "Sign-in startup enabled: $(Test-Path -LiteralPath $shortcutFile)"
    Write-Host "Background supervisor running: $(Test-Supervisor)"
    Write-Host "Logs: $runtime"
    try { (Invoke-WebRequest -UseBasicParsing -Uri 'http://127.0.0.1:8333/api/health' -TimeoutSec 8).Content }
    catch { Write-Host 'HTTP service is not responding.' }
    exit 0
}

# Keep the interactive desktop session so the native file picker remains usable.
# The exclusive file lock prevents duplicate supervisors, including simultaneous logins/starts.
$lock = $null
$child = $null
try {
    try { $lock = [IO.File]::Open($lockFile, [IO.FileMode]::OpenOrCreate, [IO.FileAccess]::ReadWrite, [IO.FileShare]::None) }
    catch [IO.IOException] { exit 0 }
    if (Test-Path -LiteralPath $stopFile) { Remove-Item -LiteralPath $stopFile }
    @{ supervisorPid = $PID } | ConvertTo-Json | Set-Content -LiteralPath $stateFile -Encoding UTF8
    $config = Get-Content -LiteralPath $configFile -Raw | ConvertFrom-Json
    if (-not (Test-Path -LiteralPath $config.javaPath)) { throw 'Saved Java executable no longer exists. Run -Action Install again.' }
    foreach ($required in @('backend\target\classes\local\ops\OpsServer.class', 'backend\target\lib\mysql-connector-j-8.0.33.jar', 'frontend\dist\index.html')) {
        if (-not (Test-Path -LiteralPath (Join-Path $projectRoot $required))) { throw "Missing $required. Run -Action Install again." }
    }
    Write-Log 'Supervisor started.'
    $waiting = $false
    while (-not (Test-Path -LiteralPath $stopFile)) {
        # Leave an existing IDEA/manual instance alone and take over when it exits.
        $listener = Get-NetTCPConnection -LocalPort 8333 -State Listen -ErrorAction SilentlyContinue
        if ($listener) {
            if (-not $waiting) { Write-Log 'Port 8333 is in use; waiting for the existing instance to exit.'; $waiting = $true }
            Start-Sleep -Seconds 3
            continue
        }
        $waiting = $false
        foreach ($name in @('stdout', 'stderr')) {
            $log = Join-Path $runtime "$name.log"
            if (Test-Path -LiteralPath $log) { Move-Item -LiteralPath $log -Destination (Join-Path $runtime "$name.previous.log") -Force }
        }
        $classPath = (Join-Path $projectRoot 'backend\target\classes') + ';' + (Join-Path $projectRoot 'backend\target\lib\*')
        $arguments = '-Dfile.encoding=UTF-8 "-Dops.root=' + $projectRoot + '" -Dops.port=8333 -cp "' + $classPath + '" local.ops.OpsServer'
        $child = Start-Process -FilePath $config.javaPath -ArgumentList $arguments -WorkingDirectory $projectRoot -WindowStyle Hidden -RedirectStandardOutput (Join-Path $runtime 'stdout.log') -RedirectStandardError (Join-Path $runtime 'stderr.log') -PassThru
        @{ supervisorPid = $PID; javaPid = $child.Id } | ConvertTo-Json | Set-Content -LiteralPath $stateFile -Encoding UTF8
        Write-Log "Started Java PID $($child.Id)."
        while (-not $child.HasExited -and -not (Test-Path -LiteralPath $stopFile)) { Start-Sleep -Seconds 1; $child.Refresh() }
        if (Test-Path -LiteralPath $stopFile) { break }
        Write-Log 'Java exited; retrying in 5 seconds.'
        $child.Dispose()
        $child = $null
        Start-Sleep -Seconds 5
    }
} catch {
    Write-Log $_.Exception.ToString()
    exit 1
} finally {
    if ($null -ne $child) {
        if (-not $child.HasExited) { $child.Kill(); $child.WaitForExit() }
        $child.Dispose()
    }
    if ($null -ne $lock) {
        if (Test-Path -LiteralPath $stateFile) { Remove-Item -LiteralPath $stateFile }
        Write-Log 'Supervisor stopped.'
        $lock.Dispose()
    }
}
