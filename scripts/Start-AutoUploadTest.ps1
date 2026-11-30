# Try Automatic upload on this PC: a local upload service, the website and RuneLite with the plugin,
# all from this folder. Nothing is sent anywhere else; uploads go into a local database in
# sync\.wrangler (ignored by Git). No Cloudflare account is needed.
# Run it by double-clicking "Test Auto-Upload.bat" in the project folder.
#
# What it does, in order:
#   1. Finds Node.js (or offers to download a private copy, like Java: checked against its
#      published checksum, no admin rights, nothing installed system-wide) and, the first time,
#      installs the upload service's tools (about 50 MB).
#   2. Prepares the local database (safe to repeat; existing test data is kept).
#   3. Starts the upload service on http://127.0.0.1:8789 and the website on http://127.0.0.1:8790
#      in the background (their output goes to sync\.wrangler\logs; closing this window stops them).
#   4. Starts RuneLite with the plugin (same steps as Start TaskMaster.bat: Java, Jagex login),
#      set for this run only to upload to the local service and open the local website. Your saved
#      RuneLite settings aren't changed, so Start TaskMaster.bat works as before.
#   5. When RuneLite closes, stops the service and the website.
#
#   -Reset      start with an empty local database (deletes the test uploads)
#   -NoRuneLite only start the service and website (e.g. RuneLite is already running)
#   -NodeOnly   only make sure Node.js is set up (offering the download if needed), then stop:
#               Start-LiveTest.ps1 uses this so there is one Node.js download, with one checksum check
# Keep this file ASCII-only: Windows PowerShell 5.1 misreads other characters in scripts without a BOM.

param(
  [switch]$Reset,
  [switch]$NoRuneLite,
  [switch]$NodeOnly
)

$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $PSScriptRoot
$Sync = Join-Path $Root "sync"
$State = Join-Path $Sync ".wrangler\state"
$ServicePort = 8789
$WebPort = 8790
$ServiceUrl = "http://127.0.0.1:$ServicePort"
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
function Read-YesNo($question) {
  $a = Read-Host "   $question [Y/n]"
  return ($a -eq "" -or $a -match "^(y|yes)$")
}
# A download is only unpacked if it matches the SHA-256 checksum its publisher lists for it.
function Assert-Checksum($file, $expected) {
  $actual = (Get-FileHash -Algorithm SHA256 -Path $file).Hash
  if ($actual -ne "$expected".Trim()) { throw "the download doesn't match its published SHA-256 checksum, so it wasn't used (expected $expected, got $actual)" }
}
function Test-Port($port) {
  try { $c = New-Object Net.Sockets.TcpClient; $c.Connect("127.0.0.1", $port); $c.Close(); return $true } catch { return $false }
}

if (-not $NodeOnly) {
  Write-Host ""
  Write-Host "  OSRS TaskMaster: Automatic upload test (on this PC only)" -ForegroundColor Cyan
  Write-Host "  --------------------------------------------------------" -ForegroundColor Cyan
}

# ---- 1. Node.js and the service's tools ------------------------------------------------------

