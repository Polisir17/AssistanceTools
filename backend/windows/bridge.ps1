param(
    [Parameter(Mandatory = $true)][ValidateSet('import','export')][string]$Action,
    [Parameter(Mandatory = $true)][string]$Workspace,
    [Parameter(Mandatory = $true)][string]$ResultFile,
    [string]$InputPath
)
$ErrorActionPreference = 'Stop'
$result = [ordered]@{ ok = 'false'; cancelled = 'false' }
. (Join-Path $PSScriptRoot 'bridge-data.ps1')
function Update-Progress([string]$stage, [string]$message) {
    Write-BridgeData (Join-Path $Workspace 'progress.properties') ([ordered]@{ stage = $stage; message = $message })
}
try {
    if ($Action -eq 'import') {
        Add-Type -AssemblyName System.Windows.Forms
        Update-Progress 'selecting' '请选择输入文件，导出时才启动自建 notepad.exe 读取进程。'
        $dialog = New-Object Windows.Forms.OpenFileDialog
        $dialog.Title = '运维小工具 - 导入文件'
        $dialog.Filter = '所有文件 (*.*)|*.*'
        try { $selected = $dialog.ShowDialog(); $source = $dialog.FileName } finally { $dialog.Dispose() }
        if ($selected -ne [Windows.Forms.DialogResult]::OK) { $result.cancelled = 'true'; $result.message = '已取消导入。' }
        else {
            $info = New-Object IO.FileInfo($source)
            if ($info.Length -gt 500MB) { throw '输入文件超过 500 MB，请选择不超过 500 MB 的文件。' }
            $result.sourcePath = $info.FullName
            $result.name = $info.Name
            $result.size = [string]$info.Length
            $result.outputName = [IO.Path]::GetFileNameWithoutExtension($source) + 'copy' + [IO.Path]::GetExtension($source)
            $result.ok = 'true'
            $result.message = '文件已导入。点击导出后由自建 notepad.exe 进程按字节读取内容。'
        }
    } else {
        . (Join-Path $PSScriptRoot 'reader-process.ps1')
        Update-Progress 'reading' '正在启动项目自带的 notepad.exe 读取进程…'
        $extension = [IO.Path]::GetExtension($InputPath)
        $generatedName = 'output' + $extension
        $reader = Read-WithNotepadProcess $InputPath (Join-Path $Workspace $generatedName) -OnProgress {
            param($bytes)
            Update-Progress 'reading' ('读取进程已传输 {0:N1} MB…' -f ($bytes / 1MB))
        }
        $result.generatedName = $generatedName
        $result.format = '自建进程按字节读取 / 保留文件后缀'
        $result.outputSize = [string]$reader.size
        $result.notepadProcessId = [string]$reader.processId
        $result.readerExecutable = $reader.executable
        $result.ok = 'true'
        $result.message = '自建 notepad.exe 进程读取完成，由 Java 按字节写入输出文件。'
    }
} catch { $result.message = $_.Exception.GetBaseException().Message }
Write-BridgeData $ResultFile $result
