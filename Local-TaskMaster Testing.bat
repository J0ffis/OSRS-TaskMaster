@echo off
rem Double-click to run everything on this PC only: a local upload service with its own database,
rem the website from this folder, and RuneLite with the plugin uploading to that local service
rem (Automatic upload on for this run). Nothing leaves this PC. Closing RuneLite stops everything.
rem Add -NoRuneLite to start only the local service and website. Start TaskMaster.bat is the
rem same thing against the real upload service.
title OSRS TaskMaster - local testing
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\Start-LocalTaskMaster.ps1" %*
if errorlevel 1 if not errorlevel 2 (
  echo.
  echo Something went wrong before the launcher could start. Take a screenshot of this window
  echo and send it to whoever shared OSRS TaskMaster with you.
  pause
)
