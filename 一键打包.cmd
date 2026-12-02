@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0"
where py >nul 2>nul
if errorlevel 1 (
    where python >nul 2>nul
    if errorlevel 1 (
        echo 未找到 Python 3，请安装后重试。
        pause
        exit /b 1
    )
    python scripts\package.py %*
) else (
    py -3 scripts\package.py %*
)
set "PACKAGE_RESULT=%ERRORLEVEL%"
echo.
if "%PACKAGE_RESULT%"=="0" (
    echo 安装包目录：%~dp0packages
) else (
    echo 打包失败，请检查上面的错误信息。
)
pause
exit /b %PACKAGE_RESULT%
