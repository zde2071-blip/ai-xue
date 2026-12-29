Unicode true
!include "MUI2.nsh"
!include "x64.nsh"
!include "FileFunc.nsh"
Var UpdatePID
Var Staging
Var Previous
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
  ${GetParameters} $0
  ${GetOptions} "$0" "/UPDATEPID=" $UpdatePID
  ${If} $UpdatePID != ""
    ; The launcher already accepted the draft guard. Wait for WebView2 and
    ; the local service to release the old files. Never kill the application.
    IntOp $3 $UpdatePID + 0
    ${If} $3 != $UpdatePID
    ${OrIf} $3 <= 0
      Abort
    ${EndIf}
    System::Call 'kernel32::OpenProcess(i 0x100000, i 0, i r3) p.r1'
    ${If} $1 != 0
      System::Call 'kernel32::WaitForSingleObject(p r1, i 60000) i.r2'
      System::Call 'kernel32::CloseHandle(p r1)'
      ${If} $2 != 0
        Abort
      ${EndIf}
    ${EndIf}
    StrCpy $INSTDIR "$LOCALAPPDATA\Programs\AI Xue"
    StrCpy $Staging "$INSTDIR.next-$UpdatePID"
    StrCpy $Previous "$INSTDIR.previous-$UpdatePID"
    IfFileExists "$Staging" 0 +2
    Abort
    IfFileExists "$Previous" 0 +2
    Abort
  ${EndIf}
FunctionEnd

Section
  SetShellVarContext current
  ${If} $UpdatePID != ""
    StrCpy $INSTDIR "$Staging"
  ${EndIf}
  SetOutPath "$INSTDIR"
  File /r "payload\*.*"
  ${If} $UpdatePID != ""
    StrCpy $INSTDIR "$LOCALAPPDATA\Programs\AI Xue"
    SetOutPath "$LOCALAPPDATA\Programs"
    ClearErrors
    Rename "$INSTDIR" "$Previous"
    IfErrors updateFailed
    Rename "$Staging" "$INSTDIR"
    ${If} ${Errors}
      Rename "$Previous" "$INSTDIR"
      Goto updateFailed
    ${EndIf}
    SetOutPath "$INSTDIR"
  ${EndIf}
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  CreateShortcut "$SMPROGRAMS\AI 学.lnk" "$INSTDIR\Study.exe"
  WriteRegStr HKCU "${KEY}" "DisplayName" "AI 学"
  WriteRegStr HKCU "${KEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${KEY}" "DisplayIcon" "$INSTDIR\Study.exe"
  WriteRegStr HKCU "${KEY}" "Publisher" "AI 学"
  WriteRegStr HKCU "${KEY}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegDWORD HKCU "${KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${KEY}" "NoRepair" 1
  ${If} $UpdatePID != ""
    Exec '"$INSTDIR\Study.exe"'
    ; Only clean up known package files. Preserve any unrelated files.
    StrCpy $INSTDIR "$Previous"
    !include "uninstall-files.nsh"
    Delete "$INSTDIR\Uninstall.exe"
    RMDir "$INSTDIR"
  ${EndIf}
  Goto done
  updateFailed:
    MessageBox MB_OK "无法替换应用，请关闭 AI 学后重试。"
    Abort
  done:
SectionEnd

Section "Uninstall"
  SetShellVarContext current
  Delete "$SMPROGRAMS\AI 学.lnk"
  !include "uninstall-files.nsh"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
  DeleteRegKey HKCU "${KEY}"
SectionEnd
