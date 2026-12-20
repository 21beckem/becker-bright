@echo off
setlocal
set "STT_DIR=%~dp0src\services\stt"
set "STT_PYTHON=%STT_DIR%\.venv\Scripts\python.exe"
set "TTS_DIR=%~dp0src\services\tts"
set "TTS_PYTHON=%TTS_DIR%\.venv\Scripts\python.exe"
if not defined STT_BASE_PYTHON set "STT_BASE_PYTHON=python"
if not defined TTS_BASE_PYTHON set "TTS_BASE_PYTHON=python"

if not exist "%STT_PYTHON%" (
    "%STT_BASE_PYTHON%" -c "import sys; sys.exit(0 if (3, 10) <= sys.version_info[:2] < (3, 14) else 1)"
    if errorlevel 1 (
        echo STT requires Python 3.10 through 3.13. Set STT_BASE_PYTHON to a compatible Python executable.
        exit /b 1
    )
    "%STT_BASE_PYTHON%" -m venv "%STT_DIR%\.venv"
    if errorlevel 1 (
        echo Could not create the STT virtual environment. Install Python 3.10 through 3.13.
        exit /b 1
    )
)

"%STT_PYTHON%" -c "import sys; sys.exit(0 if (3, 10) <= sys.version_info[:2] < (3, 14) else 1)"
if errorlevel 1 (
    echo The existing STT environment uses an unsupported Python version.
    exit /b 1
)

"%STT_PYTHON%" "%STT_DIR%\requirements.py"
if errorlevel 1 exit /b 1

echo STT environment is ready.
if not exist "%TTS_PYTHON%" (
    "%TTS_BASE_PYTHON%" -c "import sys; sys.exit(0 if (3, 10) <= sys.version_info[:2] < (3, 14) else 1)"
    if errorlevel 1 (
        echo TTS requires Python 3.10 through 3.13. Set TTS_BASE_PYTHON to a compatible Python executable.
        exit /b 1
    )
    "%TTS_BASE_PYTHON%" -m venv "%TTS_DIR%\.venv"
    if errorlevel 1 (
        echo Could not create the TTS virtual environment.
        exit /b 1
    )
)

"%TTS_PYTHON%" -c "import sys; sys.exit(0 if (3, 10) <= sys.version_info[:2] < (3, 14) else 1)"
if errorlevel 1 (
    echo The existing TTS environment uses an unsupported Python version.
    exit /b 1
)

"%TTS_PYTHON%" "%TTS_DIR%\requirements.py"
if errorlevel 1 exit /b 1

echo TTS environment is ready.
call npm --prefix "%~dp0src\main" install
if errorlevel 1 exit /b 1
echo Node dependencies are ready.
exit /b 0
