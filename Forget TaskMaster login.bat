@echo off
rem Deletes the plain-text login file that older versions of the setup saved (--insecure-write-credentials).
title OSRS TaskMaster - forget login
set "CRED=%USERPROFILE%\.runelite\credentials.properties"
if not exist "%CRED%" (
  echo No saved login found. Nothing to remove.
) else (
  del "%CRED%"
  if exist "%CRED%" (
    echo Couldn't delete %CRED%. Close RuneLite and try again.
  ) else (
    echo Your saved Jagex login has been removed.
    echo Nothing else to do: log in with RuneLite's Jagex auth panel inside the TaskMaster RuneLite.
  )
)
echo.
pause
