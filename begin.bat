@echo off
setlocal
set "STT_DIR=%~dp0src\services\stt"
set "STT_PYTHON=%STT_DIR%\.venv\Scripts\python.exe"

if not exist "%STT_PYTHON%" (
    echo STT environment is missing. Run init.bat first.
    exit /b 1
)

"%STT_PYTHON%" "%STT_DIR%\run.py"
exit /b %errorlevel%