Write-Step "Checking for Node.js"
# The upload service's tools (wrangler 4) need Node.js 20 or newer.
function Test-Node($exe) {
  if (-not $exe -or -not (Test-Path $exe)) { return $false }
  $v = (& $exe --version 2>$null) -join ""
  return ($v -match '^v(\d+)\.' -and [int]$Matches[1] -ge 20)
}
$NodeDir = Join-Path $env:LOCALAPPDATA "Programs\node"
$node = $null
foreach ($candidate in @((Join-Path $NodeDir "node.exe"), (Get-Command node -ErrorAction SilentlyContinue).Source)) {
  if (Test-Node $candidate) { $node = $candidate; break }
}
if (-not $node) {
  Write-Info "The local upload service needs Node.js, which isn't set up yet."
  Write-Info "It can download a private copy (the current LTS release, about 35 MB) into:"
  Write-Info "  $NodeDir"
  Write-Info "Nothing is installed system-wide and no admin rights are needed."
  if (-not (Read-YesNo "Download Node.js now?")) { Stop-Launcher "Automatic upload testing needs Node.js. Start this again when you're ready." }
  $zip = Join-Path $env:TEMP "osrs-taskmaster-node.zip"
  $unpack = Join-Path $env:TEMP "osrs-taskmaster-node"
  try {
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    $ProgressPreference = "SilentlyContinue" # the progress bar makes downloads much slower
    $release = (Invoke-RestMethod -UseBasicParsing -Uri "https://nodejs.org/dist/index.json") |
      Where-Object { $_.lts -and $_.files -contains "win-x64-zip" } | Select-Object -First 1
    if (-not $release) { throw "couldn't find the current Node.js LTS release" }
    $ver = $release.version
    $file = "node-$ver-win-x64.zip"
    # Each Node.js release lists its files' checksums in SHASUMS256.txt ("<sha256>  <file>").
    $sums = Invoke-RestMethod -UseBasicParsing -Uri "https://nodejs.org/dist/$ver/SHASUMS256.txt"
    $sum = [regex]::Match("$sums", "(?m)^([0-9a-f]{64})\s+$([regex]::Escape($file))\s*$")
    if (-not $sum.Success) { throw "Node.js lists no checksum for $file" }
    Write-Info "Downloading Node.js $ver..."
    Invoke-WebRequest -UseBasicParsing -Uri "https://nodejs.org/dist/$ver/$file" -OutFile $zip
    Write-Info "Checking the download..."
    Assert-Checksum $zip $sum.Groups[1].Value
    Write-Info "Unpacking..."
    if (Test-Path $unpack) { Remove-Item $unpack -Recurse -Force }
    Expand-Archive -Path $zip -DestinationPath $unpack -Force
    $inner = Get-ChildItem $unpack -Directory | Select-Object -First 1
    New-Item -ItemType Directory -Force (Split-Path -Parent $NodeDir) | Out-Null
    if (Test-Path $NodeDir) { Remove-Item $NodeDir -Recurse -Force }
    Move-Item $inner.FullName $NodeDir
  } catch {
    Stop-Launcher "Couldn't download Node.js: $($_.Exception.Message)"
  } finally {
    Remove-Item $zip -Force -ErrorAction SilentlyContinue
    Remove-Item $unpack -Recurse -Force -ErrorAction SilentlyContinue
  }
  $node = Join-Path $NodeDir "node.exe"
  if (-not (Test-Node $node)) { Stop-Launcher "Node.js was downloaded but doesn't run. Delete $NodeDir and try again." }
}
$npm = Join-Path (Split-Path $node) "npm.cmd"
$env:PATH = "$(Split-Path $node);$env:PATH"
Write-Ok "Using Node.js from $node"
if ($NodeOnly) { exit 0 }

$wrangler = Join-Path $Sync "node_modules\wrangler\bin\wrangler.js"
if (-not (Test-Path $wrangler)) {
  Write-Info "First run: installing the upload service's tools (Cloudflare's wrangler, from npm)."
  Push-Location $Sync
  # Errors only: npm's notices here (a deprecated sub-dependency of wrangler, install-script
  # approvals) aren't actionable. esbuild and workerd's setup scripts are approved, pinned to
  # their exact versions, in sync\package.json ("allowScripts").
  try { & $npm ci --no-audit --no-fund --no-update-notifier --loglevel=error } finally { Pop-Location }
  if (-not (Test-Path $wrangler)) { Stop-Launcher "Installing the upload service's tools failed. Scroll up for details." }
}
Write-Ok "Upload service tools are ready."

# ---- 2. Local database ----------------------------------------------------------------------------

Write-Step "Preparing the local database"
if ($Reset -and (Test-Path $State)) {
  Remove-Item -Recurse -Force $State
  Write-Info "Cleared the previous test uploads."
}
Push-Location $Sync
try {
  & $node $wrangler d1 execute taskmaster --local --persist-to $State --file=schema.sql | Out-Null
} finally { Pop-Location }
if ($LASTEXITCODE -ne 0) { Stop-Launcher "Couldn't prepare the local database." }
Write-Ok "Local database: $State"

# ---- 3. Service and website ------------------------------------------------------------------------

