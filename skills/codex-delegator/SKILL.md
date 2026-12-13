---
name: codex-delegator
description: Orchestrate multi-model execution where Gemini acts as the design/thinking/content lead (architecture, PPT/document/report design, figure layout, copywriting, planning, review) and delegates concrete implementation (coding, PPT/document/report generation, scripts, debugging, testing) with automatic 3-tier fallback and recovery: Codex CLI -> DeepSeek (via local Claude CLI) -> Gemini, notifying the user on every execution and model switch.
---

# 多模型分工与三级执行调度（Gemini 总设计 + Codex → DeepSeek → Gemini 落地执行）

本技能用于统筹「**Gemini 负责思考、方案与内容设计 + 外部执行引擎负责具体落地实现**」的工作流，覆盖**代码、PPT、文档、报告、图表脚本**等所有需要实际生成或修改文件的任务，并支持 **Codex → DeepSeek（本机 Claude CLI）→ Gemini** 三级自动降级、自动恢复与全程切换播报。

## 1. 职责分工

- **Gemini（总设计师 / 思考与写作）负责**：
  - 需求拆解、架构与方案设计、技术选型
  - **PPT / 文档 / 报告 / 图表方案设计**：决定页面大纲、信息层级、每页/每章文字内容怎么写、图该怎么画（布局、配色、视觉重点）
  - 编写与维护 `SKILL.md` 及全局规则（`rules/*.md`）
  - 撰写清晰、可执行的任务书（Prompt）交给执行引擎
  - 验收最终产出并用简体中文向用户汇报
- **执行引擎（具体落地实现）负责**：
  - 实际编写与修改代码、多文件重构、Bug 调试、本地构建与测试
  - 按 Gemini 的设计稿实际生成/修改 **PPT（如 `.pptx`）、Word/Markdown 文档、PDF/数据报告、SVG/Matplotlib 图表代码** 等交付物
  - 执行 **Git 初始化、提交、推送上传（`git init/add/commit/push`）、打包发布** 等仓库与工程实操（涉及 `git push --force` 或跨仓库远程推送前仍须遵守安全红线先确认）
  - 除「纯对话回答 / 方案草稿讨论 / 编写 Skill 与规则 / 1~2 行极小局部改动 / 用户明确指定由 Gemini 直接动手」外，所有落地实现均走本三级调度链路

## 2. 三级执行优先级与自动恢复（严格顺序）

每次有新的落地执行任务时，**必须从第 1 优先级开始尝试**（从而在额度恢复时自动切回高优先级引擎）：

1. **第 1 优先级：Codex**（`scripts/run-codex.ps1` → 本机 `codex.exe exec`）
2. **第 2 优先级（可选）：本地 Claude CLI**（`scripts/run-claude-cli.ps1` → 本机 `claude -p`，**通用支持 Claude 官方本体、DeepSeek API 或其他 Anthropic 兼容后端**；若本机未安装返回退出码 `127`，则自动静默跳过进入第 3 优先级）
3. **第 3 优先级（兜底）：Gemini**（当前 Antigravity 主控直接动手执行）

状态记录文件位于 `%LOCALAPPDATA%\AntigravityExecutor\last-engine.txt`（脚本每次执行时会打印 `PREV_ENGINE=codex|deepseek|gemini|none`；当降级到 Gemini 接管时，由 Gemini 更新该文件为 `gemini`）。

## 3. 全程强制播报规范（聊天框可见提示）

每次进入执行阶段或发生任何模型切换（**降级切走** 或 **额度恢复切回**），都必须在聊天框用清晰简洁的中文告知用户：

- **常规启动 Codex 执行**：
  > 下面将由 **Codex** 来执行：<简述具体执行事项>。
- **上次处于降级状态（`PREV_ENGINE` 为 `deepseek` 或 `gemini`），本次尝试 Codex 且成功切回**：
  > 检测到 **Codex** 额度已恢复，已从上次的 DeepSeek/Gemini 切回由 **Codex** 执行并完成。
- **Codex 额度不足（退出码 `42` 或 `CODEX_STATUS=QUOTA_EXCEEDED`），切换至 DeepSeek**：
  > 目前 **Codex** 额度已用完，正在切换由 **DeepSeek（本机 Claude CLI）** 接管执行：<简述具体执行事项>。
- **上次处于 Gemini 兜底状态（`PREV_ENGINE=gemini`），本次 Codex 仍限流但 DeepSeek 成功切回**：
  > 检测到 **DeepSeek** 额度已恢复，已从 Gemini 切回由 **DeepSeek（本机 Claude CLI）** 执行并完成。
