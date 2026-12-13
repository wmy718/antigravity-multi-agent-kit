<#
.SYNOPSIS
    Antigravity -> Codex CLI 包装脚本（Windows PowerShell 5.1 兼容）
.DESCRIPTION
    自动定位本机最新版 codex.exe，使用 UTF-8 传递任务书，执行非交互 codex exec，
    并在检测到 Codex 额度耗尽或限流时返回退出码 42 与 CODEX_STATUS=QUOTA_EXCEEDED 标记。
#>
param(
    [Parameter(Mandatory = $false)]
    [ValidateSet("exec", "resume", "review")]
    [string]$Mode = "exec",

    [Parameter(Mandatory = $false)]
    [string]$WorkDir = (Get-Location).Path,

    [Parameter(Mandatory = $false)]
    [ValidateSet("workspace-write", "read-only")]
    [string]$Sandbox = "workspace-write",

    [Parameter(Mandatory = $false)]
    [string]$Model = "",

    [Parameter(Mandatory = $false)]
    [string]$ReasoningEffort = "",

    [Parameter(Mandatory = $false)]
    [string]$Prompt = "",

    [Parameter(Mandatory = $false)]
    [string]$PromptFile = "",

    [Parameter(Mandatory = $false)]
    [string]$OutputFile = "",

    [Parameter(Mandatory = $false)]
    [switch]$SkipGitRepoCheck = $true,

    [Parameter(Mandatory = $false)]
    [switch]$AllowNetwork = $false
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

# 读取客户端插件持久化的外部引擎配置（未显式传参时生效）
if (Test-Path $configFile) {
    try {
        $execCfg = Get-Content -Path $configFile -Raw -Encoding UTF8 | ConvertFrom-Json
        if (-not $Model -and $execCfg.codex -and $execCfg.codex.model) {
            $Model = [string]$execCfg.codex.model
        }
        if (-not $ReasoningEffort -and $execCfg.codex -and $execCfg.codex.reasoningEffort) {
            $ReasoningEffort = [string]$execCfg.codex.reasoningEffort
        }
    } catch {}
}
if (-not $Model) {
    $Model = "gpt-6.3-astra"
}
if (-not $ReasoningEffort) {
    $ReasoningEffort = "low"
}

function Find-CodexExe {
    # 1. 优先使用 Codex 官方桌面客户端自带的最新 CLI（支持最新模型如 gpt-6.3-astra）
    try {
        $appPkg = Get-AppxPackage -Name "OpenAI.Codex" -ErrorAction SilentlyContinue | Select-Object -First 1
        if ($appPkg -and $appPkg.InstallLocation) {
            $appCodex = Join-Path $appPkg.InstallLocation "app\resources\codex.exe"
            if (Test-Path $appCodex) {
                return $appCodex
            }
        }
    } catch {}

    # 2. 其次检查系统 PATH 中的 codex
    $cmd = Get-Command codex -ErrorAction SilentlyContinue
    if ($cmd -and (Test-Path $cmd.Source)) {
        return $cmd.Source
    }

    # 3. 兜底查找 VS Code / Cursor 扩展目录
    $extRoot = Join-Path $env:USERPROFILE ".vscode\extensions"
    if (Test-Path $extRoot) {
        $candidates = Get-ChildItem -Path $extRoot -Directory -Filter "openai.chatgpt-*" -ErrorAction SilentlyContinue |
            Sort-Object LastWriteTime -Descending
        foreach ($dir in $candidates) {
            $exe = Join-Path $dir.FullName "bin\windows-x86_64\codex.exe"
            if (Test-Path $exe) {
                return $exe
            }
        }
    }

    $cursorExtRoot = Join-Path $env:USERPROFILE ".cursor\extensions"
    if (Test-Path $cursorExtRoot) {
        $candidates = Get-ChildItem -Path $cursorExtRoot -Directory -Filter "openai.chatgpt-*" -ErrorAction SilentlyContinue |
            Sort-Object LastWriteTime -Descending
        foreach ($dir in $candidates) {
            $exe = Join-Path $dir.FullName "bin\windows-x86_64\codex.exe"
            if (Test-Path $exe) {
                return $exe
            }
        }
    }

    return $null
}

$codexExe = Find-CodexExe
if (-not $codexExe) {
    Write-Output "CODEX_STATUS=NOT_FOUND"
    Write-Error "未在本机 PATH 或 VS Code/Cursor 扩展目录中找到 codex.exe。"
    exit 127
}

if (-not (Test-Path $WorkDir)) {
    Write-Output "CODEX_STATUS=INVALID_WORKDIR"
    Write-Error "工作目录不存在: $WorkDir"
    exit 2
}

$promptText = $Prompt
if ($PromptFile) {
    if (-not (Test-Path $PromptFile)) {
        Write-Output "CODEX_STATUS=INVALID_PROMPT_FILE"
        Write-Error "任务书文件不存在: $PromptFile"
        exit 2
    }
    $promptText = Get-Content -Path $PromptFile -Raw -Encoding UTF8
}

if ($Mode -ne "review" -and [string]::IsNullOrWhiteSpace($promptText)) {
    Write-Output "CODEX_STATUS=EMPTY_PROMPT"
    Write-Error "请通过 -Prompt 或 -PromptFile 提供任务说明。"
    exit 2
}

# 组装参数
$argsList = New-Object System.Collections.Generic.List[string]
$argsList.Add("exec")

if ($Mode -eq "resume") {
    $argsList.Add("resume")
    $argsList.Add("--last")
} elseif ($Mode -eq "review") {
    $argsList.Add("review")
}

if ($Mode -eq "exec") {
    $argsList.Add("-C")
    $argsList.Add($WorkDir)
    if ($Sandbox -eq "workspace-write") {
        $argsList.Add("--approve-for-me")
    } else {
        $argsList.Add("-s")
        $argsList.Add($Sandbox)
    }
    if ($SkipGitRepoCheck) {
        $argsList.Add("--skip-git-repo-check")
    }
    $argsList.Add("--color")
    $argsList.Add("never")
    if ($OutputFile) {
        $outDir = Split-Path -Path $OutputFile -Parent
        if ($outDir -and -not (Test-Path $outDir)) {
            New-Item -ItemType Directory -Force -Path $outDir | Out-Null
        }
        $argsList.Add("-o")
        $argsList.Add($OutputFile)
    }
}

if ($Model) {
    $argsList.Add("-m")
    $argsList.Add($Model)
}
if ($ReasoningEffort) {
    $argsList.Add("-c")
    $argsList.Add("model_reasoning_effort=`"$ReasoningEffort`"")
}
if ($AllowNetwork) {
    $argsList.Add("-c")
    $argsList.Add("sandbox_workspace_write.network_access=true")
}

if ($Mode -ne "review") {
    $argsList.Add("-")
}

Write-Output "CODEX_EXE=$codexExe"
Write-Output "CODEX_WORKDIR=$WorkDir"
Write-Output "CODEX_MODE=$Mode"
Write-Output "CODEX_SANDBOX=$Sandbox"

# 使用 .NET Process 通过 UTF-8 stdin 传递 Prompt，避免 PowerShell 5.1 编码/引号转义坑
$psi = New-Object System.Diagnostics.ProcessStartInfo
$psi.FileName = $codexExe
$psi.WorkingDirectory = $WorkDir
$psi.UseShellExecute = $false
$psi.RedirectStandardInput = $true
$psi.RedirectStandardOutput = $true
$psi.RedirectStandardError = $true
$psi.StandardOutputEncoding = [System.Text.UTF8Encoding]::new($false)
$psi.StandardErrorEncoding = [System.Text.UTF8Encoding]::new($false)

# 安全拼接命令行参数
$escapedArgs = foreach ($a in $argsList) {
    if ($a -match '[\s"]') {
        '"' + ($a -replace '(\\*)"', '$1$1\"' -replace '(\\+)$', '$1$1') + '"'
    } else {
        $a
    }
}
$psi.Arguments = ($escapedArgs -join " ")

$proc = New-Object System.Diagnostics.Process
$proc.StartInfo = $psi
[void]$proc.Start()

if ($Mode -ne "review") {
    $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
    $sw = New-Object System.IO.StreamWriter($proc.StandardInput.BaseStream, $utf8NoBom)
    $sw.Write($promptText)
    $sw.Flush()
    $sw.Close()
} else {
    $proc.StandardInput.Close()
}

$stdoutTask = $proc.StandardOutput.ReadToEndAsync()
$stderrTask = $proc.StandardError.ReadToEndAsync()
$proc.WaitForExit()

$stdout = $stdoutTask.Result
$stderr = $stderrTask.Result
$exitCode = $proc.ExitCode
$combined = "$stdout`n$stderr"

# 额度 / 限流检测（仅检查真实错误行，避免任务书正文回显误触发）
$errorLines = ($combined -split "`r?`n") | Where-Object { $_ -match '(?i)(^ERROR:|status\s*429|usage\s+limit|rate\s*limit\s+exceeded|quota\s+exceeded|insufficient_quota|too\s+many\s+requests|hit\s+your\s+.*limit|out\s+of\s+credits|billing\s+hard\s+limit|you.ve\s+reached\s+your\s+.*limit)' }
$errorBlob = ($errorLines -join "`n")
$quotaPattern = '(?i)(usage\s+limit|rate\s*limit\s+exceeded|quota\s+exceeded|insufficient_quota|too\s+many\s+requests|\b429\b|hit\s+your\s+.*limit|out\s+of\s+credits|billing\s+hard\s+limit|you.ve\s+reached\s+your\s+.*limit)'
$isQuotaExceeded = ($exitCode -ne 0) -and ($errorBlob -match $quotaPattern)

if ($stdout) {
    Write-Output "=== CODEX_STDOUT ==="
    Write-Output $stdout.TrimEnd()
}
if ($stderr) {
    Write-Output "=== CODEX_STDERR ==="
    Write-Output $stderr.TrimEnd()
}

if ($isQuotaExceeded) {
    Write-Output "CODEX_STATUS=QUOTA_EXCEEDED"
    exit 42
}

if ($exitCode -eq 0) {
    New-Item -ItemType Directory -Force -Path $stateDir | Out-Null
    [System.IO.File]::WriteAllText($stateFile, "codex", [System.Text.UTF8Encoding]::new($false))
    Write-Output "CODEX_STATUS=OK"
    exit 0
}

Write-Output "CODEX_STATUS=ERROR"
Write-Output "CODEX_EXIT_CODE=$exitCode"
exit $exitCode
