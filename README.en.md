# Antigravity Multi-Agent Kit

[简体中文](README.md) · **English**

> **Gemini as the Brain (thinking, architecture, PPT/document design & review) + Codex / Local Claude CLI (supporting official Claude, DeepSeek, or any Anthropic-compatible backend) as the Execution Engines + Inline External-Engine Control Bar inside Antigravity.**

This repository provides a general-purpose multi-agent orchestration kit for the **Google Antigravity Desktop Client (Windows)**, consisting of:

1. **3-Tier Multi-Model Orchestration Skill (`codex-delegator`) & Global Rule (`codex-workflow.md`)**:
   - **Tool Gate** checks every turn before execution. Even small changes require delegation unless an explicit exception applies.
   - **Responsibilities**: Gemini designs the solution and deliverables, sets the test strategy and acceptance criteria, and reviews only the final summary. Codex or the local Claude CLI implements changes, generates documents and charts, runs tests and verification, fixes failures, removes temporary files, and handles Git operations.
   - **Universal 3-Tier Fallback, Auto-Recovery & Optional CLI Skipping**:
     - **Tier 1 (Primary)**: **Codex CLI**
     - **Tier 2 (Secondary, Optional)**: **Local Claude CLI** (`scripts/run-claude-cli.ps1`) — works seamlessly with **official Anthropic Claude**, **DeepSeek API**, or any other Anthropic-compatible backend configured in Claude Code. If Claude CLI is **not installed**, Tier 2 is skipped gracefully and the workflow runs as **Codex → Gemini**.
     - **Tier 3 (Fallback)**: **Gemini** takes over only when both external engines are unavailable or exhausted.
     - On subsequent tasks, higher-priority engines are re-checked automatically so execution switches back as soon as quota recovers.
   - **Transparent Status Announcements**: Every delegation, quota fallback, and recovery switch-back is explicitly announced in chat.
   - **Minimal Handoff & Auto-Cleanup**: Cross-model handoffs use concise `<1KB` structured summaries instead of dumping raw logs, and temporary handoff/test scratch files are cleaned up automatically after verification.

2. **Inline External-Engine Bar Extension (`client-extension/`)**:
   - Mounts a compact, native-styled pill inline beside the main model selector in Antigravity's composer bar: `Codex 6.3-Astra·轻 (5h 63% · 周 94%) · DS ¥8.80`.
   - **Codex Section**: Dynamically reads `~/.codex/models_cache.json` to stay in sync with official Codex releases, lets you switch model and per-model reasoning effort (`low` / `medium` / `high` / `xhigh` / `max`), and scans `~/.codex/sessions/**/*.jsonl` for **5-hour and weekly remaining quota + reset countdown**.
   - **DeepSeek / Claude CLI Section**: Fetches live model lists and account balance in the main process (credentials never leave the main process or enter logs) and syncs selections to `%LOCALAPPDATA%\AntigravityExecutor\config.json` and `~/.claude/settings.json`.

---

## Architecture

```mermaid
flowchart LR
    U[User Request] --> G[Gemini · Design Lead<br/>Thinking / Architecture / Copy & PPT Design / Review]
    G -->|Concise Brief & Handoff| S{3-Tier Execution Router}
    S -->|Tier 1| C[Codex CLI<br/>Official Desktop App / PATH]
    C -->|Quota Exceeded / Not Installed| D[Local Claude CLI<br/>Official Claude / DeepSeek / Compatible API]
    D -->|Quota Exceeded / Not Installed| F[Gemini Direct Fallback]
    C -->|Write & Update State| R[Gemini Review & Temp Cleanup]
    D -->|Write & Update State| R
    F --> R

    UI[Inline Composer Pill<br/>external-engines-bar.js] <-->|IPC| M[Main-Process Collector<br/>meter-external-engines.js]
    M <--> CFG[AntigravityExecutor/config.json<br/>+ ~/.codex/config.toml<br/>+ ~/.claude/settings.json]
    CFG -.->|Auto-load model & effort| C
    CFG -.->|Auto-load model| D
```

---

## Repository Structure

