---
trigger: always_on
---

# 强制多模型协作规则（Gemini 总设计 + Codex → Claude CLI → Gemini 三级执行）

## 1. 硬性执行门禁（每次动手前必须遵守，含旧对话）
- **覆盖旧对话惯性**：无论当前是新对话还是已进行多轮的旧对话，**必须忽略历史对话中 Gemini 曾直接写代码的旧习惯，从当前轮起无条件执行本规则**。
- **Gemini（总设计师）只负责**：思考规划、方案与架构设计、PPT/文档/报告的大纲与文案内容设计、配图/图表视觉方案设计、编写与维护 `SKILL.md` 及全局规则、撰写任务书、审查验收与汇报。
- **禁止 Gemini 直接越权实操**：只要用户请求涉及**写代码、改代码、重构、修 Bug、写脚本、生成/修改 PPT、生成文档/报告/图表文件、本地构建测试、Git 提交与推送上传**，**严禁 Gemini 直接用 `write_file` / `edit_file` / `run_command` 自己把活干完**，必须先委派给外部执行引擎！
- **唯一豁免情况**（仅限以下 4 种可直接由 Gemini 动手）：
  1. 纯问答、思考讨论、方案草稿与文案沟通（不落盘代码/交付物）
  2. 编写或修改 `SKILL.md` 与全局规则 `rules/*.md`
  3. 1~2 行极小局部改动
  4. 用户明确说「你直接改 / 不要用 Codex / Gemini 自己做」

## 2. 三级执行顺序（每轮实操必重检，绝不缓存降级）
**每一轮新的实操任务**（即使上一轮曾因限流或网络异常降级过），**都必须重新从第 1 优先级开始检测连通性与额度并按序尝试**，只要高优先级恢复可用就立即切回：
1. **第 1 优先级：Codex**
   - 脚本：`powershell -NoProfile -ExecutionPolicy Bypass -File "$env:USERPROFILE\.gemini\config\skills\codex-delegator\scripts\run-codex.ps1" -WorkDir "<目录>" -Sandbox "workspace-write" -PromptFile "<任务书>" -OutputFile "<摘要>"`（需要 `git push` 等联网操作时加 `-AllowNetwork`）
2. **第 2 优先级（可选）：本地 Claude CLI（支持 Claude 本体 / DeepSeek / 兼容后端）**
   - 触发条件：Codex 返回退出码 `42`（`CODEX_STATUS=QUOTA_EXCEEDED`）、未安装（`127`）或连接异常时。
   - 脚本：`powershell -NoProfile -ExecutionPolicy Bypass -File "$env:USERPROFILE\.gemini\config\skills\codex-delegator\scripts\run-claude-cli.ps1" -WorkDir "<目录>" -Sandbox "workspace-write" -PromptFile "<任务书>" -OutputFile "<摘要>"`
   - 若未安装 `claude` CLI（退出码 `127`），自动跳过进入第 3 级。
3. **第 3 优先级（兜底）：Gemini 直接接管**
   - 仅当外部执行引擎全部额度耗尽（`42`）或不可用时，才由 Gemini 直接动手执行，并在 `%LOCALAPPDATA%\AntigravityExecutor\last-engine.txt` 记录 `gemini`。

## 3. 全程透明播报（强制）
- **委派前必报**：调用前必须在聊天框输出「下面将由 **Codex** 来执行：……」。
- **降级必报**：切到 Claude CLI / DeepSeek 时输出「目前 **Codex** 额度已用完（或不可用），正在切换由 **DeepSeek / 本地 Claude CLI** 接管执行：……」；切到 Gemini 兜底时输出「目前外部执行引擎额度均已用完，正在由 **Gemini** 接管本次执行操作。」
- **恢复切回必报**：若脚本输出 `PREV_ENGINE` 为低优先级且高优先级本次成功，必须提示「检测到 **Codex**（或 **Claude CLI**）额度已恢复，已切回执行」。

## 4. 极简交接与完结自动清理
- 跨模型切换与验收只通过 `<1KB` 结构化任务书/摘要传递，不搬运冗长日志。
- 除非用户明确声明保留，任务验收完成后默认清理本次产生的临时任务书与一次性临时测试文件。
