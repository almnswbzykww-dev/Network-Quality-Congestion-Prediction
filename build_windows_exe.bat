@echo off
setlocal enabledelayedexpansion
echo ============================================================
echo Smart Network Quality Monitor - Python Desktop EXE Builder
echo ============================================================

echo [1/4] Building offline React frontend assets (dist/)...
call npm run build
if errorlevel 1 (
    echo [ERROR] Frontend build failed.
    exit /b 1
)

echo [2/4] Checking Python dependencies...
python -m pip install --upgrade pip
python -m pip install -r requirements.txt
if errorlevel 1 (
    echo [WARN] Some optional packages failed to install; continuing with pure-Python stdlib engine...
)

echo [3/4] Packaging standalone Windows EXE with PyInstaller...
python -m PyInstaller ^
    --noconfirm ^
    --onefile ^
    --windowed ^
    --name SmartNetworkMonitor ^
    --icon build\icon.ico ^
    --add-data "dist;dist" ^
    --add-data "build\icon.ico;build" ^
    python_app\desktop.py

if errorlevel 1 (
    echo [ERROR] PyInstaller packaging failed.
    exit /b 1
)

echo [4/4] Done! Output binary: dist\SmartNetworkMonitor.exe
pause
