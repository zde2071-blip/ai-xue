Unicode true
!include "MUI2.nsh"
!include "x64.nsh"
Name "AI 学"
OutFile "AI-Xue-Setup.exe"
InstallDir "$LOCALAPPDATA\Programs\AI Xue"
RequestExecutionLevel user
SetCompressor /SOLID lzma
VIProductVersion "${VERSION}.0"
VIAddVersionKey "CompanyName" "AI 学"
VIAddVersionKey "ProductName" "AI 学"
VIAddVersionKey "FileDescription" "AI 学 · 桌面备考"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "LegalCopyright" "AI 学"
!define MUI_ICON "Study.ico"
!define MUI_UNICON "Study.ico"
!define MUI_FINISHPAGE_RUN "$INSTDIR\Study.exe"
!define MUI_ABORTWARNING
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "SimpChinese"
!insertmacro MUI_LANGUAGE "English"
!define KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\AI Xue"

Function .onInit
  ${IfNot} ${RunningX64}
    MessageBox MB_OK "AI 学需要 64 位 Windows。"
    Abort
  ${EndIf}
FunctionEnd

Section
  SetShellVarContext current
  SetOutPath "$INSTDIR"
  File /r "payload\*.*"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  CreateShortcut "$SMPROGRAMS\AI 学.lnk" "$INSTDIR\Study.exe"
  WriteRegStr HKCU "${KEY}" "DisplayName" "AI 学"
  WriteRegStr HKCU "${KEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${KEY}" "DisplayIcon" "$INSTDIR\Study.exe"
  WriteRegStr HKCU "${KEY}" "Publisher" "AI 学"
  WriteRegStr HKCU "${KEY}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegDWORD HKCU "${KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${KEY}" "NoRepair" 1
SectionEnd

Section "Uninstall"
  SetShellVarContext current
  Delete "$SMPROGRAMS\AI 学.lnk"
  !include "uninstall-files.nsh"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
  DeleteRegKey HKCU "${KEY}"
SectionEnd
