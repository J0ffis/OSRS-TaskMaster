# Try the full build from this folder (its website and its plugin) against the LIVE upload service.
# Run it by double-clicking "Test Live Service.bat" in the project folder.
#
# What it does, in order:
#   1. Checks the live upload service answers (the address is DEFAULT_UPLOAD_SERVER in the plugin).
#   2. Starts this folder's website on http://127.0.0.1:8790/ and a small forwarder on
#      http://127.0.0.1:8789 (scripts\live-bridge.mjs) that passes the website's calls on to the live
#      service: the live service only lets the published website call it from a browser. Both run in
#      the background while this window is open.
#   3. Starts RuneLite with the plugin (same steps as Start TaskMaster.bat: Java, Jagex login), set
#      for this run only to upload to the LIVE service with Automatic upload on and to open the
#      website above. Your saved RuneLite settings aren't changed.
#   4. When RuneLite closes, stops the website and the forwarder.
#
# This is the real service: what you upload is saved there. "Delete my uploaded data" in the
# panel removes it. For a local copy of the service on this PC (nothing leaves it), use
# "Test Auto-Upload.bat" instead.
#
#   -NoRuneLite   only start the website and the forwarder (e.g. RuneLite is already running)
#
# Needs Node.js 20+ (a private copy is offered the first time, the same one Test Auto-Upload.bat uses).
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
Write-Host "  OSRS TaskMaster: full build against the LIVE upload service" -ForegroundColor Cyan
Write-Host "  ------------------------------------------------------------" -ForegroundColor Cyan

# ---- 1. The live service ----------------------------------------------------------------------------

Write-Step "Checking the live upload service"
$java = [IO.File]::ReadAllText($JavaFile)
$Server = [regex]::Match($java, 'DEFAULT_UPLOAD_SERVER = "([^"]+)"').Groups[1].Value.TrimEnd("/")
if (-not $Server) { Stop-Launcher "Couldn't find DEFAULT_UPLOAD_SERVER in $JavaFile." }
try {
  $answer = Invoke-RestMethod -UseBasicParsing -Uri "$Server/v1" -TimeoutSec 20
  if (-not $answer.ok) { throw "it answered, but not with ok" }
} catch {
  Stop-Launcher "The live upload service at $Server didn't answer: $($_.Exception.Message)"
}
Write-Ok "$Server answers."

# ---- 2. Node.js, the website and the forwarder --------------------------------------------------------

Write-Step "Starting the website and the forwarder"
$NodeDir = Join-Path $env:LOCALAPPDATA "Programs\node"
$node = $null
foreach ($candidate in @((Join-Path $NodeDir "node.exe"), (Get-Command node -ErrorAction SilentlyContinue).Source)) {
  if (Test-Node $candidate) { $node = $candidate; break }
}
if (-not $node) {
  # The same private, checksum-checked Node.js download Test Auto-Upload.bat offers (it asks first).
  & (Join-Path $PSScriptRoot "Start-AutoUploadTest.ps1") -NodeOnly
  foreach ($candidate in @((Join-Path $NodeDir "node.exe"), (Get-Command node -ErrorAction SilentlyContinue).Source)) {
    if (Test-Node $candidate) { $node = $candidate; break }
  }
  if (-not $node) { Stop-Launcher "Node.js 20 or newer wasn't found. Install it from https://nodejs.org/, then start this again." }
}
Write-Info "Using Node.js from $node"
foreach ($p in @($BridgePort, $WebPort)) {
  if (Test-Port $p) { Stop-Launcher "Port $p is already in use. Close any other OSRS TaskMaster test window (Test Auto-Upload.bat or Local Server.bat) and start this again." }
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
$bridge = Start-Background "forwarder" @("`"$(Join-Path $PSScriptRoot 'live-bridge.mjs')`"", $BridgePort, $Server, "http://127.0.0.1:$WebPort")

function Stop-TestServers {
  foreach ($proc in @($bridge, $website)) {
    if ($proc -and -not $proc.HasExited) { & taskkill /PID $proc.Id /T /F | Out-Null }
  }
}

$up = $false
for ($i = 0; $i -lt 30; $i++) {
  Start-Sleep -Seconds 1
  if ((Test-Port $BridgePort) -and (Test-Port $WebPort)) { $up = $true; break }
  if ($bridge.HasExited -or $website.HasExited) { break }
}
if (-not $up) {
  Stop-TestServers
  Show-Log "forwarder"
  Show-Log "website"
  Stop-Launcher "Couldn't start the website and the forwarder (details above). Take a screenshot of this window and send it to whoever shared OSRS TaskMaster with you."
}
# The website's calls go through the forwarder: make sure that reaches the live service.
try {
  $viaBridge = Invoke-RestMethod -UseBasicParsing -Uri "http://127.0.0.1:$BridgePort/v1" -TimeoutSec 20
  if (-not $viaBridge.ok) { throw "no ok" }
} catch {
  Stop-TestServers
  Show-Log "forwarder"
  Stop-Launcher "The forwarder started but can't reach the live service: $($_.Exception.Message)"
}
Write-Ok "Website:           $WebUrl   (from this folder)"
Write-Ok "Live service:      $Server   (the website reaches it through http://127.0.0.1:$BridgePort)"
Write-Info "Logs: $Logs (the forwarder's holds no names or ids)"
Write-Host ""
Write-Host "   This uses the REAL upload service: what you upload is saved there." -ForegroundColor DarkYellow
Write-Host "   'Delete my uploaded data' in the RuneLite panel removes it again." -ForegroundColor DarkYellow
Write-Info "Links work on this PC only (127.0.0.1). The published website only has this build once it's"
Write-Info "pushed, so a link opened there may not match what you see here."

# ---- 3. What to do in RuneLite ---------------------------------------------------------------------------

Write-Step "In RuneLite, once you're logged in"
Write-Info "Nothing to set up: for this run the plugin uploads to the live service with Automatic upload on."
Write-Info "(Your saved RuneLite settings aren't changed.)"
Write-Info "Open the OSRS TaskMaster panel and click Open website. Your progress then uploads by itself as"
Write-Info "you play, and 'Your next grinds' fills in once the website has been opened."

if ($NoRuneLite) {
  Write-Host ""
  try { Read-Host "Press Enter to stop the website and the forwarder" | Out-Null }
  finally { Stop-TestServers }
  exit 0
}

# ---- 4. RuneLite -----------------------------------------------------------------------------------------

try {
  # Only for this run of RuneLite: upload to the live service and open the website above.
  & (Join-Path $PSScriptRoot "Start-TaskMaster.ps1") -NoBrowser -AutoUploadTest `
    -GradleArgs @("-PuploadServer=$Server", "-Pwebsite=$WebUrl")
} finally {
  Write-Step "RuneLite closed: stopping the website and the forwarder"
  Stop-TestServers
  Write-Ok "Stopped."
}