Write-Step "Starting the upload service and the website"
foreach ($p in @($ServicePort, $WebPort)) {
  if (Test-Port $p) { Stop-Launcher "Port $p is already in use. Close any other OSRS TaskMaster test window (or whatever uses that port) and start this again." }
}
# In the background, sharing this window (so closing it stops them too), with their output in log
# files: if either fails, the end of its log is shown here. Their input is an empty file, so
# neither can take keys typed into this window (wrangler reads keys for shortcuts otherwise).
$Logs = Join-Path $Sync ".wrangler\logs"
New-Item -ItemType Directory -Force $Logs | Out-Null
$NoInput = Join-Path $Logs "no-input.txt"
Set-Content -Path $NoInput -Value "" -Encoding Ascii
function Start-Background($name, $dir, $arguments) {
  Start-Process -PassThru -NoNewWindow -WorkingDirectory $dir -FilePath $node -ArgumentList $arguments `
    -RedirectStandardInput $NoInput `
    -RedirectStandardOutput (Join-Path $Logs "$name.log") -RedirectStandardError (Join-Path $Logs "$name-errors.log")
}
# --ip 127.0.0.1: on Windows "localhost" can mean the IPv6 address only, and the plugin, the
# website and the checks below all use 127.0.0.1.
# --var: the websites that may use this local service. wrangler.toml lists only the live website
# (it's what gets deployed); this adds the local ones. Same list as the "dev" script in
# sync\package.json (sync\test\config.test.mjs checks they match).
$Origins = "https://tasks.taskmasterhq.app,https://j0ffis.github.io,http://127.0.0.1:8787,http://localhost:8787,http://127.0.0.1:8790"
$service = Start-Background "upload-service" $Sync @("`"$wrangler`"", "dev", "--ip", "127.0.0.1", "--port", $ServicePort,
  "--local", "--persist-to", "`"$State`"", "--var", "ALLOWED_ORIGINS:$Origins", "--show-interactive-dev-session=false")
$website = Start-Background "website" $Root @("`"$(Join-Path $PSScriptRoot 'serve-website.mjs')`"", $WebPort)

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

Write-Info "Starting... (the first time can take a minute)"
$up = $false
for ($i = 0; $i -lt 120; $i++) {
  Start-Sleep -Seconds 1
  if ((Test-Port $ServicePort) -and (Test-Port $WebPort)) { $up = $true; break }
  if ($service.HasExited -or $website.HasExited) { break }
}
if (-not $up) {
  foreach ($proc in @($service, $website)) { if ($proc -and -not $proc.HasExited) { & taskkill /PID $proc.Id /T /F | Out-Null } }
  if (-not (Test-Port $ServicePort)) { Write-Host ""; Write-Host "   The upload service didn't start." -ForegroundColor Red; Show-Log "upload-service" }
  if (-not (Test-Port $WebPort)) { Write-Host ""; Write-Host "   The website didn't start." -ForegroundColor Red; Show-Log "website" }
  Stop-Launcher "Couldn't start the test servers (details above). Take a screenshot of this window and send it to whoever shared OSRS TaskMaster with you."
}
Write-Ok "Upload service: $ServiceUrl"
Write-Ok "Website:        $WebUrl"
Write-Info "Both run in the background while this window is open. Their logs: $Logs"
Write-Info "Links only work on this PC (127.0.0.1). To check a share link as a visitor, open it in"
Write-Info "a private window, or use 'See it as others do' on your own page."

function Stop-TestServers {
  foreach ($proc in @($service, $website)) {
    if ($proc -and -not $proc.HasExited) { & taskkill /PID $proc.Id /T /F | Out-Null }
  }
}

# ---- 4. What to do in RuneLite --------------------------------------------------------------------

Write-Step "In RuneLite, once you're logged in"
Write-Info "Nothing to set up: for this run the plugin uploads to the local service with Automatic"
Write-Info "upload on. (Your saved RuneLite settings aren't changed.)"
Write-Info "Open the OSRS TaskMaster panel on the sidebar and click Open website. Your progress then"
Write-Info "uploads by itself as you play; 'Your next grinds' fills in once the website has been opened"
Write-Info "(click Sync in the panel to update it; Refresh shows more)."
Write-Host ""
Write-Info "Worth trying: Copy share link (open it in another browser: view only), goals, Not for me,"
Write-Info "Make it a goal from the panel, Reset my links (your old link stops working), and"
Write-Info "Delete my uploaded data."

# ---- 5. RuneLite --------------------------------------------------------------------------------------

if ($NoRuneLite) {
  Write-Host ""
  try { Read-Host "Press Enter to stop the upload service and the website" | Out-Null }
  finally { Stop-TestServers }
  exit 0
}

try {
  # Only for this run of RuneLite: upload to the local service and open the local website.
  & (Join-Path $PSScriptRoot "Start-TaskMaster.ps1") -NoBrowser -AutoUploadTest `
    -GradleArgs @("-PuploadServer=$ServiceUrl", "-Pwebsite=$WebUrl")
} finally {
  Write-Step "RuneLite closed: stopping the upload service and the website"
  Stop-TestServers
  Write-Ok "Stopped. Your test uploads stay in $State (start with -Reset to clear them)."
}
