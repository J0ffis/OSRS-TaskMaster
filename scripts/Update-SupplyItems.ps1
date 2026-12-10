<#
  Regenerates the plugin's list of countable bank items (SupplyItems.java) from SUPPLY_ITEMS in
  web/knowledge-base.js, after checking every name is a real item in the OSRS game cache that
  RuneLite keeps on this PC. Nothing is downloaded except, the first run, RuneLite's
  cache-reading library (as in Update-GameIcons.ps1).

    .\scripts\Update-SupplyItems.ps1                 # reads %USERPROFILE%\.runelite\jagexcache\oldschool\LIVE
    .\scripts\Update-SupplyItems.ps1 -Cache <dir>    # another copy of the cache
    .\scripts\Update-SupplyItems.ps1 -SkipCheck      # write the file without the cache check

  Run it whenever SUPPLY_ITEMS changes, then commit SupplyItems.java.
#>
param(
  [string]$Cache = (Join-Path $env:USERPROFILE '.runelite\jagexcache\oldschool\LIVE'),
  [switch]$SkipCheck
)
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent

$node = Join-Path $env:LOCALAPPDATA 'Programs\node'
if (Test-Path $node) { $env:Path = "$node;$env:Path" }
$script = Join-Path $root 'scripts\make-supply-items.mjs'

if ($SkipCheck) {
  & node $script
  if ($LASTEXITCODE -ne 0) { throw 'make-supply-items failed.' }
  return
}
if (-not (Test-Path (Join-Path $Cache 'main_file_cache.dat2'))) {
  throw "No game cache found in $Cache. Start RuneLite once (it downloads the cache), pass -Cache, or use -SkipCheck."
}
if (-not $env:JAVA_HOME) {
  $jdk = Join-Path $env:LOCALAPPDATA 'Programs\jdk17'
  if (Test-Path (Join-Path $jdk 'bin\java.exe')) { $env:JAVA_HOME = $jdk }
}
$names = Join-Path ([IO.Path]::GetTempPath()) 'taskmaster-item-names.json'
$gradlew = Join-Path $root 'plugin\gradlew.bat'
& $gradlew -p (Join-Path $root 'tools\game-icons') dumpItemNames --console=plain -q --args="--cache `"$Cache`" --out `"$names`""
if ($LASTEXITCODE -ne 0) { throw 'Reading the game cache failed.' }
try {
  & node $script --names $names
  if ($LASTEXITCODE -ne 0) { throw 'make-supply-items failed.' }
} finally {
  Remove-Item $names -ErrorAction SilentlyContinue
}
