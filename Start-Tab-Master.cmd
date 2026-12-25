@echo off
setlocal
cd /d "%~dp0"
node -e "process.exit(Number(process.versions.node.split('.')[0]) >= 22 ? 0 : 1)" >nul 2>&1
if errorlevel 1 (
  echo Install Node.js 22 or newer and run this file again.
  goto :failed
)
if defined TABMASTER_PYTHON goto :verify
if exist ".venv\Scripts\python.exe" goto :install
py -3.12 -c "import venv" >nul 2>&1
if not errorlevel 1 (
  py -3.12 -m venv .venv
  goto :install
)
if exist "%USERPROFILE%\.cache\codex-runtimes\codex-primary-runtime\dependencies\python\python.exe" (
  "%USERPROFILE%\.cache\codex-runtimes\codex-primary-runtime\dependencies\python\python.exe" -m venv .venv
  goto :install
)
python -c "import sys; assert sys.version_info[:2] == (3,12)" >nul 2>&1
if not errorlevel 1 (
  python -m venv .venv
  goto :install
)
echo Install 64-bit Python 3.12 and run this file again.
goto :failed
:install
if not exist ".venv\Scripts\python.exe" goto :failed
set "TABMASTER_PYTHON=%CD%\.venv\Scripts\python.exe"
"%TABMASTER_PYTHON%" -m pip install --disable-pip-version-check -r audit\requirements.txt
if errorlevel 1 goto :failed
:verify
"%TABMASTER_PYTHON%" -c "import OCP,ezdxf,manifold3d,numpy,reportlab,scipy,shapely"
if errorlevel 1 goto :failed
if /i "%~1"=="--check" exit /b 0
echo Open the local address below in your browser. Keep this window open during analysis.
node server.js --audit
if errorlevel 1 goto :failed
exit /b 0
:failed
echo Tab Master could not start. Check the messages above.
if /i "%~1"=="--check" exit /b 1
pause
exit /b 1
