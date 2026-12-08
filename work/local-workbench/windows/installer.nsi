; 趋势判断工作台 Windows 安装程序（NSIS 3，可在 macOS 上用 makensis 构建）。
; 按用户安装，无需管理员权限：程序会在自身目录写日志，必须装在可写位置。
Unicode true
ManifestDPIAware true
SetCompressor /SOLID lzma

!define APPNAME "趋势判断工作台"
!define APPKEY "TrendWorkbench"
!define UNINSTKEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\${APPKEY}"
!ifndef SRC
  !error "用 -DSRC=<解压后的程序目录> 指定安装内容"
!endif
!ifndef OUTFILE
  !define OUTFILE "Trend-Workbench-Windows-x64-Setup.exe"
!endif
!ifndef VERSION
  !define VERSION "0.0.0"
!endif

Name "${APPNAME}"
OutFile "${OUTFILE}"
InstallDir "$LOCALAPPDATA\Programs\${APPKEY}"
InstallDirRegKey HKCU "${UNINSTKEY}" "InstallLocation"
RequestExecutionLevel user
BrandingText "${APPNAME} ${VERSION}"

VIProductVersion "${VERSION}.0"
VIAddVersionKey "ProductName" "${APPNAME}"
VIAddVersionKey "FileDescription" "${APPNAME} 安装程序"
VIAddVersionKey "ProductVersion" "${VERSION}"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "LegalCopyright" "Apache License 2.0"

!include "MUI2.nsh"
!define MUI_ICON "${SRC}\工作台.ico"
!define MUI_UNICON "${SRC}\工作台.ico"
!define MUI_ABORTWARNING
!define MUI_FINISHPAGE_RUN
!define MUI_FINISHPAGE_RUN_TEXT "立即打开${APPNAME}"
!define MUI_FINISHPAGE_RUN_FUNCTION LaunchWorkbench
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "SimpChinese"

!macro StopService DIR
  ; 只停止属于这个目录的工作台服务；脚本会核实进程身份。
  IfFileExists "${DIR}\停止本机服务.ps1" 0 +2
    nsExec::Exec '"$WINDIR\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "${DIR}\停止本机服务.ps1" -Quiet'
!macroend

Function LaunchWorkbench
  ExecShell "" "$INSTDIR\启动工作台.vbs"
FunctionEnd

Section "Install"
  !insertmacro StopService "$INSTDIR"
  ; 覆盖安装时清掉旧的前端资源，避免残留文件；logs 保留。
  RMDir /r "$INSTDIR\public"
  SetOutPath "$INSTDIR"
  SetOverwrite on
  File /r "${SRC}\*.*"
  WriteUninstaller "$INSTDIR\卸载.exe"

  CreateShortCut "$DESKTOP\${APPNAME}.lnk" "$WINDIR\System32\wscript.exe" '"$INSTDIR\启动工作台.vbs"' "$INSTDIR\工作台.ico" 0
  CreateDirectory "$SMPROGRAMS\${APPNAME}"
  CreateShortCut "$SMPROGRAMS\${APPNAME}\${APPNAME}.lnk" "$WINDIR\System32\wscript.exe" '"$INSTDIR\启动工作台.vbs"' "$INSTDIR\工作台.ico" 0
  CreateShortCut "$SMPROGRAMS\${APPNAME}\停止本机服务.lnk" "$WINDIR\System32\WindowsPowerShell\v1.0\powershell.exe" '-NoProfile -ExecutionPolicy Bypass -File "$INSTDIR\停止本机服务.ps1"' "$INSTDIR\工作台.ico" 0
  CreateShortCut "$SMPROGRAMS\${APPNAME}\卸载${APPNAME}.lnk" "$INSTDIR\卸载.exe"
  CreateShortCut "$SMPROGRAMS\${APPNAME}\使用说明.lnk" "$INSTDIR\使用说明.txt"

  WriteRegStr HKCU "${UNINSTKEY}" "DisplayName" "${APPNAME}"
  WriteRegStr HKCU "${UNINSTKEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${UNINSTKEY}" "Publisher" "Craw2022"
  WriteRegStr HKCU "${UNINSTKEY}" "DisplayIcon" "$INSTDIR\工作台.ico"
  WriteRegStr HKCU "${UNINSTKEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNINSTKEY}" "UninstallString" '"$INSTDIR\卸载.exe"'
  WriteRegStr HKCU "${UNINSTKEY}" "QuietUninstallString" '"$INSTDIR\卸载.exe" /S'
  WriteRegDWORD HKCU "${UNINSTKEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNINSTKEY}" "NoRepair" 1
  WriteRegDWORD HKCU "${UNINSTKEY}" "EstimatedSize" 110000
SectionEnd

Section "Uninstall"
  !insertmacro StopService "$INSTDIR"
  Delete "$DESKTOP\${APPNAME}.lnk"
  RMDir /r "$SMPROGRAMS\${APPNAME}"
  RMDir /r "$INSTDIR"
  DeleteRegKey HKCU "${UNINSTKEY}"
SectionEnd
