@echo off
setlocal
title Smart Workforce - local pilot
cd /d "%~dp0" || goto missing
if not exist "scripts\pilot-review.mjs" goto missing
set "PILOT_NODE="
for /f "delims=" %%N in ('where.exe "$PATH:node.exe" 2^>nul') do if not defined PILOT_NODE call :check "%%N"
if not defined PILOT_NODE for /f "delims=" %%N in ('powershell.exe -NoProfile -Command "try { Get-AppxPackage -ErrorAction Stop -Name 'OpenAI.CodexPrimaryRuntime*' | Sort-Object Version -Descending | ForEach-Object { Join-Path $_.InstallLocation 'dependencies\node\bin\node.exe' } } catch { }"') do if not defined PILOT_NODE call :check "%%N"
if not defined PILOT_NODE (
  echo Node.js with SQLite was not found. Please install Node.js 24 LTS from nodejs.org.
  goto failed
)
echo Local pilot only. Keep this window open during the review.
echo Use Ctrl+C to stop the pilot.
"%PILOT_NODE%" scripts\pilot-review.mjs "%~1"
if errorlevel 1 goto failed
exit /b 0

:check
if not exist "%~1" exit /b
"%~1" -e "require('node:sqlite')" >nul 2>&1
if not errorlevel 1 set "PILOT_NODE=%~1"
exit /b

:missing
echo Open Start-Pilot.cmd from the original project folder next to src and scripts.
:failed
if /i not "%~1"=="--check" pause
exit /b 1
