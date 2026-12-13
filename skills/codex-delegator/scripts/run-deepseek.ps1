<#
.SYNOPSIS
    Antigravity -> DeepSeek 兼容入口（透传调用同目录的 run-claude-cli.ps1）
.DESCRIPTION
    保留旧版脚本名以兼容既有调用方。直接透传全部参数给通用包装脚本
    run-claude-cli.ps1，并原样透传其退出码。
#>

& (Join-Path $PSScriptRoot "run-claude-cli.ps1") @args
exit $LASTEXITCODE
