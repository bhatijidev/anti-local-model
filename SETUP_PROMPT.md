# Antigravity 1-Prompt Setup (Copy & Paste)

Paste this entire prompt into Antigravity on any Windows PC:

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
1. Check that this is Windows, Antigravity is installed (check %LOCALAPPDATA%\Programs\antigravity\Antigravity.exe, %LOCALAPPDATA%\Programs\Antigravity\Antigravity.exe, %LOCALAPPDATA%\Antigravity\Antigravity.exe, or %ProgramFiles%\Antigravity\Antigravity.exe), and Node.js is installed (`node -v`). If Antigravity is missing, stop and report. If Node.js is missing, stop and report that Node.js LTS is required (https://nodejs.org).
2. Clone or update https://github.com/bhatijidev/anti-local-model.git at "$env:TEMP\anti-local-model":
   - If "$env:TEMP\anti-local-model\.git" exists: `git -C "$env:TEMP\anti-local-model" pull --ff-only`
   - Otherwise: `git clone https://github.com/bhatijidev/anti-local-model.git "$env:TEMP\anti-local-model"`
3. Run the installer:
   `powershell -NoProfile -ExecutionPolicy Bypass -File "$env:TEMP\anti-local-model\install.ps1"`
4. Verify all outputs:
   - `%USERPROFILE%\.local-ai-hub\server.mjs` and `index.html` exist
   - `%USERPROFILE%\.local-ai-hub\launch-antigravity-hub.vbs` exists
   - `%USERPROFILE%\.gemini\config\plugins\local-ai-hub\mcp-server.mjs` and `plugin.json` exist
   - Desktop shortcut `Antigravity Free AI.lnk` exists
   - `http://127.0.0.1:24210/health` returns `ok: true`
   - `127.0.0.1:24180` is listening (and check `agy-byom status` via `$env:LOCALAPPDATA\agy-byom\bin\agy-byom.exe status`)
5. Give a short report (under 15 lines):
   - OK/FAILED for every step
   - What to do now: fully close Antigravity, reopen it from the Desktop shortcut "Antigravity Free AI", then open "Local AI Hub" in the Left Sidebar (or http://127.0.0.1:24210/) to add/manage providers (Ollama auto-detects with no key!)
   - How to undo: `agy-byom sync-antigravity --remove`
```
