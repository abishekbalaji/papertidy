@echo off
rem PaperTidy's command line (M18): runs the CLI on PaperTidy's own runtime.
rem Installed at <PaperTidy>\resources\cli\papertidy.cmd; add that folder to PATH to type "papertidy".
setlocal
set ELECTRON_RUN_AS_NODE=1
"%~dp0..\..\PaperTidy.exe" "%~dp0papertidy.mjs" %*
exit /b %ERRORLEVEL%
