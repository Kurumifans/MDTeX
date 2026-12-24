@echo off
setlocal

cd /d "%~dp0"
set "ROOT=%CD%"
set "DIST_INDEX=%ROOT%\apps\desktop\dist\index.html"
set "ELECTRON_EXE=%ROOT%\node_modules\electron\dist\electron.exe"
set "APP_START_ARGS=%*"

if /I "%~1"=="--help" goto :help

rem A built desktop app needs only its bundled Electron runtime, not Node/npm
rem on Explorer's PATH. Keep development and rebuild options on the toolchain path.
if /I "%~1"=="--dev" goto :check_toolchain
if /I "%~1"=="--rebuild" goto :check_toolchain
if /I "%~1"=="--build-only" goto :check_toolchain
if exist "%DIST_INDEX%" if exist "%ELECTRON_EXE%" (
  call :start_app %APP_START_ARGS%
  if errorlevel 1 goto :fail
  exit /b 0
)

:check_toolchain
where node >nul 2>&1
if errorlevel 1 (
  echo [MDTeX] Node.js was not found in PATH.
  echo [MDTeX] Install Node.js first, then run this launcher again.
  goto :fail
)

where npm >nul 2>&1
if errorlevel 1 (
  echo [MDTeX] npm was not found in PATH.
  echo [MDTeX] Install Node.js/npm first, then run this launcher again.
  goto :fail
)

if not exist "%ROOT%\node_modules" (
  echo [MDTeX] Installing dependencies...
  call npm install
  if errorlevel 1 goto :fail
)

if /I "%~1"=="--build-only" goto :build_only

if /I "%~1"=="--rebuild" (
  set "APP_START_ARGS="
  goto :build_and_start
)

if /I "%~1"=="--dev" (
  echo [MDTeX] Starting development mode...
  call npm run dev
  if errorlevel 1 goto :fail
  exit /b 0
)

if not exist "%DIST_INDEX%" (
  goto :build_and_start
)

echo [MDTeX] Starting desktop app...
call :start_app %APP_START_ARGS%
if errorlevel 1 goto :fail
exit /b 0

:build_only
echo [MDTeX] Building desktop app...
call npm run build
if errorlevel 1 goto :fail
echo [MDTeX] Build completed.
exit /b 0

:build_and_start
echo [MDTeX] Building desktop app...
call npm run build
if errorlevel 1 goto :fail
echo [MDTeX] Starting desktop app...
call :start_app %APP_START_ARGS%
if errorlevel 1 goto :fail
exit /b 0

:start_app
if exist "%ELECTRON_EXE%" (
  set "ELECTRON_RUN_AS_NODE="
  set "VITE_DEV_SERVER_URL="
  set "NODE_ENV=production"
  "%ELECTRON_EXE%" "%ROOT%\apps\desktop" %*
  exit /b
)
if "%~1"=="" (
  call npm run start
) else (
  call npm run start -- %*
)
exit /b %errorlevel%

:help
echo MDTeX one-click launcher
echo.
echo Double-click this file to start the desktop app.
echo.
echo Options:
echo   --dev        Start Electron + Vite development mode
echo   --rebuild    Rebuild the renderer, then start the desktop app
echo   --build-only Build the renderer only
echo   --help       Show this help
exit /b 0

:fail
echo.
echo [MDTeX] Startup failed.
if /I "%MDTEX_LAUNCHER_NO_PAUSE%"=="1" exit /b 1
pause
exit /b 1
