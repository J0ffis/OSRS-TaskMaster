@echo off
rem Double-click to try the full build from this folder (its website and its plugin) against the
rem LIVE upload service: what you upload is saved there. RuneLite starts with Automatic upload on
rem for this run only. Closing RuneLite stops everything. (Test Auto-Upload.bat does the same
rem against a local copy of the service instead.)
title OSRS TaskMaster - live service test
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\Start-LiveTest.ps1" %*
if errorlevel 1 if not errorlevel 2 (
  echo.
  echo Something went wrong before the launcher could start. Take a screenshot of this window
  echo and send it to whoever shared OSRS TaskMaster with you.
  pause
)
