param([Parameter(Mandatory = $true)][ValidateSet('wms', 'app')][string]$Target)
$ErrorActionPreference = 'Stop'
$utf8 = New-Object Text.UTF8Encoding($false)
[Console]::OutputEncoding = $utf8
$OutputEncoding = $utf8
Write-Output "__OPS_BUILD_PID:$PID"
$projectRoot = Split-Path -Parent $PSScriptRoot
$outputDirectory = Join-Path $projectRoot 'testPackageWms'
$runtimeDirectory = Join-Path $projectRoot '.runtime'
New-Item -ItemType Directory -Force -Path $outputDirectory, $runtimeDirectory | Out-Null
$lock = $null
$temporary = $null
try {
    try { $lock = [IO.File]::Open((Join-Path $runtimeDirectory 'wms-packages.lock'), 'OpenOrCreate', 'ReadWrite', 'None') }
    catch { throw 'Another packaging task is already running. Wait until it finishes.' }
    if (-not $env:JAVA_HOME -or -not (Test-Path -LiteralPath (Join-Path $env:JAVA_HOME 'bin\javac.exe'))) {
        $env:JAVA_HOME = Split-Path -Parent (Split-Path -Parent (Get-Command javac.exe -ErrorAction Stop).Source)
    }
    $env:PATH = (Join-Path $env:JAVA_HOME 'bin') + ';' + $env:PATH
    $env:JAVA_TOOL_OPTIONS = '-Dfile.encoding=UTF-8'
    if ($Target -eq 'wms') {
        $sourceRoot = 'E:\wms_yini'
        $config = Join-Path $sourceRoot 'mom-application\src\main\resources\application.yml'
        if ([IO.File]::ReadAllText($config) -notmatch '(?m)^\s+active:\s*cs\s*(?:#.*)?$') {
            throw 'WMS must use the cs test profile. Check application.yml before building.'
        }
        $maven = (Get-Command mvn.cmd -ErrorAction Stop).Source
        Write-Output 'Building WMS test package (Spring profile: cs), tests skipped.'
        Push-Location -LiteralPath $sourceRoot
        try {
            & $maven -B -o '-Dmaven.repo.local=E:\maven\apache-maven-3.9.10\mvn_resp' -pl mom-application -am clean package '-Dmaven.test.skip=true' '-DskipTests=true' '-Dstyle.color=never'
            if ($LASTEXITCODE -ne 0) { throw "Maven build failed: $LASTEXITCODE" }
        } finally { Pop-Location }
        $artifact = Join-Path $sourceRoot 'mom-application\target\ROOT.jar'
        $name = 'ROOT.jar'
        Add-Type -AssemblyName System.IO.Compression.FileSystem
        $archive = [IO.Compression.ZipFile]::OpenRead($artifact)
        try {
            $entry = $archive.GetEntry('BOOT-INF/classes/application.yml')
            if (-not $entry -or -not $archive.GetEntry('org/springframework/boot/loader/JarLauncher.class')) { throw 'ROOT.jar is not an executable Spring Boot package.' }
            $reader = New-Object IO.StreamReader($entry.Open())
            try { $packagedConfig = $reader.ReadToEnd() } finally { $reader.Dispose() }
            if ($packagedConfig -notmatch '(?m)^\s+active:\s*cs\s*(?:#.*)?$') { throw 'Packaged WMS profile is not cs; output was not replaced.' }
        } finally { $archive.Dispose() }
    } else {
        $sourceRoot = 'E:\wmsApp\ForMES_APP'
        Write-Output 'Building WMS APP debug APK (:app:assembleDebug).'
        Push-Location -LiteralPath $sourceRoot
        try {
            & '.\gradlew.bat' --no-daemon --console=plain --info --init-script (Join-Path $PSScriptRoot 'wms-app-repositories.gradle') '-Dorg.gradle.internal.http.connectionTimeout=10000' '-Dorg.gradle.internal.http.socketTimeout=15000' :app:assembleDebug
            if ($LASTEXITCODE -ne 0) { throw "Gradle debug build failed: $LASTEXITCODE" }
        } finally { Pop-Location }
        $artifact = Join-Path $sourceRoot 'app\build\outputs\apk\debug\app-debug.apk'
        $metadata = Get-Content -LiteralPath (Join-Path $sourceRoot 'app\build\outputs\apk\debug\output.json') -Raw | ConvertFrom-Json
        if ($metadata.variantName -ne 'debug') { throw 'APK variant is not debug; output was not replaced.' }
        $name = 'wms-app-debug.apk'
    }
    if (-not (Test-Path -LiteralPath $artifact -PathType Leaf) -or (Get-Item -LiteralPath $artifact).Length -eq 0) { throw "Build artifact missing or empty: $artifact" }
    $destination = Join-Path $outputDirectory $name
    $temporary = Join-Path $outputDirectory ($name + '.' + [Guid]::NewGuid().ToString('N') + '.tmp')
    Copy-Item -LiteralPath $artifact -Destination $temporary
    if ((Get-FileHash -LiteralPath $artifact -Algorithm SHA256).Hash -ne (Get-FileHash -LiteralPath $temporary -Algorithm SHA256).Hash) { throw 'Package copy verification failed.' }
    if (Test-Path -LiteralPath $destination) { [IO.File]::Replace($temporary, $destination, [NullString]::Value) }
    else { [IO.File]::Move($temporary, $destination) }
    Write-Output "Package saved: $destination"
} catch {
    Write-Output ("ERROR: " + $_.Exception.Message)
    exit 1
} finally {
    if ($temporary -and (Test-Path -LiteralPath $temporary)) { Remove-Item -LiteralPath $temporary -Force }
    if ($lock) { $lock.Dispose() }
}
