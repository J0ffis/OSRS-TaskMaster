@echo off
rem Double-click to start the full build from this folder (its website and its plugin) against the
rem real upload service: RuneLite starts with Automatic upload on for this run only, and what you
rem upload is saved there. Closing RuneLite stops everything. Copy and paste works too.
rem (Local-TaskMaster Testing.bat does the same against a local copy of the service instead.)
title OSRS TaskMaster
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\Start-LiveTaskMaster.ps1" %*
if errorlevel 1 if not errorlevel 2 (
  echo.
  echo Something went wrong before the launcher could start. Take a screenshot of this window
  echo and send it to whoever shared OSRS TaskMaster with you.
  pause
)
