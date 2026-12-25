@echo off
cd /d "%~dp0"

if not exist .env (
    copy .env.example .env > nul
    echo Created .env. Follow "Run it on Windows" in README.md, then run this again.
    pause
    exit /b 1
)
if not exist .venv\Scripts\python.exe (
    echo Python packages are missing. Follow "Run it on Windows" in README.md first.
    pause
    exit /b 1
)
if not exist nextgen-frontend\out\index.html (
    echo Building the pages...
    pushd nextgen-frontend
    call npm ci && call npm run build
    popd
)
if not exist nextgen-frontend\out\index.html (
    echo The pages could not be built. See the messages above.
    pause
    exit /b 1
)

rem Creates bankadmin and Aksh the first time. After that it changes nothing.
.venv\Scripts\python -m scripts.seed_users
if errorlevel 1 (
    pause
    exit /b 1
)

echo Starting on http://127.0.0.1:8089  (press Ctrl+C to stop)
start "" /min cmd /c "ping -n 15 127.0.0.1 > nul & start http://127.0.0.1:8089"
.venv\Scripts\python -m uvicorn api.main:app --host 127.0.0.1 --port 8089
pause
