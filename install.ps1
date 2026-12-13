[CmdletBinding()]
param([switch]$Force)
$ErrorActionPreference = 'Stop'
$root = Join-Path $env:USERPROFILE '.gemini\config'
$skill = 'skills\codex-delegator'
$source = Join-Path $PSScriptRoot $skill
$files = @(Get-ChildItem -LiteralPath $source -Recurse -File | ForEach-Object {
    $_.FullName.Substring($PSScriptRoot.Length + 1)
})
$files += 'rules\codex-workflow.md'
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss-fffffff'
foreach ($file in $files) {
    $src = Join-Path $PSScriptRoot $file
    $dst = Join-Path $root $file
    [void][IO.Directory]::CreateDirectory((Split-Path -Parent $dst))
    if ((Test-Path -LiteralPath $dst) -and !$Force) {
        $backup = "$dst.$stamp.bak"
        [IO.File]::Copy($dst, $backup, $false)
        Write-Host "原文件已备份到 $backup"
    }
    [IO.File]::Copy($src, $dst, $true)
}
Write-Host "安装完成。技能和规则已写入 $root，请在 Antigravity 中新开对话。"
