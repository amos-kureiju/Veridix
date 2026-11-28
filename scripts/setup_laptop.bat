@echo off
setlocal DisableDelayedExpansion
pushd "%~dp0.." || exit /b 1

if /i "%~1"=="setup" goto setup
if /i "%~1"=="check" goto local_command
if /i "%~1"=="admin" goto local_command
if /i "%~1"=="backend" goto local_command
if /i "%~1"=="frontend" goto frontend

echo VERIDIX - Setup laptop Windows
echo   scripts\setup_laptop.bat setup      Instal dependensi dan buat database lokal
echo   scripts\setup_laptop.bat check      Periksa konfigurasi dan hash model
echo   scripts\setup_laptop.bat admin      Buat akun admin lokal
echo   scripts\setup_laptop.bat backend    Jalankan API di http://127.0.0.1:8000
echo   scripts\setup_laptop.bat frontend   Jalankan UI di http://127.0.0.1:3000
echo Panduan: docs\PANDUAN_SETUP_TIM.md
if "%~1"=="" goto success
if /i "%~1"=="help" goto success
if /i "%~1"=="--help" goto success
goto failed

:setup
call :check_node || goto failed
if exist ".venv\Scripts\python.exe" goto install
if defined VERIDIX_PYTHON (
    "%VERIDIX_PYTHON%" -c "import sys; sys.exit(sys.version_info[:2] != (3, 13))" || goto missing_python
    "%VERIDIX_PYTHON%" -m venv .venv || goto failed
) else (
    py -3.13 -m venv .venv || goto missing_python
)

:install
call :check_python || goto failed
"%LOCAL_PYTHON%" -m pip install --require-virtualenv -r requirements.txt "SQLAlchemy==2.1.1" bcrypt python-jose email-validator python-dotenv || goto failed
"%LOCAL_PYTHON%" -m pip check || goto failed
"%LOCAL_PYTHON%" -B -m scripts.setup_laptop init || goto failed
pushd frontend || goto failed
call npm.cmd ci
if errorlevel 1 (
    popd
    goto failed
)
popd
echo Setup selesai. Jalankan check lalu admin. Buka terminal terpisah untuk backend dan frontend.
goto success

:local_command
call :check_python || goto failed
"%LOCAL_PYTHON%" -B -m scripts.setup_laptop "%~1" || goto failed
goto success

:frontend
call :check_node || goto failed
if not exist "frontend\node_modules\next\package.json" (
    echo Dependensi frontend belum terpasang. Jalankan setup.
    goto failed
)
set "NEXT_PUBLIC_API_URL=http://127.0.0.1:8000"
pushd frontend || goto failed
call npm.cmd run dev -- --hostname 127.0.0.1 --port 3000
if errorlevel 1 (
    popd
    goto failed
)
popd
goto success

:check_python
set "LOCAL_PYTHON=%CD%\.venv\Scripts\python.exe"
if not exist "%LOCAL_PYTHON%" (
    echo Virtual environment belum ada. Jalankan setup.
    exit /b 1
)
"%LOCAL_PYTHON%" -c "import sys; sys.exit(sys.version_info[:2] != (3, 13))" && exit /b 0
echo Virtual environment ini memerlukan Python 3.13. Gunakan clone baru atau buat ulang .venv setelah mencadangkannya.
exit /b 1

:check_node
node -e "process.exit(Number(process.versions.node.split('.')[0]) < 22 ? 1 : 0)" || (
    echo Instal Node.js 22 dan pastikan node tersedia di PATH.
    exit /b 1
)
where npm.cmd >nul 2>nul || (
    echo npm.cmd tidak ditemukan di PATH.
    exit /b 1
)
exit /b 0

:missing_python
echo Instal Python 3.13 dengan launcher py, atau isi VERIDIX_PYTHON dengan path lengkap python.exe versi 3.13.
:failed
popd
exit /b 1

:success
popd
exit /b 0
