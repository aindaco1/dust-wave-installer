@echo off
setlocal
cd /d "%~dp0"
if not "%~1"=="" goto with_arguments
"runtime\node.exe" "src\server.mjs" --open
goto finished
:with_arguments
"runtime\node.exe" "src\server.mjs" %*
:finished
set "launchStatus=%errorlevel%"
if %launchStatus% neq 0 if "%~1"=="" pause
exit /b %launchStatus%
