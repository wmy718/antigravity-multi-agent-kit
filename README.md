# Antigravity Multi-Agent Kit

**简体中文** · [English](README.en.md)

> **Gemini 当大脑（思考、架构、PPT/文档设计与验收） + Codex / 本地 Claude CLI（支持 Claude 本体、DeepSeek 等任意后端）当执行引擎 + Antigravity 输入框底栏同行外部引擎控制面板。**

本仓库提供一套面向 **Google Antigravity 桌面客户端（Windows）** 的通用多智能体协作套件，核心特性如下：

1. **多模型三级自动调度 Skill（`codex-delegator`）与全局规则（`codex-workflow.md`）**：
   - **Tool Gate 门禁**：每轮动手前先检查是否需要委派。改动再小也不能因此跳过委派。
   - **分工明确**：Gemini 负责方案与交付物设计、制定测试策略和验收标准，只读最终摘要验收。Codex 或本地 Claude CLI 负责实现、生成 PPT/文档/图表、执行测试与验证、修错、清理临时文件及 Git 操作。
   - **通用三级调度（自动降级 + 自动恢复 + 缺省跳过）**：
     - **第 1 优先级**：**Codex CLI**（首选）
     - **第 2 优先级**：**本地 Claude CLI**（`scripts/run-claude-cli.ps1`，**通用支持 Claude 官方本体、DeepSeek API、以及其他 Anthropic 兼容模型**；如果本机**未安装 Claude CLI**，自动静默跳过，直接仅用 **Codex → Gemini** 模式运行！）
     - **第 3 优先级（兜底）**：**Gemini** 仅在两个外部引擎均不可用或额度耗尽时接管执行
     - 后续新任务自动重新检测高优先级引擎，额度恢复后自动切回。
   - **全程透明播报**：每次委派、额度不足降级切走、以及额度恢复切回高优先级引擎时，都会在聊天框清晰提示。
   - **极简交接与自动清理**：跨模型切换仅通过 `<1KB` 结构化交接摘要传递，任务验收后自动清理临时交接单与一次性测试脚本，既省主控 Token 又不留硬盘垃圾。

2. **Antigravity 客户端同行外部引擎面板（`client-extension/`）**：
   - 在 Antigravity 输入框底栏（主模型选择器右侧）同行挂载原生风格轻量胶囊：`Codex 6.3-Astra·轻 (5h 63% · 周 94%) · DS ¥8.80`。
   - **Codex 区**：动态读取 `~/.codex/models_cache.json` 与官方推荐模型集同步，支持按模型动态切换思考强度（轻度 / 中度 / 高度 / 极高 / 最大），并扫描 `~/.codex/sessions/**/*.jsonl` 展示 **5 小时 / 每周剩余额度与重置倒计时**。
   - **DeepSeek / Claude CLI 区**：实时拉取官方模型列表与余额（主进程隔离凭据，绝不向渲染层泄露 Token），切换模型后同步更新 `%LOCALAPPDATA%\AntigravityExecutor\config.json` 与 `~/.claude/settings.json`，让 Antigravity 委派脚本与本机终端即时联动生效。

---

## 整体架构

```mermaid
flowchart LR
    U[用户输入需求] --> G[Gemini · 总设计师<br/>思考 / 架构 / 文案与PPT设计 / 验收]
    G -->|极简任务书 & 交接单| S{三级执行调度}
    S -->|第 1 优先级| C[Codex CLI<br/>本地官方桌面版 / PATH]
    C -->|额度耗尽 / 未安装| D[本地 Claude CLI<br/>支持 Claude 本体 / DeepSeek / 兼容后端]
    D -->|余额不足 / 未安装| F[Gemini 兜底直接执行]
    C -->|写盘 & 更新状态| R[Gemini 审查验收 & 清理临时文件]
    D -->|写盘 & 更新状态| R
    F --> R

    UI[Antigravity 底栏同行胶囊<br/>external-engines-bar.js] <-->|IPC| M[主进程采集模块<br/>meter-external-engines.js]
    M <--> CFG[AntigravityExecutor/config.json<br/>+ ~/.codex/config.toml<br/>+ ~/.claude/settings.json]
    CFG -.->|自动读取模型与强度| C
    CFG -.->|自动读取模型| D
```

---

## 目录结构

