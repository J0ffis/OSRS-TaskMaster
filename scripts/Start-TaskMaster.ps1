# Starts RuneLite (developer mode) with the OSRS TaskMaster plugin: sets up Java, explains the Jagex
# login, then runs the plugin. Not run by hand: "Start TaskMaster.bat" (Start-LiveTaskMaster.ps1,
# the real upload service) and "Local-TaskMaster Testing.bat" (Start-LocalTaskMaster.ps1, a local
# service and website) call this with the settings for that run.
#
# What it does, in order:
#   1. Finds Java 17 (or offers to download a private copy, checked against Adoptium's published
#      checksum; no admin rights, nothing installed system-wide).
#   2. Tells Jagex account users how to sign in (RuneLite's own Jagex auth panel), and flags an old
#      plain-text login file from earlier versions for deletion.
#   3. Opens the OSRS TaskMaster website in your browser (unless -NoBrowser: the callers above do their own).
#   4. Starts RuneLite with the plugin. Close RuneLite to stop.
# Keep this file ASCII-only: Windows PowerShell 5.1 misreads other characters in scripts without a BOM.

param(
  [switch]$NoBrowser,
  # Started by one of the two launchers with Automatic upload on: skip the copy-and-paste hint.
  [switch]$AutoUploadTest,
  # Also from the launchers: -P settings for this run of RuneLite (see plugin/build.gradle).
  [string[]]$GradleArgs = @()
)

$ErrorActionPreference = "Stop"
$Website = "https://tasks.taskmasterhq.app/"
$Root = Split-Path -Parent $PSScriptRoot
$PluginDir = Join-Path $Root "plugin"
$JdkDir = Join-Path $env:LOCALAPPDATA "Programs\jdk17"
$RuneLiteDir = Join-Path $env:USERPROFILE ".runelite"
$Credentials = Join-Path $RuneLiteDir "credentials.properties"

