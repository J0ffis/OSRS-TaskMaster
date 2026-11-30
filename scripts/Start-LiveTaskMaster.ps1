# OSRS TaskMaster launcher: the full build from this folder (its website and its plugin) against the
# REAL upload service. Run it by double-clicking "Start TaskMaster.bat" in the project folder.
#
# What it does, in order:
#   1. Checks the real upload service answers (the address is DEFAULT_UPLOAD_SERVER in the plugin).
#      If it doesn't, it offers to carry on without Automatic upload (copy and paste still works).
#   2. Starts this folder's website on http://127.0.0.1:8790/ and a small forwarder on
#      http://127.0.0.1:8789 (scripts\live-bridge.mjs) that passes the website's calls on to the real
#      service: the real service only lets the published website call it from a browser. Both run in
#      the background while this window is open.
#   3. Starts RuneLite with the plugin (Start-TaskMaster.ps1: Java, Jagex login), set for this run
#      only to upload to the real service with Automatic upload on and to open the website above.
#      Your saved RuneLite settings aren't changed.
#   4. When RuneLite closes, stops the website and the forwarder.
#
# This is the real service: what you upload is saved there. "Delete my uploaded data" in the panel
# removes it. For a copy of the service on this PC (nothing leaves it), use
# "Local-TaskMaster Testing.bat" instead.
#
#   -NoRuneLite   only start the website and the forwarder (e.g. RuneLite is already running)
#
# Needs Node.js 20+ (a private copy is offered the first time, the same one Local-TaskMaster Testing.bat uses).
# Keep this file ASCII-only: Windows PowerShell 5.1 misreads other characters in scripts without a BOM.

param(
  [switch]$NoRuneLite
)

$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $PSScriptRoot
$JavaFile = Join-Path $Root "plugin\src\main\java\com\osrstaskmaster\TaskMasterConfig.java"
$BridgePort = 8789
$WebPort = 8790
$WebUrl = "http://127.0.0.1:$WebPort/"

function Write-Step($text) { Write-Host ""; Write-Host "== $text" -ForegroundColor Yellow }
function Write-Ok($text) { Write-Host "   $text" -ForegroundColor Green }
function Write-Info($text) { Write-Host "   $text" }
function Read-YesNo($question) {
  $a = Read-Host "   $question [Y/n]"
  return ($a -eq "" -or $a -match "^(y|yes)$")
}
function Stop-Launcher($text) {
  Write-Host ""
  Write-Host "   $text" -ForegroundColor Red
  Write-Host ""
  Read-Host "Press Enter to close"
  # 2, not 1: the .bat files pause on 1, which means PowerShell itself failed (this already paused).
  exit 2
}
function Test-Port($port) {
  try { $c = New-Object Net.Sockets.TcpClient; $c.Connect("127.0.0.1", $port); $c.Close(); return $true } catch { return $false }
}
function Test-Node($exe) {
  if (-not $exe -or -not (Test-Path $exe)) { return $false }
  $v = (& $exe --version 2>$null) -join ""
  return ($v -match '^v(\d+)\.' -and [int]$Matches[1] -ge 20)
}

Write-Host ""
Write-Host "  OSRS TaskMaster: full build against the real upload service" -ForegroundColor Cyan
Write-Host "  ------------------------------------------------------------" -ForegroundColor Cyan

# ---- 1. The real service ----------------------------------------------------------------------------

Write-Step "Checking the real upload service"
$java = [IO.File]::ReadAllText($JavaFile)
$Server = [regex]::Match($java, 'DEFAULT_UPLOAD_SERVER = "([^"]+)"').Groups[1].Value.TrimEnd("/")
if (-not $Server) { Stop-Launcher "Couldn't find DEFAULT_UPLOAD_SERVER in $JavaFile." }
$Offline = $false
try {
  $answer = Invoke-RestMethod -UseBasicParsing -Uri "$Server/v1" -TimeoutSec 20
  if (-not $answer.ok) { throw "it answered, but not with ok" }
  Write-Ok "$Server answers."
} catch {
  Write-Host "   The upload service at $Server didn't answer: $($_.Exception.Message)" -ForegroundColor DarkYellow
  Write-Info "You can still use OSRS TaskMaster without it: Automatic upload stays off, and you copy your"
  Write-Info "profile in RuneLite ('Copy my profile') and paste it on the website (Ctrl+V)."
  if (-not (Read-YesNo "Carry on without Automatic upload?")) { Stop-Launcher "Start this again when the upload service is back." }
  $Offline = $true
}

# ---- 2. Node.js, the website and the forwarder --------------------------------------------------------

Write-Step "Starting the website$(if (-not $Offline) { ' and the forwarder' })"
$NodeDir = Join-Path $env:LOCALAPPDATA "Programs\node"
$node = $null
foreach ($candidate in @((Join-Path $NodeDir "node.exe"), (Get-Command node -ErrorAction SilentlyContinue).Source)) {
  if (Test-Node $candidate) { $node = $candidate; break }
}
if (-not $node) {
  # The same private, checksum-checked Node.js download Local-TaskMaster Testing.bat offers (it asks first).
  & (Join-Path $PSScriptRoot "Start-LocalTaskMaster.ps1") -NodeOnly
  foreach ($candidate in @((Join-Path $NodeDir "node.exe"), (Get-Command node -ErrorAction SilentlyContinue).Source)) {
    if (Test-Node $candidate) { $node = $candidate; break }
  }
  if (-not $node) { Stop-Launcher "Node.js 20 or newer wasn't found. Install it from https://nodejs.org/, then start this again." }
}
Write-Info "Using Node.js from $node"
$ports = if ($Offline) { @($WebPort) } else { @($BridgePort, $WebPort) }
foreach ($p in $ports) {
  if (Test-Port $p) { Stop-Launcher "Port $p is already in use. Close any other OSRS TaskMaster window (Start TaskMaster.bat or Local-TaskMaster Testing.bat) and start this again." }
}

