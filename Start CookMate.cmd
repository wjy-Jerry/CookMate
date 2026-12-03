@echo off
setlocal
cd /d "%~dp0"
python -c "import sys; sys.exit(sys.version_info.major != 3)" >nul 2>&1
if not errorlevel 1 goto run_python
py -3 -c "import sys; sys.exit(sys.version_info.major != 3)" >nul 2>&1
if not errorlevel 1 goto run_py
echo CookMate could not run Python 3 using python or py -3.
echo If Python is installed, run serve.py with the full path to python.exe.
pause
exit /b 1

:run_python
python "%~dp0serve.py" %*
goto finished

:run_py
py -3 "%~dp0serve.py" %*

:finished
set "result=%errorlevel%"
if not "%result%"=="0" pause
exit /b %result%
