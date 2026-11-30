@echo off
rem Double-click to start RuneLite with this folder's plugin against the real upload service and
rem the published website: Automatic upload is on for this run only, and what you upload is saved
rem there. Copy and paste works too. (Local-TaskMaster Testing.bat does the same against a local
rem copy of the service and website instead.)
title OSRS TaskMaster
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\Start-LiveTaskMaster.ps1" %*
if errorlevel 1 if not errorlevel 2 (
  echo.
  echo Something went wrong before the launcher could start. Take a screenshot of this window
  echo and send it to whoever shared OSRS TaskMaster with you.
  pause
)
