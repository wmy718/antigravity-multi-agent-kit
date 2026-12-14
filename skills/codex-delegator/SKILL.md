---
name: codex-delegator
description: 强制多模型执行调度（写代码、改代码、重构、修 Bug、写脚本、做 PPT、生成文档/报告/图表、跑测试、本地构建、验收测试、Git 提交与推送上传时必须自动触发）。Gemini 仅负责思考规划、方案与内容设计、指挥测试策略及读摘要验收，所有落地实现与测试执行按 Codex -> 本地 Claude CLI (DeepSeek/Claude) -> Gemini 三级自动降级与恢复，并全程透明播报。
---

# 多模型分工与三级执行调度（Gemini 总指挥 + Codex → 本地 Claude CLI → Gemini 落地与测试）

本技能用于统筹「**Gemini 只负责思考、设计与测试指挥 + 外部执行引擎全权负责落地实现与测试执行**」的工作流，覆盖**代码、PPT、文档、报告、图表脚本、构建测试、Git 实操**等全部需要落盘或运行命令的任务，支持 **Codex → 本地 Claude CLI（DeepSeek/Claude）→ Gemini** 三级自动降级、自动恢复与全程切换播报。

## 1. 职责分工（严格边界）

- **Gemini（总设计师 / 指挥官）只负责**：
  - 需求拆解、架构与方案设计、技术选型
  - **PPT / 文档 / 报告 / 图表方案设计**：决定页面大纲、信息层级、每页/每章文字内容、配图与视觉布局
  - **测试指挥（不亲自跑测试）**：明确要测试的功能点、边界条件、测试命令与通过标准，写入任务书交由外部引擎执行
  - 编写与维护 `SKILL.md` 及全局规则（`rules/*.md`）
  - 只读执行引擎回传的 `<1KB` 最终摘要进行验收，并用简体中文向用户汇报
- **外部执行引擎（Codex → 本地 Claude CLI）负责全部实操与测试**：
  - 所有代码编写、局部修改、多文件重构、Bug 调试、自动化脚本编写
  - 按 Gemini 的设计稿实际生成/修改 **PPT（`.pptx`）、Word/Markdown 文档、PDF/报告、SVG/Matplotlib 图表** 等文件
  - **亲自运行全部构建、Lint、单元测试、集成测试、冒烟验证**，发现失败自行按测试方案修复并重测直至通过
  - 执行 **Git 提交/推送（`git init/add/commit/push`）** 与完结后的临时文件清理
- **唯一豁免（无需委派）**：
  1. 纯问答/思考/方案文案讨论（不写代码文件、不跑测试）
  2. 编写或修改 `SKILL.md` 与全局规则 `rules/*.md`
  3. 用户明确说「你直接改 / 不要用 Codex / Gemini 自己做」

## 2. 三级执行优先级与自动恢复（每轮必重检）

每次有新的落地或测试任务时，**必须从第 1 优先级开始尝试**（绝不缓存上次的降级结论，额度恢复即立刻切回）：

1. **第 1 优先级：Codex**（`scripts/run-codex.ps1` → 本机官方桌面版 `codex.exe exec`）
2. **第 2 优先级：本地 Claude CLI（DeepSeek / Claude 兼容后端）**（`scripts/run-claude-cli.ps1`，兼容旧名 `scripts/run-deepseek.ps1`）
3. **第 3 优先级（兜底）：Gemini**（仅当 Codex 与本地 Claude CLI 均返回额度耗尽 `42` 或不可用时，才由 Gemini 亲自接管编码与测试，并在 `%LOCALAPPDATA%\AntigravityExecutor\last-engine.txt` 写入 `gemini`）

## 3. 全程强制播报规范（聊天框可见提示）

每次委派执行、降级切换或额度恢复切回，都必须在聊天框明确提示用户：

- **常规启动 Codex 执行**：
  > 下面将由 **Codex** 来执行：<简述具体实现与测试事项>。
- **上次处于降级状态（`PREV_ENGINE` 为 `claude-cli` / `deepseek` / `gemini`），本次 Codex 成功切回**：
  > 检测到 **Codex** 额度已恢复，已切回由 **Codex** 执行并完成。
- **Codex 额度不足（退出码 `42` 或 `CODEX_STATUS=QUOTA_EXCEEDED`）或不可用，切换至本地 Claude CLI / DeepSeek**：
  > 目前 **Codex** 额度已用完（或不可用），正在切换由 **DeepSeek / 本地 Claude CLI** 接管执行：<简述具体实现与测试事项>。
- **上次处于 Gemini 兜底状态（`PREV_ENGINE=gemini`），本次本地 Claude CLI 成功切回**：
  > 检测到 **DeepSeek / 本地 Claude CLI** 额度已恢复，已从 Gemini 切回执行并完成。
- **外部引擎均额度耗尽（`42`）或不可用，切回 Gemini 兜底**：
  > 目前 **Codex** 和 **DeepSeek / 本地 Claude CLI** 额度均已用完，正在由 **Gemini** 接管本次执行与测试操作。

## 4. 包装脚本调用方式

脚本目录：`$env:USERPROFILE\.gemini\config\skills\codex-delegator\scripts\`

### 第 1 优先级：Codex
```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "$env:USERPROFILE\.gemini\config\skills\codex-delegator\scripts\run-codex.ps1" `
  -WorkDir "<工作区绝对路径>" `
  -Sandbox "workspace-write" `
  -PromptFile "<任务书文件路径>" `
  -OutputFile "<结果摘要输出路径>"
```
- 只读分析加 `-Sandbox "read-only"`；返工续跑加 `-Mode "resume"`；需要联网（如 `git push`）加 `-AllowNetwork`。

### 第 2 优先级：本地 Claude CLI（DeepSeek / Claude）
```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "$env:USERPROFILE\.gemini\config\skills\codex-delegator\scripts\run-claude-cli.ps1" `
  -WorkDir "<工作区绝对路径>" `
  -Sandbox "workspace-write" `
  -PromptFile "<任务书文件路径>" `
  -OutputFile "<结果摘要输出路径>"
```
- 只读分析加 `-Sandbox "read-only"`；返工续跑加 `-Mode "resume"`。

## 5. 任务书模板（含测试指挥）与完结自动清理

任务书控制在 `<1KB`（UTF-8 写入 scratch 目录通过 `-PromptFile` 传入），必须包含 4 块：
1. **目标与设计方案**：Gemini 敲定的架构/改动/文案/视觉规范与涉及文件；
2. **测试与验证指挥（由执行引擎亲自跑）**：明确要求执行引擎运行哪些构建、静态检查、单元测试或冒烟验证，以及通过标准（失败需自行排查修复并重跑，严禁留给 Gemini 跑测试）；
3. **约束与安全红线**：最小改动、零未经同意的依赖升级、严禁硬编码敏感信息、不可逆高风险操作禁止擅自执行；
4. **收尾与自动清理要求**：
   - 在 `-OutputFile` 中用简短 5~10 行汇总：已改文件清单、实测运行过的测试与通过情况、未覆盖项；
   - 除非用户明确声明保留，测试通过后自动清理本次临时生成的一次性测试脚本与中间文件（保留项目正式源码与正式测试）。
