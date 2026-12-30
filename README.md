# anti-local-model — Local AI Hub for Antigravity

One unified local provider (`http://127.0.0.1:24210/v1`) and native **Antigravity Left Sidebar MCP App** (**Local AI Hub**) that lets you add, remove, test, and manage multiple OpenAI-compatible AI providers (Ollama, LM Studio, NVIDIA NIM, Groq, OpenRouter, or custom endpoints — with or without API keys) from inside Antigravity.

---

## How It Works (Architecture)

```mermaid
flowchart LR
    A["Antigravity App"] -->|"Model Picker requests"| B["agy-byom Gateway<br/>127.0.0.1:24180"]
    A -->|"Left Sidebar: Local AI Hub<br/>(MCP App iframe)"| M["mcp-server.mjs<br/>(hub_api_proxy)"]
    M -->|"Local API calls"| H["Local AI Hub<br/>127.0.0.1:24210"]
    B -->|"/v1/chat/completions"| H
    H -->|"No API Key"| O["Ollama / LM Studio<br/>(local)"]
    H -->|"Bearer API Key"| C["NVIDIA NIM / Groq /<br/>OpenRouter / Custom /v1"]
    H -->|"Auto-sync models"| B
    H -->|"Reads/Writes"| P[("providers.json")]
```

### Component Breakdown

| Component | Port / Location | What It Does |
| --- | --- | --- |
| **`server.mjs`** | `http://127.0.0.1:24210` | Zero-dependency Node.js OpenAI-compatible proxy & provider manager API. Routes `/v1/models` and `/v1/chat/completions` over IPv4 (`family: 4`) to avoid Node `undici` hangs on Windows. |
| **`index.html`** | Served at `/` & inside MCP App iframe | Dark-mode UI to add, test, toggle (`Enable/Disable`, `Mark Free`), remove, and sync providers. Uses `fetch()` in a browser and `postMessage` JSON-RPC bridge inside Antigravity's sandboxed iframe. |
| **`plugin/mcp-server.mjs`** | `~/.gemini/config/plugins/local-ai-hub/` | Exposes `open_local_ai_hub` (Left Sidebar `global` + `aux_pane` entrypoint) and internal `hub_api_proxy` tool so the iframe can talk to `127.0.0.1:24210` without CSP blocks. Auto-starts `server.mjs` if offline. |
| **`agy-byom`** | `http://127.0.0.1:24180` | Bridges Antigravity's Model Picker to `Local AI Hub` as a single provider (`local-ai-hub`). |
| **`launch-antigravity-hub.ps1` / `.vbs`** | `~/.local-ai-hub/` | Self-starting silent launcher invoked by the **`Antigravity Free AI`** Desktop shortcut. Ensures both `24210` and `24180` are running before launching Antigravity. |
| **`providers.json`** | `~/.local-ai-hub/providers.json` | Local-only storage for your providers, cached working model lists, `isFree` flags, and optional API keys (gitignored — never pushed to GitHub). |

### Key Workflows Under the Hood

1. **Auto-Probe & Dead Model Filtering**
   When you save/test a provider, `server.mjs` fetches `<baseUrl>/models`, skips non-chat models (`embed`, `tts`, `whisper`, `moondream`, `nvclip`, `detector`, guards, `-pii`), and probes chat models in parallel (7s timeout). Only models returning HTTP `200` are saved.
2. **`free/` Prefix in Model Picker**
   Providers marked as **FREE** (or models containing `:free`) are exposed as `free/<providerId>/<modelId>` (e.g., `free/ollama/qwen2.5:1.5b`). On request, `server.mjs` strips `free/<providerId>/` and forwards the original model ID to the upstream endpoint.
3. **Auto-Sync to Antigravity**
   Whenever you **Test**, **Enable/Disable**, **Mark/Unmark Free**, or **Remove** a provider, `server.mjs` automatically updates `local-ai-hub` inside `agy-byom` and runs `agy-byom sync-antigravity --unlock-orchestrator`.
4. **Why the `Antigravity Free AI` Shortcut Matters**
   Clicking the shortcut checks ports `24210` and `24180`, starts any stopped gateway silently, waits until both ports listen, sets `CLOUD_CODE_URL` / `GOOGLE_GEMINI_BASE_URL` / `AICODE_ENDPOINT_URL` to `http://127.0.0.1:24180`, and launches Antigravity.
5. **Security & Isolation**
   - `providers.json` stays strictly local and is listed in `.gitignore`.
   - API keys are masked in list responses (`hasApiKey: true/false`).
   - Antigravity's installed core files and Google sign-in are never modified.

---

## 1-Prompt Setup (Paste into Antigravity)

See [SETUP_PROMPT.md](./SETUP_PROMPT.md) or copy-paste this directly into Antigravity on any Windows PC:

