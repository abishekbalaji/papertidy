@echo off
rem Folio's command line (M18): runs the CLI on Folio's own runtime.
rem Installed at <Folio>\resources\cli\folio.cmd; add that folder to PATH to type "folio".
setlocal
set ELECTRON_RUN_AS_NODE=1
"%~dp0..\..\Folio.exe" "%~dp0folio.mjs" %*
exit /b %ERRORLEVEL%
