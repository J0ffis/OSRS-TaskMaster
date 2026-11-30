# OSRS TaskMaster launcher: the dev RuneLite client with this folder's plugin, uploading to the REAL
# upload service and opening the published website. Run it by double-clicking "Start TaskMaster.bat"
# in the project folder.
#
# What it does, in order:
#   1. Checks the real upload service answers (the address is DEFAULT_UPLOAD_SERVER in the plugin).
#      If it doesn't, it offers to carry on without Automatic upload (copy and paste still works).
#   2. Starts RuneLite with the plugin (Start-TaskMaster.ps1: Java, Jagex login), set for this run
#      only to upload to the real service with Automatic upload on. Your saved RuneLite settings
#      aren't changed. The panel's Open website button opens the published website
#      (DEFAULT_WEBSITE in the plugin), so links you copy work for other people too.
#
# This is the real service: what you upload is saved there. "Delete my uploaded data" in the panel
# removes it. For a copy of the service on this PC (nothing leaves it), use
# "Local-TaskMaster Testing.bat" instead. Needs Java only (offered the first time); no Node.js.
# Keep this file ASCII-only: Windows PowerShell 5.1 misreads other characters in scripts without a BOM.

param()

$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $PSScriptRoot
$JavaFile = Join-Path $Root "plugin\src\main\java\com\osrstaskmaster\TaskMasterConfig.java"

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

Write-Host ""
Write-Host "  OSRS TaskMaster: against the real upload service" -ForegroundColor Cyan
Write-Host "  ------------------------------------------------" -ForegroundColor Cyan

# ---- 1. The real service ----------------------------------------------------------------------------

Write-Step "Checking the real upload service"
$java = [IO.File]::ReadAllText($JavaFile)
$Server = [regex]::Match($java, 'DEFAULT_UPLOAD_SERVER = "([^"]+)"').Groups[1].Value.TrimEnd("/")
$Website = [regex]::Match($java, 'DEFAULT_WEBSITE = "([^"]+)"').Groups[1].Value
if (-not $Server -or -not $Website) { Stop-Launcher "Couldn't find DEFAULT_UPLOAD_SERVER and DEFAULT_WEBSITE in $JavaFile." }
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

# ---- 2. RuneLite -----------------------------------------------------------------------------------------

if (-not $Offline) {
  Write-Host ""
  Write-Host "   This uses the REAL upload service: what you upload is saved there." -ForegroundColor DarkYellow
  Write-Host "   'Delete my uploaded data' in the RuneLite panel removes it again." -ForegroundColor DarkYellow
  Write-Info "Website: $Website"
}

# Only for this run of RuneLite: upload to the real service (unless it's down). The website is the
# plugin's own default, the published one. Online, the browser opens when you click Open website;
# offline, it opens now (the paste hint comes from Start-TaskMaster.ps1).
$core = @{}
if (-not $Offline) {
  $core.NoBrowser = $true
  $core.AutoUploadTest = $true
  $core.GradleArgs = @("-PuploadServer=$Server")
}
& (Join-Path $PSScriptRoot "Start-TaskMaster.ps1") @core
