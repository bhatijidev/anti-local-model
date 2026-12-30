$ErrorActionPreference = 'Stop'

function Test-Port($port) {
  try {
    $client = New-Object System.Net.Sockets.TcpClient
    $iar = $client.BeginConnect('127.0.0.1', $port, $null, $null)
    $ok = $iar.AsyncWaitHandle.WaitOne(250, $false)
    if ($ok) { $client.EndConnect($iar) }
    $client.Close()
    return $ok
  } catch {
    return $false
  }
}

Write-Host "==> 1. Checking Node.js & Antigravity..."
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  throw "Node.js is required. Install Node.js LTS from https://nodejs.org and re-run."
}

$agyPaths = @(
  "$env:LOCALAPPDATA\Programs\antigravity\Antigravity.exe",
  "$env:LOCALAPPDATA\Programs\Antigravity\Antigravity.exe",
  "$env:LOCALAPPDATA\Antigravity\Antigravity.exe",
  "$env:ProgramFiles\Antigravity\Antigravity.exe"
)
$agyExe = $agyPaths | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $agyExe) {
  throw "Antigravity.exe not found. Please install Antigravity first."
}

$srcDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$hubDir = Join-Path $env:USERPROFILE '.local-ai-hub'
Write-Host "==> 2. Installing Local AI Hub to $hubDir ..."
New-Item -ItemType Directory -Force -Path $hubDir | Out-Null
Copy-Item (Join-Path $srcDir 'server.mjs') (Join-Path $hubDir 'server.mjs') -Force
Copy-Item (Join-Path $srcDir 'index.html') (Join-Path $hubDir 'index.html') -Force

$launcherPs1 = @'
$ErrorActionPreference = 'SilentlyContinue'
function Test-Port($port) {
  try {
    $c = New-Object System.Net.Sockets.TcpClient
    $iar = $c.BeginConnect('127.0.0.1', $port, $null, $null)
    $ok = $iar.AsyncWaitHandle.WaitOne(250, $false)
    if ($ok) { $c.EndConnect($iar) }
    $c.Close()
    return $ok
  } catch { return $false }
}
$hubDir = Join-Path $env:USERPROFILE '.local-ai-hub'
$byomExe = Join-Path $env:LOCALAPPDATA 'agy-byom\bin\agy-byom.exe'
if (-not (Test-Port 24210)) {
  Start-Process -FilePath 'node' -ArgumentList "`"$hubDir\server.mjs`"" -WorkingDirectory $hubDir -WindowStyle Hidden
}
if (-not (Test-Port 24180)) {
  Start-Process -FilePath $byomExe -ArgumentList 'serve' -WindowStyle Hidden
}
for ($i = 0; $i -lt 40; $i++) {
  if ((Test-Port 24180) -and (Test-Port 24210)) { break }
  Start-Sleep -Milliseconds 250
}
$env:CLOUD_CODE_URL = 'http://127.0.0.1:24180'
$env:GOOGLE_GEMINI_BASE_URL = 'http://127.0.0.1:24180'
$env:AICODE_ENDPOINT_URL = 'http://127.0.0.1:24180'
if (-not $env:GEMINI_API_KEY) { $env:GEMINI_API_KEY = 'agy-byom-local' }
$agyExe = '__AGY_EXE__'
Start-Process -FilePath $agyExe
'@.Replace('__AGY_EXE__', $agyExe)
Set-Content -Path (Join-Path $hubDir 'launch-antigravity-hub.ps1') -Value $launcherPs1 -Encoding UTF8

$launcherVbs = @"
Set shell = CreateObject("WScript.Shell")
shell.Run "powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File ""$hubDir\launch-antigravity-hub.ps1""", 0, False
"@
Set-Content -Path (Join-Path $hubDir 'launch-antigravity-hub.vbs') -Value $launcherVbs -Encoding ASCII

Write-Host "==> 3. Installing agy-byom (if needed)..."
$byomExe = Join-Path $env:LOCALAPPDATA 'agy-byom\bin\agy-byom.exe'
if (-not (Test-Path $byomExe)) {
  irm https://raw.githubusercontent.com/minhdevtry/agy-byom/main/get.ps1 | iex
}

Write-Host "==> 4. Installing Local AI Hub plugin (Left Sidebar MCP App)..."
$pluginDir = Join-Path $env:USERPROFILE '.gemini\config\plugins\local-ai-hub'
$pluginAssets = Join-Path $pluginDir 'assets'
New-Item -ItemType Directory -Force -Path $pluginAssets | Out-Null
Copy-Item (Join-Path $srcDir 'plugin\plugin.json') (Join-Path $pluginDir 'plugin.json') -Force
Copy-Item (Join-Path $srcDir 'plugin\mcp_config.json') (Join-Path $pluginDir 'mcp_config.json') -Force
Copy-Item (Join-Path $srcDir 'plugin\mcp-server.mjs') (Join-Path $pluginDir 'mcp-server.mjs') -Force
Copy-Item (Join-Path $srcDir 'plugin\assets\logo.svg') (Join-Path $pluginAssets 'logo.svg') -Force

Write-Host "==> 5. Starting local gateways & syncing models..."
if (-not (Test-Port 24210)) {
  Start-Process -FilePath 'node' -ArgumentList "`"$(Join-Path $hubDir 'server.mjs')`"" -WorkingDirectory $hubDir -WindowStyle Hidden
}
if (-not (Test-Port 24180)) {
  Start-Process -FilePath $byomExe -ArgumentList 'serve' -WindowStyle Hidden
}
for ($i = 0; $i -lt 40; $i++) {
  if ((Test-Port 24180) -and (Test-Port 24210)) { break }
  Start-Sleep -Milliseconds 250
}

$env:BYOM_API_KEY = 'local-no-key'
$models = @()
try {
  $mResp = Invoke-RestMethod "http://127.0.0.1:24210/v1/models" -TimeoutSec 12
  $models = @($mResp.data | ForEach-Object { $_.id })
} catch {}
if ($models.Count -gt 0) {
  & $byomExe add-provider --id local-ai-hub --name "Local AI Hub" --api openai-compatible --auth bearer --base-url "http://127.0.0.1:24210/v1" --api-key-env BYOM_API_KEY --model ($models -join ',') --json | Out-Null
  & $byomExe sync-antigravity --unlock-orchestrator
} else {
  Write-Host "No active local models detected yet. Add any provider inside Local AI Hub after opening Antigravity."
}

Write-Host "==> 6. Creating Desktop shortcut 'Antigravity Free AI'..."
$ws = New-Object -ComObject WScript.Shell
$lnkPath = Join-Path ([Environment]::GetFolderPath('Desktop')) 'Antigravity Free AI.lnk'
$sc = $ws.CreateShortcut($lnkPath)
$sc.TargetPath = 'wscript.exe'
$sc.Arguments = "`"$(Join-Path $hubDir 'launch-antigravity-hub.vbs')`""
$sc.WorkingDirectory = $hubDir
$sc.IconLocation = "$agyExe,0"
$sc.Save()

Write-Host "`nDone! Close Antigravity completely and reopen via Desktop shortcut 'Antigravity Free AI'."
Write-Host "Manage all providers directly inside Antigravity Left Sidebar -> Local AI Hub (or http://127.0.0.1:24210/)."
Write-Host "Undo anytime: agy-byom sync-antigravity --remove"