# In the background, sharing this window (so closing it stops them too), with their output in log files.
$Logs = Join-Path $env:TEMP "osrs-taskmaster-live-test"
New-Item -ItemType Directory -Force $Logs | Out-Null
$NoInput = Join-Path $Logs "no-input.txt"
Set-Content -Path $NoInput -Value "" -Encoding Ascii
function Start-Background($name, $arguments) {
  Start-Process -PassThru -NoNewWindow -WorkingDirectory $Root -FilePath $node -ArgumentList $arguments `
    -RedirectStandardInput $NoInput `
    -RedirectStandardOutput (Join-Path $Logs "$name.log") -RedirectStandardError (Join-Path $Logs "$name-errors.log")
}
function Show-Log($name) {
  foreach ($f in @("$name.log", "$name-errors.log")) {
    $path = Join-Path $Logs $f
    $lines = Get-Content $path -Tail 15 -ErrorAction SilentlyContinue
    if ($lines) {
      Write-Host ""
      Write-Host "   --- end of $path ---" -ForegroundColor DarkYellow
      $lines | ForEach-Object { Write-Host "   $_" }
    }
  }
}
$website = Start-Background "website" @("`"$(Join-Path $PSScriptRoot 'serve-website.mjs')`"", $WebPort)
$bridge = $null
if (-not $Offline) {
  $bridge = Start-Background "forwarder" @("`"$(Join-Path $PSScriptRoot 'live-bridge.mjs')`"", $BridgePort, $Server, "http://127.0.0.1:$WebPort")
}

function Stop-TestServers {
  foreach ($proc in @($bridge, $website)) {
    if ($proc -and -not $proc.HasExited) { & taskkill /PID $proc.Id /T /F | Out-Null }
  }
}

$up = $false
for ($i = 0; $i -lt 30; $i++) {
  Start-Sleep -Seconds 1
  $ready = (Test-Port $WebPort) -and ($Offline -or (Test-Port $BridgePort))
  if ($ready) { $up = $true; break }
  if ($website.HasExited -or ($bridge -and $bridge.HasExited)) { break }
}
if (-not $up) {
  Stop-TestServers
  if ($bridge) { Show-Log "forwarder" }
  Show-Log "website"
  Stop-Launcher "Couldn't start the website$(if (-not $Offline) { ' and the forwarder' }) (details above). Take a screenshot of this window and send it to whoever shared OSRS TaskMaster with you."
}
if (-not $Offline) {
  # The website's calls go through the forwarder: make sure that reaches the real service.
  try {
    $viaBridge = Invoke-RestMethod -UseBasicParsing -Uri "http://127.0.0.1:$BridgePort/v1" -TimeoutSec 20
    if (-not $viaBridge.ok) { throw "no ok" }
  } catch {
    Stop-TestServers
    Show-Log "forwarder"
    Stop-Launcher "The forwarder started but can't reach the real service: $($_.Exception.Message)"
  }
}
Write-Ok "Website:           $WebUrl   (from this folder)"
if (-not $Offline) {
  Write-Ok "Upload service:    $Server   (the website reaches it through http://127.0.0.1:$BridgePort)"
  Write-Info "Logs: $Logs (the forwarder's holds no names or ids)"
  Write-Host ""
  Write-Host "   This uses the REAL upload service: what you upload is saved there." -ForegroundColor DarkYellow
  Write-Host "   'Delete my uploaded data' in the RuneLite panel removes it again." -ForegroundColor DarkYellow
  Write-Info "Links work on this PC only (127.0.0.1): the website comes from this folder, not the published site."
}

# ---- 3. What to do in RuneLite ---------------------------------------------------------------------------

Write-Step "In RuneLite, once you're logged in"
if ($Offline) {
  Write-Info "Open the OSRS TaskMaster panel, click 'Copy my profile', then paste it on the website (Ctrl+V)."
  Start-Process $WebUrl
} else {
  Write-Info "Nothing to set up: for this run the plugin uploads to the real service with Automatic upload on."
  Write-Info "(Your saved RuneLite settings aren't changed. 'Copy my profile' and paste still work too.)"
  Write-Info "Open the OSRS TaskMaster panel and click Open website. Your progress then uploads by itself as"
  Write-Info "you play, and 'Your next grinds' fills in once the website has been opened."
}

if ($NoRuneLite) {
  Write-Host ""
  try { Read-Host "Press Enter to stop the website$(if (-not $Offline) { ' and the forwarder' })" | Out-Null }
  finally { Stop-TestServers }
  exit 0
}

# ---- 4. RuneLite -----------------------------------------------------------------------------------------

try {
  # Only for this run of RuneLite: upload to the real service (unless it's down) and open the website above.
  $runArgs = @("-Pwebsite=$WebUrl")
  if (-not $Offline) { $runArgs = @("-PuploadServer=$Server") + $runArgs }
  $core = @{ NoBrowser = $true; GradleArgs = $runArgs }
  if (-not $Offline) { $core.AutoUploadTest = $true }
  & (Join-Path $PSScriptRoot "Start-TaskMaster.ps1") @core
} finally {
  Write-Step "RuneLite closed: stopping the website$(if (-not $Offline) { ' and the forwarder' })"
  Stop-TestServers
  Write-Ok "Stopped."
}