function Write-Step($text) { Write-Host ""; Write-Host "== $text" -ForegroundColor Yellow }
function Write-Ok($text) { Write-Host "   $text" -ForegroundColor Green }
function Write-Info($text) { Write-Host "   $text" }
function Read-YesNo($question) {
  $a = Read-Host "   $question [Y/n]"
  return ($a -eq "" -or $a -match "^(y|yes)$")
}
# A download is only unpacked if it matches the SHA-256 checksum its publisher lists for it.
function Assert-Checksum($file, $expected) {
  $actual = (Get-FileHash -Algorithm SHA256 -Path $file).Hash
  if ($actual -ne "$expected".Trim()) { throw "the download doesn't match its published SHA-256 checksum, so it wasn't used (expected $expected, got $actual)" }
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
Write-Host "  OSRS TaskMaster" -ForegroundColor Cyan
Write-Host "  ---------------" -ForegroundColor Cyan

# ---- 1. Java ---------------------------------------------------------------------------------

Write-Step "Checking for Java 17"

function Test-Jdk($dir) {
  if (-not $dir) { return $false }
  if (-not (Test-Path (Join-Path $dir "bin\javac.exe"))) { return $false }
  # Through cmd, so Java printing its version to stderr isn't treated as an error.
  $v = cmd /c "`"$(Join-Path $dir 'bin\java.exe')`" -version 2>&1" | Out-String
  return ($v -match 'version "(1[7-9]|[2-9]\d)')
}

$javaHome = $null
foreach ($candidate in @($JdkDir, $env:JAVA_HOME)) {
  if (Test-Jdk $candidate) { $javaHome = $candidate; break }
}

if (-not $javaHome) {
  Write-Info "Java 17 isn't set up for OSRS TaskMaster yet."
  Write-Info "It can download a private copy of Java (Eclipse Temurin 17, about 190 MB) into:"
  Write-Info "  $JdkDir"
  Write-Info "Nothing is installed system-wide and no admin rights are needed."
  if (-not (Read-YesNo "Download Java now?")) { Stop-Launcher "OSRS TaskMaster needs Java 17 to run. Start this again when you're ready." }

  $zip = Join-Path $env:TEMP "osrs-taskmaster-jdk17.zip"
  $unpack = Join-Path $env:TEMP "osrs-taskmaster-jdk17"
  try {
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    $ProgressPreference = "SilentlyContinue" # the progress bar makes downloads much slower
    # Adoptium's list of the newest Java 17 builds gives the zip's address and its checksum.
    # (In brackets: Windows PowerShell passes a JSON list down the pipe as one object otherwise.)
    $release = (Invoke-RestMethod -UseBasicParsing -Uri "https://api.adoptium.net/v3/assets/latest/17/hotspot?architecture=x64&image_type=jdk&os=windows&vendor=eclipse") |
      Select-Object -First 1
    $package = $release.binary.package
    if (-not $package.link -or -not $package.checksum) { throw "Adoptium's list has no Java 17 zip for Windows" }
    Write-Info "Downloading $($release.release_name)... (this can take a few minutes)"
    Invoke-WebRequest -UseBasicParsing -Uri $package.link -OutFile $zip
    Write-Info "Checking the download..."
    Assert-Checksum $zip $package.checksum
    Write-Info "Unpacking..."
    if (Test-Path $unpack) { Remove-Item $unpack -Recurse -Force }
    Expand-Archive -Path $zip -DestinationPath $unpack -Force
    $inner = Get-ChildItem $unpack -Directory | Select-Object -First 1
    New-Item -ItemType Directory -Force (Split-Path -Parent $JdkDir) | Out-Null
    if (Test-Path $JdkDir) { Remove-Item $JdkDir -Recurse -Force }
    Move-Item $inner.FullName $JdkDir
  } catch {
    Stop-Launcher "Couldn't download Java: $($_.Exception.Message)"
  } finally {
    Remove-Item $zip -Force -ErrorAction SilentlyContinue
    Remove-Item $unpack -Recurse -Force -ErrorAction SilentlyContinue
  }
  if (-not (Test-Jdk $JdkDir)) { Stop-Launcher "Java was downloaded but doesn't run. Delete $JdkDir and try again." }
  $javaHome = $JdkDir
}
Write-Ok "Using Java from $javaHome"
$env:JAVA_HOME = $javaHome

# ---- 2. Jagex account login --------------------------------------------------------------------

Write-Step "Jagex account login"

# RuneLite's developer-mode client signs in with a Jagex account itself (the Jagex auth panel), so
# there's nothing to set up here. An older version of these steps saved the login in plain text.
if (Test-Path $Credentials) {
  Write-Host "   An old saved login file was found: $Credentials" -ForegroundColor DarkYellow
  Write-Info "It's not needed any more and holds your login in plain text. RuneLite recommends"
  Write-Info "deleting it: double-click 'Forget TaskMaster login.bat' (or delete the file)."
}
Write-Info "Jagex account? In RuneLite, click the 'Jagex Accounts' icon on the right-hand sidebar, choose"
Write-Info "'Add Jagex Account' (first time only), pick your character, then click 'Play Now'."
Write-Info "Email and password accounts just log in as usual."

# ---- 3. Website ------------------------------------------------------------------------------------

if (-not $NoBrowser) {
  Write-Step "Opening the website"
  Write-Info $Website
  Start-Process $Website
}

# ---- 4. RuneLite -----------------------------------------------------------------------------------

Write-Step "Starting RuneLite with OSRS TaskMaster"
Write-Info "The first start downloads RuneLite and can take a few minutes. Later starts are quicker."
if ($AutoUploadTest) {
  Write-Info "When you're in game: open the OSRS TaskMaster panel and click Open website."
  Write-Info "Your progress uploads by itself from then on (milestones within about 10 minutes, routine progress within about 30)."
} else {
  Write-Info "When you're in game: open the OSRS TaskMaster panel on the right-hand sidebar,"
  Write-Info "click 'Copy my profile', then paste it on the website (Ctrl+V)."
}
Write-Info "Close RuneLite when you're done; this window closes with it."
Write-Host ""

Push-Location $PluginDir
try {
  & .\gradlew.bat run --console=plain -q @GradleArgs
  $code = $LASTEXITCODE
} finally {
  Pop-Location
}
if ($code -ne 0) { Stop-Launcher "RuneLite stopped with an error (code $code). Scroll up for details." }
