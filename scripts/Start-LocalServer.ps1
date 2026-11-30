# Serves the website (the web/ folder) on this PC for development, as plain files the way GitHub
# Pages does. Paste a profile there, or open an upload link if the local upload service is
# running (Local-TaskMaster Testing.bat -NoRuneLite, or `npm run dev` in sync/). Ctrl+C stops it.
#
#   .\scripts\Start-LocalServer.ps1              # http://127.0.0.1:8787/
#   .\scripts\Start-LocalServer.ps1 -Port 8788   # another port, e.g. if 8787 is in use
#                                                # (the local upload service only accepts pages
#                                                # from 8787 and 8790, so upload links won't load)
#
# It used to run server/Server.java, which the plugin sent profiles to; Automatic upload replaced
# that. Needs Node.js (the same private copy Local-TaskMaster Testing.bat uses, or one on PATH).
# Keep this file ASCII-only: Windows PowerShell 5.1 misreads other characters in scripts without a BOM.
param(
  [int]$Port = 8787
)
$ErrorActionPreference = "Stop"
$node = Join-Path $env:LOCALAPPDATA "Programs\node\node.exe"
if (-not (Test-Path $node)) { $node = (Get-Command node -ErrorAction SilentlyContinue).Source }
if (-not $node) { throw "Node.js wasn't found. Install it from https://nodejs.org/, or run Local-TaskMaster Testing.bat once (it can download a private copy)." }
& $node (Join-Path $PSScriptRoot "serve-website.mjs") $Port
