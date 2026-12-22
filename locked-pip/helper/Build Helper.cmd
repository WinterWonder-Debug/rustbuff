@echo off
setlocal
set "CSC=%SystemRoot%\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
if not exist "%CSC%" set "CSC=%SystemRoot%\Microsoft.NET\Framework\v4.0.30319\csc.exe"
if not exist "%CSC%" (
  echo Could not find the .NET Framework C# compiler on this computer.
  exit /b 1
)
"%CSC%" /nologo /target:winexe /optimize+ /out:"%~dp0LockedPipHelper.exe" "%~dp0LockedPipHelper.cs"
if errorlevel 1 (
  echo Build failed.
  exit /b 1
)
echo Built %~dp0LockedPipHelper.exe
