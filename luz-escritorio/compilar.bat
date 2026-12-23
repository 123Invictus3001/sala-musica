@echo off
rem Compila LuzSala.exe con el compilador de C# que ya viene en Windows y lo deja para descargar desde la sala.
setlocal
cd /d "%~dp0"
set FW=%WINDIR%\Microsoft.NET\Framework64\v4.0.30319
set WM=%WINDIR%\System32\WinMetadata
if not exist ..\public\descargas mkdir ..\public\descargas
"%FW%\csc.exe" /nologo /target:winexe /platform:anycpu /optimize+ /unsafe /codepage:65001 /out:..\public\descargas\LuzSala.exe ^
  /r:System.Windows.Forms.dll /r:System.Drawing.dll ^
  /r:"%FW%\System.Runtime.dll" ^
  /r:"%FW%\System.Runtime.WindowsRuntime.dll" ^
  /r:"%FW%\System.Runtime.InteropServices.WindowsRuntime.dll" ^
  /r:"%WM%\Windows.Foundation.winmd" ^
  /r:"%WM%\Windows.Media.winmd" ^
  /r:"%WM%\Windows.Storage.winmd" ^
  LuzSala.cs
if errorlevel 1 exit /b 1
echo Listo: public\descargas\LuzSala.exe
