<#
.SYNOPSIS
    Antigravity -> DeepSeek (via local Claude Code CLI) 包装脚本（Windows PowerShell 5.1 兼容）
.DESCRIPTION
    调用本机已配置 DeepSeek 后端的 Claude CLI (`claude -p`)，使用 UTF-8 传递任务书，
    记录上次实际执行的引擎以便检测自动恢复切回，并在检测到余额不足或限流时返回退出码 42 与 DEEPSEEK_STATUS=QUOTA_EXCEEDED。
#>
param(
    [Parameter(Mandatory = $false)]
    [ValidateSet("exec", "resume")]
    [string]$Mode = "exec",

    [Parameter(Mandatory = $false)]
    [string]$WorkDir = (Get-Location).Path,

    [Parameter(Mandatory = $false)]
    [ValidateSet("workspace-write", "read-only")]
    [string]$Sandbox = "workspace-write",

    [Parameter(Mandatory = $false)]
    [string]$Model = "",

    [Parameter(Mandatory = $false)]
    [string]$Prompt = "",

    [Parameter(Mandatory = $false)]
    [string]$PromptFile = "",

    [Parameter(Mandatory = $false)]
    [string]$OutputFile = ""
)

$ErrorActionPreference = "Continue"
[Console]::InputEncoding = [System.Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$OutputEncoding = [System.Text.UTF8Encoding]::new($false)

$stateDir = Join-Path $env:LOCALAPPDATA "AntigravityExecutor"
$stateFile = Join-Path $stateDir "last-engine.txt"
$configFile = Join-Path $stateDir "config.json"
$prevEngine = "none"
if (Test-Path $stateFile) {
    $prevEngine = (Get-Content -Path $stateFile -Raw -Encoding UTF8).Trim()
}
Write-Output "PREV_ENGINE=$prevEngine"

# 读取客户端插件持久化的 DeepSeek 模型配置（未显式传参时生效）
if (Test-Path $configFile) {
    try {
        $execCfg = Get-Content -Path $configFile -Raw -Encoding UTF8 | ConvertFrom-Json
        if (-not $Model -and $execCfg.deepseek -and $execCfg.deepseek.model) {
            $Model = [string]$execCfg.deepseek.model
        }
    } catch {}
}

function Find-ClaudeCmd {
    $cmd = Get-Command claude.cmd -ErrorAction SilentlyContinue
    if ($cmd -and (Test-Path $cmd.Source)) { return $cmd.Source }
    $npmCmd = Join-Path $env:APPDATA "npm\claude.cmd"
    if (Test-Path $npmCmd) { return $npmCmd }
    $exe = Get-Command claude -ErrorAction SilentlyContinue
    if ($exe -and (Test-Path $exe.Source)) { return $exe.Source }
    return $null
}

$claudeBin = Find-ClaudeCmd
if (-not $claudeBin) {
    Write-Output "DEEPSEEK_STATUS=NOT_FOUND"
    Write-Error "未在本机 PATH 或 %APPDATA%\npm 中找到 claude CLI。"
    exit 127
}

if (-not (Test-Path $WorkDir)) {
    Write-Output "DEEPSEEK_STATUS=INVALID_WORKDIR"
    Write-Error "工作目录不存在: $WorkDir"
    exit 2
}

$promptText = $Prompt
if ($PromptFile) {
    if (-not (Test-Path $PromptFile)) {
        Write-Output "DEEPSEEK_STATUS=INVALID_PROMPT_FILE"
        Write-Error "任务书文件不存在: $PromptFile"
        exit 2
    }
    $promptText = Get-Content -Path $PromptFile -Raw -Encoding UTF8
}

if ([string]::IsNullOrWhiteSpace($promptText)) {
    Write-Output "DEEPSEEK_STATUS=EMPTY_PROMPT"
    Write-Error "请通过 -Prompt 或 -PromptFile 提供任务说明。"
    exit 2
}

$argsList = New-Object System.Collections.Generic.List[string]
$argsList.Add("-p")
$argsList.Add("--output-format")
$argsList.Add("text")

if ($Mode -eq "resume") {
    $argsList.Add("-c")
}

if ($Sandbox -eq "read-only") {
    $argsList.Add("--restricted")
} else {
    $argsList.Add("--permission-mode")
    $argsList.Add("acceptEdits")
    $argsList.Add("--allowedTools")
    $argsList.Add("Bash,Edit,Write,Read,Glob,Grep")
}

if ($Model) {
    $argsList.Add("--model")
    $argsList.Add($Model)
}

Write-Output "DEEPSEEK_CLI=$claudeBin"
Write-Output "DEEPSEEK_WORKDIR=$WorkDir"
Write-Output "DEEPSEEK_MODE=$Mode"
Write-Output "DEEPSEEK_SANDBOX=$Sandbox"

$psi = New-Object System.Diagnostics.ProcessStartInfo
if ($claudeBin -match '\.(cmd|bat)$') {
    $psi.FileName = $env:ComSpec
    $escapedArgs = foreach ($a in $argsList) {
        if ($a -match '[\s"]') { '"' + ($a -replace '"', '\"') + '"' } else { $a }
    }
    $psi.Arguments = "/d /s /c `"`"$claudeBin`" " + ($escapedArgs -join " ") + "`""
} else {
    $psi.FileName = $claudeBin
    $escapedArgs = foreach ($a in $argsList) {
        if ($a -match '[\s"]') { '"' + ($a -replace '"', '\"') + '"' } else { $a }
    }
    $psi.Arguments = ($escapedArgs -join " ")
}

$psi.WorkingDirectory = $WorkDir
$psi.UseShellExecute = $false
$psi.RedirectStandardInput = $true
$psi.RedirectStandardOutput = $true
$psi.RedirectStandardError = $true
$psi.StandardOutputEncoding = [System.Text.UTF8Encoding]::new($false)
$psi.StandardErrorEncoding = [System.Text.UTF8Encoding]::new($false)

$proc = New-Object System.Diagnostics.Process
$proc.StartInfo = $psi
[void]$proc.Start()

$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
$sw = New-Object System.IO.StreamWriter($proc.StandardInput.BaseStream, $utf8NoBom)
$sw.Write($promptText)
$sw.Flush()
$sw.Close()

$stdoutTask = $proc.StandardOutput.ReadToEndAsync()
$stderrTask = $proc.StandardError.ReadToEndAsync()
$proc.WaitForExit()

$stdout = $stdoutTask.Result
$stderr = $stderrTask.Result
$exitCode = $proc.ExitCode
$combined = "$stdout`n$stderr"

# 余额不足 / 限流检测（覆盖 DeepSeek API 与 Anthropic 兼容网关常见错误）
$quotaPattern = '(?i)(insufficient\s+balance|balance\s+is\s+not\s+enough|usage\s+limit|rate\s*limit|quota\s+exceeded|insufficient_quota|too\s+many\s+requests|\b402\b|\b429\b|out\s+of\s+credits|credit\s+balance|billing|limit\s+reached|余额不足)'
$isQuotaExceeded = ($exitCode -ne 0) -and ($combined -match $quotaPattern)

if ($stdout) {
    Write-Output "=== DEEPSEEK_STDOUT ==="
    Write-Output $stdout.TrimEnd()
}
if ($stderr) {
    Write-Output "=== DEEPSEEK_STDERR ==="
    Write-Output $stderr.TrimEnd()
}

if ($isQuotaExceeded) {
    Write-Output "DEEPSEEK_STATUS=QUOTA_EXCEEDED"
    exit 42
}

if ($exitCode -eq 0) {
    if ($OutputFile) {
        $outDir = Split-Path -Path $OutputFile -Parent
        if ($outDir -and -not (Test-Path $outDir)) {
            New-Item -ItemType Directory -Force -Path $outDir | Out-Null
        }
        [System.IO.File]::WriteAllText($OutputFile, $stdout.TrimEnd(), $utf8NoBom)
    }
    New-Item -ItemType Directory -Force -Path $stateDir | Out-Null
    [System.IO.File]::WriteAllText($stateFile, "deepseek", $utf8NoBom)
    Write-Output "DEEPSEEK_STATUS=OK"
    exit 0
}

Write-Output "DEEPSEEK_STATUS=ERROR"
Write-Output "DEEPSEEK_EXIT_CODE=$exitCode"
exit $exitCode
