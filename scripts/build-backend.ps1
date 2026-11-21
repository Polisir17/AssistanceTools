param([switch]$SkipDriver)
$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
$classes = Join-Path $projectRoot 'backend\target\classes'
$lib = Join-Path $projectRoot 'backend\target\lib'
New-Item -ItemType Directory -Force -Path $classes, $lib | Out-Null
$sources = @(Get-ChildItem -LiteralPath (Join-Path $projectRoot 'backend\src\main\java\local\ops') -Filter '*.java' | ForEach-Object FullName)
& javac -encoding UTF-8 -source 1.8 -target 1.8 -d $classes @sources
if ($LASTEXITCODE -ne 0) { throw 'Java compilation failed.' }
if (-not $SkipDriver) {
    $driver = Join-Path $lib 'mysql-connector-j-8.0.33.jar'
    if (-not (Test-Path -LiteralPath $driver)) {
        $cached = Join-Path $env:USERPROFILE '.m2\repository\com\mysql\mysql-connector-j\8.0.33\mysql-connector-j-8.0.33.jar'
        if (Test-Path -LiteralPath $cached) { Copy-Item -LiteralPath $cached -Destination $driver }
        else {
            [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
            Invoke-WebRequest -UseBasicParsing -Uri 'https://repo.maven.apache.org/maven2/com/mysql/mysql-connector-j/8.0.33/mysql-connector-j-8.0.33.jar' -OutFile $driver
        }
    }
}
Write-Host 'Java 1.8 backend compiled.'
