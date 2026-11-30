@echo off
rem Double-click to host the upload service and the website from this folder on this PC only
rem (http://127.0.0.1:8789 and http://127.0.0.1:8790/), without starting RuneLite. For trying a
rem feature locally: start your own client with scripts\Start-RuneLiteDev.ps1 -Local, or use
rem Test Auto-Upload.bat, which also starts RuneLite. Nothing leaves this PC. Close this window
rem (or press Enter in it) to stop.
title OSRS TaskMaster - local server
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\Start-AutoUploadTest.ps1" -NoRuneLite %*
if errorlevel 1 if not errorlevel 2 (
  echo.
  echo Something went wrong before the launcher could start. Take a screenshot of this window
  echo and send it to whoever shared OSRS TaskMaster with you.
  pause
)
