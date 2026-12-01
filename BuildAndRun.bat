@echo off
setlocal enabledelayedexpansion
title Smart Network Quality Monitor - Build & Run

echo ============================================================================
echo   Smart Network Quality Monitor & Congestion Predictor
echo   نظام مراقبة جودة الشبكة والإنترنت والتنبؤ بالاختناق
echo ============================================================================
echo.

where node >nul 2>&1
if errorlevel 1 (
    echo [ERROR] Node.js is not installed or not in PATH.
    pause
    exit /b 1
)

if not exist node_modules (
    echo [1/4] Installing offline-ready Node.js dependencies...
    call npm install
    if errorlevel 1 (
        echo [ERROR] npm install failed.
        pause
        exit /b 1
    )
) else (
    echo [1/4] Node.js dependencies already present.
)

echo [2/4] Building offline frontend assets (dist/) and Node backend (dist-server/)...
call npm run build:all
if errorlevel 1 (
    echo [ERROR] Production build failed.
    pause
    exit /b 1
)

where python >nul 2>&1
if not errorlevel 1 (
    echo [3/4] Checking Python engine & optional packages...
    python -m py_compile python_app\db.py python_app\analytics.py python_app\importer.py python_app\probe.py python_app\server.py python_app\desktop.py
    echo     Python backend verified ^(works with pure stdlib or requirements.txt^).
    echo.
    echo [4/4] Launching Smart Network Quality Monitor ^(Python Desktop + Offline Server^)...
    python -m python_app.desktop
    exit /b %errorlevel%
) else (
    echo [3/4] Python not found; launching via Node.js offline production server on http://127.0.0.1:3000 ...
    start "" "http://127.0.0.1:3000"
    set NODE_ENV=production
    node dist-server\server.mjs
)
