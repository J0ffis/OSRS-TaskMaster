# Launches RuneLite in developer mode with the OSRS TaskMaster plugin side-loaded (runs `gradlew run`).
# For development. Testers use "Start TaskMaster.bat" instead, which also sets up Java and the login.
#
#   .\scripts\Start-RuneLiteDev.ps1          # as saved in RuneLite's settings (copy and paste, or the live service if you switched it on)
#   .\scripts\Start-RuneLiteDev.ps1 -Local   # this run uploads to Local Server.bat's service and opens its website
#   .\scripts\Start-RuneLiteDev.ps1 -Live    # this run uploads to the LIVE service (real data) with Automatic upload on
#
# -Local and -Live only apply to this run; saved settings aren't changed. For the website with -Live,
# run "Test Live Service.bat" (it starts RuneLite itself) or `.\scripts\Start-LiveTest.ps1 -NoRuneLite`
# first, and add -Website http://127.0.0.1:8790/ ; otherwise the panel opens the published website.
# Keep this file ASCII-only: Windows PowerShell 5.1 misreads other characters in scripts without a BOM.
param(
  [switch]$Local,
  [switch]$Live,
  [string]$Website = ""
)
$ErrorActionPreference = "Stop"
if ($Local -and $Live) { throw "Use -Local or -Live, not both." }
$Root = Split-Path -Parent $PSScriptRoot
$env:JAVA_HOME = Join-Path $env:LOCALAPPDATA "Programs\jdk17"

$gradleArgs = @()
if ($Local) {
  $gradleArgs += @("-PuploadServer=http://127.0.0.1:8789", "-Pwebsite=http://127.0.0.1:8790/")
} elseif ($Live) {
  $java = [IO.File]::ReadAllText((Join-Path $Root "plugin\src\main\java\com\osrstaskmaster\TaskMasterConfig.java"))
  $server = [regex]::Match($java, 'DEFAULT_UPLOAD_SERVER = "([^"]+)"').Groups[1].Value.TrimEnd("/")
  if (-not $server) { throw "Couldn't find DEFAULT_UPLOAD_SERVER in TaskMasterConfig.java." }
  Write-Host "This run uploads to the LIVE service ($server): what you upload is saved there." -ForegroundColor DarkYellow
  $gradleArgs += "-PuploadServer=$server"
  if ($Website) { $gradleArgs += "-Pwebsite=$Website" }
}

Push-Location (Join-Path $Root "plugin")
try { & .\gradlew.bat run @gradleArgs } finally { Pop-Location }
