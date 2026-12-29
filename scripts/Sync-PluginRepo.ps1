<#
.SYNOPSIS
  Keeps a standalone copy of the plugin (the plugin/ folder, with its history) in step with this
  project. That copy is what gets published as the RuneLite Plugin Hub repository.

.DESCRIPTION
  The Plugin Hub builds a plugin from its own repository, with the Gradle project at the root, so
  plugin/ is split out into a repository of its own. The split is repeatable: `git subtree split`
  gives the same commits for the same history, so running this again after more commits only adds
  the new ones on top (a fast-forward). Nothing is ever rewritten or pushed unless you say so.

    .\scripts\Sync-PluginRepo.ps1                  # create or update C:\Git\OSRS-TaskMaster-plugin
    .\scripts\Sync-PluginRepo.ps1 -Ref main        # split another commit or branch (default: HEAD)
    .\scripts\Sync-PluginRepo.ps1 -Push            # also push main to the plugin repository's remote

  What it does, in order:
    1. Splits plugin/ out of this project's history (a hidden ref, refs/split/plugin: no branch
       appears in this project).
    2. Creates the standalone repository next to this one (first run), or fast-forwards it.
       It stops if the standalone repository has commits of its own that this project doesn't
       (history has diverged) or if it has uncommitted changes.
    3. Prints the commit to put in the Plugin Hub entry, and the entry itself. The entry's warning
       is docs\plugin-hub-warning.txt of this project: one line, the text only. The script stops
       before doing anything if that file is missing, empty or longer than one line.
    4. With -Push: pushes main of the standalone repository to its remote (a plain push, never
       forced). Create the remote yourself first: see docs/plugin-hub.md.

  The standalone repository's own history IS plugin/'s history here, so make plugin changes in this
  project (on a branch, as usual) and run this again; don't commit in the standalone copy.
#>
param(
  # Where the standalone repository lives. Default: a folder next to this project.
  [string]$Target = '',
  # What to split: any commit, branch or tag of this project.
  [string]$Ref = 'HEAD',
  [switch]$Push,
  # The standalone repository's remote to push to with -Push.
  [string]$Remote = 'origin'
)

$ErrorActionPreference = 'Continue'   # git writes progress to stderr; failures are checked with $LASTEXITCODE
$Root = Split-Path -Parent $PSScriptRoot
if (-not $Target) { $Target = Join-Path (Split-Path -Parent $Root) 'OSRS-TaskMaster-plugin' }

function Find-Tool([string]$name, [string[]]$fallbacks) {
  $cmd = Get-Command $name -ErrorAction SilentlyContinue
  if ($cmd) { return $cmd.Source }
  foreach ($f in $fallbacks) { if (Test-Path $f) { return $f } }
  return $null
}
$git = Find-Tool 'git' @('C:\Program Files\Git\cmd\git.exe', (Join-Path $env:LOCALAPPDATA 'Atlassian\SourceTree\git_local\bin\git.exe'))
if (-not $git) { throw "Git wasn't found." }

function Step([string]$title) { Write-Host ''; Write-Host "== $title" -ForegroundColor Cyan }
function Fail([string]$message) { Write-Host ''; Write-Host "   $message" -ForegroundColor Red; exit 1 }
# Runs git in a folder and returns its output lines; stops the script if git fails.
function Git([string]$dir, [string[]]$gitArgs) {
  $out = & $git -C $dir @gitArgs
  if ($LASTEXITCODE -ne 0) { Fail ("git " + ($gitArgs -join ' ') + " failed in $dir") }
  return $out
}

# ---- 0. The Hub entry's warning (checked first, so nothing is changed when it's wrong) ---------
$warningFile = Join-Path $Root 'docs\plugin-hub-warning.txt'
if (-not (Test-Path -LiteralPath $warningFile -PathType Leaf)) { Fail "The Plugin Hub warning is missing: $warningFile" }
$warningLines = @(Get-Content -LiteralPath $warningFile -Encoding UTF8)
if (-not ($warningLines -join '').Trim()) { Fail "The Plugin Hub warning is empty: $warningFile" }
if ($warningLines.Count -ne 1) { Fail "The Plugin Hub warning must be one line, but has $($warningLines.Count): $warningFile" }
$warning = $warningLines[0].Trim()

