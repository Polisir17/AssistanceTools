function Write-BridgeData([string]$path, $data) {
    $lines = foreach ($entry in $data.GetEnumerator()) { $entry.Key + '=' + [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes([string]$entry.Value)) }
    $stage = $path + '.tmp'
    [IO.File]::WriteAllLines($stage, [string[]]$lines, (New-Object Text.UTF8Encoding($false)))
    # PowerShell converts an untyped $null string argument to "". Use a typed null.
    if ([IO.File]::Exists($path)) { [IO.File]::Replace($stage, $path, [NullString]::Value) } else { [IO.File]::Move($stage, $path) }
}
