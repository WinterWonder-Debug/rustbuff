@echo off
setlocal
set "EXE=%~dp0LockedPipHelper.exe"
if not exist "%EXE%" (
  echo LockedPipHelper.exe was not found next to this file.
  pause
  exit /b 1
)
powershell -NoProfile -ExecutionPolicy Bypass -Command "$startup = [Environment]::GetFolderPath('Startup'); $link = Join-Path $startup 'Locked PiP Helper.lnk'; $shell = New-Object -ComObject WScript.Shell; $shortcut = $shell.CreateShortcut($link); $shortcut.TargetPath = $env:EXE; $shortcut.WorkingDirectory = Split-Path $env:EXE; $shortcut.Save(); Write-Host ('Startup shortcut created: ' + $link)"
echo.
echo The helper will start when you sign in to Windows.
echo To start it now, close this window and double-click LockedPipHelper.exe.
pause