```text
antigravity-multi-agent-kit/
├── README.md                                 # 中文说明文档（当前文件）
├── README.en.md                              # English Documentation
├── LICENSE                                   # MIT 开源许可证
├── THIRD_PARTY_NOTICES.md                    # 上游项目致谢与许可声明
├── install.ps1                               # 一键安装 Skill 与全局规则到 ~/.gemini/config/
├── rules/
│   └── codex-workflow.md                     # Antigravity 全局协作规则模板 (trigger: always_on)
├── skills/
│   └── codex-delegator/
│       ├── SKILL.md                          # 多模型协作与三级调度技能规范
│       └── scripts/
│           ├── run-codex.ps1                 # Codex CLI 包装脚本（自动寻址、UTF-8、限流检测、配置联动）
│           ├── run-claude-cli.ps1            # 通用 Claude CLI 包装脚本（支持 Claude 本体 / DeepSeek / 其他后端）
│           └── run-deepseek.ps1              # 兼容入口（透传调用 run-claude-cli.ps1）
└── client-extension/                         # Antigravity 客户端底栏外部引擎扩展源码
    ├── meter-external-engines.js             # 主进程：模型列表、5h/周额度、余额与配置双向同步
    ├── meter-external-engines.test.js        # 12 项完整单元测试（含 320px 窄屏同行排版校验）
    ├── src/
    │   └── renderer/
    │       ├── external-engines-bar.js       # 渲染层：输入框底栏同行胶囊与弹出控制面板
    │       └── external-engines-bar.css      # 配套样式片段（高度 26px，亮暗主题自适应）
    └── docs/
        └── INTEGRATION.md                    # 接入 antigravity-context-viewer 与防更新守护指南
```

---

## 环境要求

- **操作系统**：Windows 10 / 11（PowerShell 5.1+）
- **Node.js**：`v22.4+`（用于客户端扩展构建与单元测试，零外部 npm 依赖）
- **Antigravity**：桌面客户端（支持配合 [antigravity-context-viewer](https://github.com/elviscjn-cjn/antigravity-context-viewer) 使用）
- **Codex CLI（推荐首选）**：已登录的 OpenAI Codex 官方桌面客户端（`OpenAI.Codex`）或系统 `PATH` 中的 `codex` CLI
- **Claude CLI（可选备选）**：已安装本机 `claude` CLI——**支持 Anthropic 官方 Claude 本体，也支持通过 `ANTHROPIC_BASE_URL` 接入 DeepSeek 或其他兼容模型**。如果你没有安装 Claude CLI，系统会自动跳过该层，仅使用 **Codex → Gemini** 协作。

---

## 快速开始

### 1. 一键安装多模型协作 Skill 与全局规则

克隆仓库后，在仓库根目录运行：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\install.ps1
```

脚本会自动完成：
- 将 `skills/codex-delegator/` 复制到 `%USERPROFILE%\.gemini\config\skills\codex-delegator\`
- 将 `rules/codex-workflow.md` 复制到 `%USERPROFILE%\.gemini\config\rules\codex-workflow.md`

> 安装完成后，在 Antigravity 中新开对话即可自动生效：日常提问/方案规划/文案写作由 Gemini 完成，编码、PPT/文档落地、测试与 Git 上传任务会自动触发三级执行调度。

### 2. 单独测试执行脚本

```powershell
# 测试 Codex 通道（只读模式）
powershell -NoProfile -ExecutionPolicy Bypass -File "$env:USERPROFILE\.gemini\config\skills\codex-delegator\scripts\run-codex.ps1" `
  -WorkDir (Get-Location).Path `
  -Sandbox "read-only" `
  -Prompt "只读连通性测试，直接回复：Codex OK"

# 测试本地 Claude CLI 通道（通用支持 Claude 本体 / DeepSeek / 兼容后端，未安装时返回退出码 127）
powershell -NoProfile -ExecutionPolicy Bypass -File "$env:USERPROFILE\.gemini\config\skills\codex-delegator\scripts\run-claude-cli.ps1" `
  -WorkDir (Get-Location).Path `
  -Sandbox "read-only" `
  -Prompt "只读连通性测试，直接回复：Claude CLI OK"
```

### 3. 安装 Antigravity 客户端同行外部引擎面板（可选）

前端与主进程模块位于 `client-extension/`，面向 [antigravity-context-viewer](https://github.com/elviscjn-cjn/antigravity-context-viewer) 设计：

1. 阅读 [client-extension/docs/INTEGRATION.md](client-extension/docs/INTEGRATION.md) 将扩展文件接入本地 `antigravity-context-viewer` 目录；
2. 运行 `npm run build:renderer` 与 `node --test meter-external-engines.test.js` 验证；
3. 运行 `node cli.js install` 写入 `app.asar`，并建议运行 `node cli.js guard:enable` 开启 Windows 宿主更新常驻自动恢复（防止 Antigravity 官方升级覆盖面板）；
4. 完全退出所有 Antigravity 窗口（含系统托盘）并重新打开即可生效。

---

## 安全与隐私说明

- **零密钥入库**：本仓库不包含任何 API Key、Token 或本地认证文件；主进程查询余额时仅从运行环境读取凭据，绝不传递至前端渲染层或写入日志。
- **沙箱优先**：`run-codex.ps1` 默认运行在 `workspace-write` 安全沙箱内，仅在明确需要 `git push` 等联网操作时按需开启 `-AllowNetwork`（不关闭沙箱）；高风险操作（如 `git push --force`、批量删除、修改系统环境变量）遵循确认红线。

---

## 致谢

- 客户端底栏扩展模块基于 [elviscjn-cjn/antigravity-context-viewer](https://github.com/elviscjn-cjn/antigravity-context-viewer)（MIT License）的插件体系构建，详见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
- 欢迎通过 Issue / PR 交流多智能体协作实践。
