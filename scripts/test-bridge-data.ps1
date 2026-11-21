$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
. (Join-Path $projectRoot 'backend\windows\bridge-data.ps1')
$taskDataDirectory = Join-Path $projectRoot ('.runtime\bridge-data-' + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $taskDataDirectory -Force | Out-Null
$taskDataPath = Join-Path $taskDataDirectory '进度 文件.properties'
try {
    Write-BridgeData $taskDataPath ([ordered]@{ stage = 'selecting'; message = '选择文件' })
    if (-not (Test-Path -LiteralPath $taskDataPath)) { throw 'Initial bridge data write failed.' }
    Write-BridgeData $taskDataPath ([ordered]@{ stage = 'reading'; message = '正在复制' })
    $stageLine = Get-Content -LiteralPath $taskDataPath -Encoding UTF8 | Where-Object { $_.StartsWith('stage=') }
    $stage = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($stageLine.Substring(6)))
    if ($stage -ne 'reading') { throw 'Repeated bridge data update failed.' }
    Write-BridgeData $taskDataPath ([ordered]@{ stage = 'prepared'; message = '已生成' })
    if (Test-Path -LiteralPath ($taskDataPath + '.tmp')) { throw 'Staging file was not committed.' }
    Write-Host 'PowerShell progress-path regression checks passed (3 cases).'
} finally {
    Get-ChildItem -LiteralPath $taskDataDirectory -File | ForEach-Object { Remove-Item -LiteralPath $_.FullName }
    Remove-Item -LiteralPath $taskDataDirectory
}