- **DeepSeek 额度也不足（退出码 `42` 或 `DEEPSEEK_STATUS=QUOTA_EXCEEDED`），切回 Gemini 兜底**：
  > 目前 **Codex** 和 **DeepSeek** 额度均已用完，正在由 **Gemini** 接管本次执行操作。
  （同时将 `gemini` 写入 `%LOCALAPPDATA%\AntigravityExecutor\last-engine.txt`，方便下次任务检测到高优先级恢复时准确提示切回。）

## 4. 包装脚本调用方式

脚本目录：`%USERPROFILE%\.gemini\config\skills\codex-delegator\scripts\`

### 调用 Codex（第 1 优先级）
```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "$env:USERPROFILE\.gemini\config\skills\codex-delegator\scripts\run-codex.ps1" `
  -WorkDir "<工作区绝对路径>" `
  -Sandbox "workspace-write" `
  -PromptFile "<任务书文件路径>" `
  -OutputFile "<结果摘要输出路径>"
```
- 只读分析使用 `-Sandbox "read-only"`；返工续跑使用 `-Mode "resume"`；执行 `git push`、上传发布等需要联网的实操任务时，传入 `-AllowNetwork` 开关（仅在工作区沙箱内开启网络访问，不关闭沙箱；若遇沙箱网络/SSH 限制或额度耗尽，按三级链路切换至 DeepSeek 执行）。

### 调用本地 Claude CLI（第 2 优先级，通用支持 Claude 本体 / DeepSeek / 其他后端）
```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "$env:USERPROFILE\.gemini\config\skills\codex-delegator\scripts\run-claude-cli.ps1" `
  -WorkDir "<工作区绝对路径>" `
  -Sandbox "workspace-write" `
  -PromptFile "<任务书文件路径>" `
  -OutputFile "<结果摘要输出路径>"
```
- 兼容别名：`run-deepseek.ps1` 会直接透传调用 `run-claude-cli.ps1`。
- 若本机未安装 `claude` CLI（退出码 `127`），自动跳过该层，仅使用 **Codex → Gemini** 协作。
- 只读分析使用 `-Sandbox "read-only"`；返工续跑使用 `-Mode "resume"`；执行 `git push`、上传发布等需要联网的实操任务时，传入 `-AllowNetwork` 开关（仅在工作区沙箱内开启网络访问，不关闭沙箱；若遇沙箱网络/SSH 限制或额度耗尽，按三级链路切换至 DeepSeek 执行）。

> **提示**：复杂任务书（尤其是包含 PPT 逐页设计、文档大纲、图表规格的长任务书）一律写入会话 scratch 目录的 UTF-8 文件再通过 `-PromptFile` 传入，避免命令行引号与换行转义问题。

## 5. 极简交接单与完结自动清理（省 Token + 零垃圾残留）

- **结构化交接单（控制在 1KB / 500 Token 内）**：
  - 跨模型接棒（例如 Codex 写到一半额度耗尽切 DeepSeek，或执行完回交 Gemini 验收）时，**绝不搬运冗长的历史对话或过程日志**。
  - 项目文件本身即共享状态；交接时只维护一份极简任务书/交接单（存放于会话 scratch 目录或临时 `.agent-handoff.md`），仅含 4 项：
    1. 目标与核心设计约束（Gemini 撰写，精简到 10 行内）
    2. 已修改文件清单 + 实测验证结果（由当前执行引擎收尾时追加 3~5 行）
    3. 未完成点 / 接棒起点（仅中途切模型时填写）
    4. 本次新建的临时文件 / 临时测试脚本清单
  - Gemini 验收时只读 `-OutputFile` 最终几行摘要或交接单，不读冗长执行日志，最大限度节省 Gemini 额度。
- **完结自动清理（默认开启）**：
  - 除非用户在提示词中明确要求保留测试文件或中间文档，否则**任务验收通过后，由执行引擎/脚本默认删除本次产生的交接单、任务书与临时验证脚本**（不删除项目正式单测和正式源码），既不占上下文也不留硬盘垃圾。

## 6. 任务书与验收安全红线

- **任务书必备要素**：明确目标、Gemini 已敲定的完整设计方案（代码架构 / PPT 每页文案与配图要求 / 报告章节结构）、涉及文件路径、约束条件与验收标准。
- **验收闭环**：执行引擎完成后，Gemini 读取输出并核查生成文件/测试结果，再向用户汇总（严格区分“已实测通过”与“未验证”）。
- **安全红线**：禁止默认跳过沙箱或权限检查；涉及批量删除、覆盖重要数据、`git push --force`、修改系统环境变量等不可逆/高风险操作，必须先征得用户同意。
