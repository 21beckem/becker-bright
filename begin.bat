@echo off
setlocal
set "STT_DIR=%~dp0src\services\stt"
set "STT_PYTHON=%STT_DIR%\.venv\Scripts\python.exe"
set "TTS_DIR=%~dp0src\services\tts"
set "TTS_PYTHON=%TTS_DIR%\.venv\Scripts\python.exe"

if not exist "%STT_PYTHON%" (
    echo STT environment is missing. Run init.bat first.
    exit /b 1
)

if not exist "%TTS_PYTHON%" (
    echo TTS environment is missing. Run init.bat first.
    exit /b 1
)

start "Becker Bright STT" /D "%~dp0" "%STT_PYTHON%" "%STT_DIR%\run.py"
if errorlevel 1 exit /b 1

start "Becker Bright TTS" /D "%~dp0" "%TTS_PYTHON%" "%TTS_DIR%\run.py"
if errorlevel 1 exit /b 1

exit /b 0