```text
antigravity-multi-agent-kit/
├── README.md                                 # Simplified Chinese Documentation
├── README.en.md                              # English Documentation (this file)
├── LICENSE                                   # MIT License
├── THIRD_PARTY_NOTICES.md                    # Upstream Acknowledgements & Notices
├── install.ps1                               # One-click installer for Skill & Global Rule
├── rules/
│   └── codex-workflow.md                     # Antigravity Global Rule (trigger: always_on)
├── skills/
│   └── codex-delegator/
│       ├── SKILL.md                          # Multi-model orchestration skill spec
│       └── scripts/
│           ├── run-codex.ps1                 # Codex CLI wrapper (auto-locate, UTF-8, quota detection)
│           ├── run-claude-cli.ps1            # Universal Claude CLI wrapper (Claude / DeepSeek / custom)
│           └── run-deepseek.ps1              # Backward-compatible alias forwarding to run-claude-cli.ps1
└── client-extension/                         # Optional Antigravity Inline External-Engine Bar
    ├── meter-external-engines.js             # Main process: model lists, quota/balance & config sync
    ├── meter-external-engines.test.js        # 12 unit tests (including 320px narrow inline layout test)
    ├── src/
    │   └── renderer/
    │       ├── external-engines-bar.js       # Renderer: inline composer pill & popover panel
    │       └── external-engines-bar.css      # Companion styles (26px height, light/dark adaptive)
    └── docs/
        └── INTEGRATION.md                    # Integration guide for antigravity-context-viewer
```

---

## Requirements

- **OS**: Windows 10 / 11 (PowerShell 5.1+)
- **Node.js**: `v22.4+` (zero external npm dependencies for the client extension)
- **Antigravity**: Desktop client (optionally paired with [antigravity-context-viewer](https://github.com/elviscjn-cjn/antigravity-context-viewer))
- **Codex CLI (Tier 1, Recommended)**: Signed-in OpenAI Codex desktop app (`OpenAI.Codex`) or `codex` on `PATH`
- **Claude CLI (Tier 2, Optional)**: Local `claude` CLI configured with **official Anthropic Claude**, **DeepSeek**, or any Anthropic-compatible provider. If not installed, Tier 2 is skipped automatically (**Codex → Gemini**).

---

## Quick Start

### 1. Install the Skill & Global Rule

Run from the repository root:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\install.ps1
```

This copies:
- `skills/codex-delegator/` → `%USERPROFILE%\.gemini\config\skills\codex-delegator\`
- `rules/codex-workflow.md` → `%USERPROFILE%\.gemini\config\rules\codex-workflow.md`

Start a new conversation in Antigravity to activate the workflow automatically.

### 2. Smoke-Test Execution Wrappers

```powershell
# Test Codex (read-only)
powershell -NoProfile -ExecutionPolicy Bypass -File "$env:USERPROFILE\.gemini\config\skills\codex-delegator\scripts\run-codex.ps1" `
  -WorkDir (Get-Location).Path `
  -Sandbox "read-only" `
  -Prompt "Read-only connectivity test. Reply: Codex OK"

# Test local Claude CLI (official Claude / DeepSeek / custom; exits 127 if not installed)
powershell -NoProfile -ExecutionPolicy Bypass -File "$env:USERPROFILE\.gemini\config\skills\codex-delegator\scripts\run-claude-cli.ps1" `
  -WorkDir (Get-Location).Path `
  -Sandbox "read-only" `
  -Prompt "Read-only connectivity test. Reply: Claude CLI OK"
```

### 3. Install the Inline Client Extension (Optional)

See [client-extension/docs/INTEGRATION.md](client-extension/docs/INTEGRATION.md) to integrate `client-extension/` into [antigravity-context-viewer](https://github.com/elviscjn-cjn/antigravity-context-viewer), build with `npm run build:renderer`, install via `node cli.js install`, and optionally enable `node cli.js guard:enable` for automatic recovery after Antigravity updates.

---

## Security & Privacy

- **No Secrets Committed**: No API keys, tokens, or personal paths are stored in this repository. Credentials are read strictly from local runtime environment/config in the main process and never sent to the renderer or logs.
- **Sandbox First**: `run-codex.ps1` defaults to `workspace-write` sandbox; `-AllowNetwork` enables scoped network access only when needed (e.g., `git push`) without disabling the sandbox.

---

## Acknowledgements

- The optional client extension builds upon the plugin architecture of [elviscjn-cjn/antigravity-context-viewer](https://github.com/elviscjn-cjn/antigravity-context-viewer) (MIT License). See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
