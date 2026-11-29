<#
  Exports the game icons the website shows into web/icons/game, from the OSRS game cache that
  RuneLite keeps on this PC. Nothing is downloaded from the internet except, on the first run,
  RuneLite's cache-reading library (from repo.runelite.net, like the plugin's own build).

    .\scripts\Update-GameIcons.ps1                 # reads %USERPROFILE%\.runelite\jagexcache\oldschool\LIVE
    .\scripts\Update-GameIcons.ps1 -Cache <dir>    # another copy of the cache

  Run it by hand after a game update that adds collection log items or changes icons, then
  commit web/icons/game. The website only ever loads these local copies.

  What's exported: the PvP skull, skill icons, category icons (quests, diaries, collection
  log), combat achievement tier swords, and an icon for every collection log item listed in
  tests/fixtures/game-names.json (refresh that first with `npm run game-names` when the game
  adds items). Game images (c) Jagex Ltd., used for this free, non-commercial fan tool.
#>
param(
  [string]$Cache = (Join-Path $env:USERPROFILE '.runelite\jagexcache\oldschool\LIVE')
)
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent

if (-not (Test-Path (Join-Path $Cache 'main_file_cache.dat2'))) {
  throw "No game cache found in $Cache. Start RuneLite once (it downloads the cache), or pass -Cache."
}

# The same private Java 17 the other scripts use, if there's no JAVA_HOME.
if (-not $env:JAVA_HOME) {
  $jdk = Join-Path $env:LOCALAPPDATA 'Programs\jdk17'
  if (Test-Path (Join-Path $jdk 'bin\java.exe')) { $env:JAVA_HOME = $jdk }
}

$out = Join-Path $root 'web\icons\game'
$items = Join-Path $root 'tests\fixtures\game-names.json'
$gradlew = Join-Path $root 'plugin\gradlew.bat'
$project = Join-Path $root 'tools\game-icons'

# Export into a new, empty folder (so icons the game removed don't linger), and only swap it in
# for web\icons\game once the export has worked: a failed export leaves the icons as they were.
# The folder is in the icon tool's build output (ignored by Git), on the same drive as web\, so
# the swap is two quick renames.
$work = Join-Path $project 'build\icon-export'
$new = Join-Path $work 'game'
$old = Join-Path $work 'previous'
if (Test-Path $work) { Remove-Item -Recurse -Force $work }
New-Item -ItemType Directory -Force $new | Out-Null

& $gradlew -p $project run --console=plain -q --args="--cache `"$Cache`" --out `"$new`" --items `"$items`""
$code = $LASTEXITCODE
$count = @(Get-ChildItem (Join-Path $new 'items') -Filter *.png -ErrorAction SilentlyContinue).Count
if ($code -ne 0 -or $count -eq 0 -or -not (Test-Path (Join-Path $new 'index.json'))) {
  Remove-Item -Recurse -Force $work
  if ($code -ne 0) { throw "Exporting icons failed (exit code $code). web\icons\game wasn't changed." }
  throw "The export made no item icons or no index.json. web\icons\game wasn't changed."
}

# [IO.Directory]::Move is one rename: it moves the whole folder or nothing. (Move-Item can move
# some files and then stop at one that's open, e.g. in an editor or a local web server.)
try {
  if (Test-Path $out) { [IO.Directory]::Move($out, $old) }
  [IO.Directory]::Move($new, $out)
} catch {
  if ((Test-Path $old) -and -not (Test-Path $out)) { [IO.Directory]::Move($old, $out) }
  Remove-Item -Recurse -Force $work -ErrorAction SilentlyContinue
  $why = if ($_.Exception.InnerException) { $_.Exception.InnerException.Message } else { $_.Exception.Message }
  throw "Couldn't put the new icons in place: $why Close anything that has a file in web\icons\game open and run this again. web\icons\game wasn't changed."
}
Remove-Item -Recurse -Force $work

$size = [math]::Round(((Get-ChildItem $out -Recurse -File | Measure-Object Length -Sum).Sum) / 1KB)
Write-Host "web\icons\game now holds $count item icons plus sprites ($size KB in all)."
