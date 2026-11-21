param([switch]$SkipBuild)
$ErrorActionPreference = 'Stop'
$projectRoot = $PSScriptRoot
Set-Location -LiteralPath $projectRoot
if (-not (Test-Path -LiteralPath 'backend\config.properties')) { Copy-Item -LiteralPath 'backend\config.properties.example' -Destination 'backend\config.properties' }
if (-not $SkipBuild) {
    & (Join-Path $projectRoot 'scripts\build-backend.ps1')
    Push-Location -LiteralPath (Join-Path $projectRoot 'frontend')
    try {
        if (-not (Test-Path -LiteralPath 'node_modules')) { & npm.cmd ci --cache (Join-Path $projectRoot '.cache\npm'); if ($LASTEXITCODE -ne 0) { throw 'Frontend dependency installation failed.' } }
        & npm.cmd run build
        if ($LASTEXITCODE -ne 0) { throw 'Frontend build failed.' }
    } finally { Pop-Location }
}
Write-Host '运维小工具: http://127.0.0.1:8333' -ForegroundColor Cyan
Write-Host 'Press Ctrl+C to stop.'
$classPath = (Join-Path $projectRoot 'backend\target\classes') + ';' + (Join-Path $projectRoot 'backend\target\lib\*')
& java "-Dops.root=$projectRoot" -cp $classPath local.ops.OpsServer