# ---- 1. Split ---------------------------------------------------------------------------------
Step "Splitting plugin/ out of $Root ($Ref)"
$split = (Git $Root @('subtree', 'split', '--quiet', '--prefix=plugin', $Ref) | Select-Object -Last 1).Trim()
if ($split -notmatch '^[0-9a-f]{40}$') { Fail "git subtree split didn't give a commit ($split)." }
Git $Root @('update-ref', 'refs/split/plugin', $split) | Out-Null
Write-Host "   plugin/ at $Ref is commit $($split.Substring(0, 7)) in the split history"

# ---- 2. Create or update the standalone repository -------------------------------------------
Step "Standalone repository: $Target"
$created = $false
if (-not (Test-Path (Join-Path $Target '.git'))) {
  if ((Test-Path $Target) -and (Get-ChildItem $Target -Force | Select-Object -First 1)) { Fail "$Target exists and isn't a Git repository (and isn't empty)." }
  New-Item -ItemType Directory -Force -Path $Target | Out-Null
  Git $Target @('init') | Out-Null
  Git $Target @('symbolic-ref', 'HEAD', 'refs/heads/main') | Out-Null
  $created = $true
}
if (Git $Target @('status', '--porcelain')) { Fail "$Target has uncommitted changes. Commit or discard them first (changes belong in the main project, not here)." }

Git $Target @('fetch', $Root, 'refs/split/plugin') | Out-Null
$fetched = (Git $Target @('rev-parse', 'FETCH_HEAD')).Trim()
$hasCommits = $true
& $git -C $Target rev-parse --verify --quiet HEAD *> $null
if ($LASTEXITCODE -ne 0) { $hasCommits = $false }

if (-not $hasCommits) {
  Git $Target @('reset', '--hard', $fetched) | Out-Null
  Write-Host "   created from the split: $(Git $Target @('rev-list', '--count', 'HEAD')) commits" -ForegroundColor Green
} else {
  $head = (Git $Target @('rev-parse', 'HEAD')).Trim()
  if ($head -eq $fetched) {
    Write-Host '   already up to date' -ForegroundColor Green
  } else {
    & $git -C $Target merge-base --is-ancestor $head $fetched
    if ($LASTEXITCODE -ne 0) { Fail "The standalone repository has commits that aren't in this project's plugin/ history, so it can't be fast-forwarded. Look at it with: git -C `"$Target`" log --oneline main..refs/split/plugin" }
    Git $Target @('merge', '--ff-only', $fetched) | Out-Null
    Write-Host "   fast-forwarded to $($fetched.Substring(0, 7))" -ForegroundColor Green
  }
}
$tip = (Git $Target @('rev-parse', 'HEAD')).Trim()
$count = (Git $Target @('rev-list', '--count', 'HEAD')).Trim()
Write-Host "   main is at $($tip.Substring(0, 7)), $count commits"

# ---- 3. The Plugin Hub entry ------------------------------------------------------------------
Step 'Plugin Hub entry (plugins/osrs-taskmaster in a fork of runelite/plugin-hub)'
$url = 'https://github.com/J0ffis/osrs-taskmaster-plugin.git'
& $git -C $Target remote get-url $Remote *> $null
if ($LASTEXITCODE -eq 0) { $url = (Git $Target @('remote', 'get-url', $Remote)).Trim() }
Write-Host "   repository=$url"
Write-Host "   commit=$tip"
Write-Host "   warning=$warning"
Write-Host '   (the Hub reads the warning from this entry file only; its text is docs\plugin-hub-warning.txt)'

# ---- 4. Push (only when asked) ----------------------------------------------------------------
if ($Push) {
  Step "Pushing main to '$Remote'"
  & $git -C $Target remote get-url $Remote *> $null
  if ($LASTEXITCODE -ne 0) { Fail "The standalone repository has no remote called '$Remote'. Create the GitHub repository, then: git -C `"$Target`" remote add $Remote <url>" }
  Git $Target @('push', $Remote, 'main') | Out-Null
  Write-Host '   pushed' -ForegroundColor Green
} elseif ($created) {
  Write-Host ''
  Write-Host '   Created locally only. To publish: make an empty GitHub repository, then' -ForegroundColor Yellow
  Write-Host "     git -C `"$Target`" remote add origin <its URL>" -ForegroundColor Yellow
  Write-Host '     .\scripts\Sync-PluginRepo.ps1 -Push' -ForegroundColor Yellow
}
Write-Host ''