```text
You are a setup engineer running on my Windows PC with terminal access. Work step by step on your own and do NOT ask me questions unless you are blocked.

Goal: Set up anti-local-model (Local AI Hub + agy-byom + Left Sidebar MCP App + Desktop shortcut "Antigravity Free AI") in one shot.

Rules:
1. Do NOT close or restart Antigravity yourself.
2. Delete nothing. Do NOT touch Google sign-in, Antigravity's installed files, existing shortcuts, certificates, firewall, or PATH.
3. Never print or commit any API key.
4. Be idempotent: running twice must not create duplicates or break existing providers.
5. If a step fails, show the exact error, likely cause, and fix (max 2 retries per step).

Steps:
1. Check Windows, Antigravity install, and Node.js (`node -v`). If either is missing, stop and report clearly.
2. Clone or pull https://github.com/bhatijidev/anti-local-model.git at "$env:TEMP\anti-local-model".
3. Run: `powershell -NoProfile -ExecutionPolicy Bypass -File "$env:TEMP\anti-local-model\install.ps1"`
4. Verify:
   - `%USERPROFILE%\.local-ai-hub\server.mjs`, `index.html`, and `launch-antigravity-hub.vbs` exist
   - `%USERPROFILE%\.gemini\config\plugins\local-ai-hub\mcp-server.mjs` and `plugin.json` exist
   - Desktop shortcut `Antigravity Free AI.lnk` exists
   - `http://127.0.0.1:24210/health` returns `ok: true`
   - `$env:LOCALAPPDATA\agy-byom\bin\agy-byom.exe status` shows gateway running at `127.0.0.1:24180`
5. Give a short OK/FAILED report with next steps (close Antigravity completely, reopen via "Antigravity Free AI" Desktop shortcut, open "Local AI Hub" in Left Sidebar) and undo (`agy-byom sync-antigravity --remove`).
```

## Manual 1-Line PowerShell Install

```powershell
git clone https://github.com/bhatijidev/anti-local-model.git "$env:TEMP\anti-local-model"; powershell -ExecutionPolicy Bypass -File "$env:TEMP\anti-local-model\install.ps1"
```

### Requirements
- Windows with **Antigravity** installed
- **Node.js** (LTS recommended)

---

## How to Add & Manage Providers

1. Close Antigravity completely and reopen it using the **`Antigravity Free AI`** Desktop shortcut.
2. Click **Local AI Hub** in the **Left Sidebar** (or open `http://127.0.0.1:24210/` in a browser).
3. Fill in:
   - **Provider ID**: short lowercase ID without spaces (e.g., `ollama`, `groq`, `nvidia`, `openrouter`)
   - **Display Name**: friendly name
   - **Base URL**: OpenAI-compatible `/v1` endpoint
   - **API Key**: leave blank for local/keyless providers, or enter your key
   - **Mark as FREE**: adds `free/` prefix in the Model Picker
4. Click **Save & Test Provider** — working models are auto-detected, filtered, and synced.
5. Refresh the Model Picker (**↻**) in Antigravity and choose your model.

### Example Provider Base URLs

| Provider | Base URL | API Key |
| --- | --- | --- |
| **Ollama (local)** | `http://127.0.0.1:11434/v1` | Leave blank |
| **LM Studio (local)** | `http://127.0.0.1:1234/v1` | Leave blank |
| **NVIDIA NIM** | `https://integrate.api.nvidia.com/v1` | Required |
| **Groq** | `https://api.groq.com/openai/v1` | Required |
| **OpenRouter** | `https://openrouter.ai/api/v1` | Required |
| **Custom Server** | `http://HOST:PORT/v1` or `https://domain/v1` | Optional |

---

## Project Structure

```text
anti-local-model/
├── server.mjs          # Local AI Hub backend (24210), IPv4 proxy, auto-probe & auto-sync
├── index.html          # Provider management UI (browser + MCP App postMessage bridge)
├── install.ps1         # Idempotent 1-command Windows installer
├── SETUP_PROMPT.md     # Full copy-paste 1-prompt setup for Antigravity
├── README.md           # Documentation & 1-prompt setup guide
├── .gitignore          # Excludes providers.json, logs, .env
└── plugin/
    ├── plugin.json     # Antigravity plugin manifest
    ├── mcp_config.json # MCP server registration
    ├── mcp-server.mjs  # Left Sidebar MCP App entrypoint + hub_api_proxy bridge
    └── assets/logo.svg # Sidebar icon
```

---

## Troubleshooting & Undo

- **`Error Loading Models: connection refused on 127.0.0.1:24180`**: Always reopen Antigravity using the **`Antigravity Free AI`** Desktop shortcut so both gateways (`24180` and `24210`) auto-start.
- **Model returns `404` / `500` / timeout**: Click **Test & Fetch Models** in **Local AI Hub** to re-probe and filter out dead models.
- **Left Sidebar UI stuck on `Loading...`**: Restart Antigravity once so the updated `mcp-server.mjs` loads, or open `http://127.0.0.1:24210/` directly in a browser.
- **Undo Antigravity integration**:
  ```powershell
  agy-byom sync-antigravity --remove
  ```
