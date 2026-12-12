Unicode True
!include "MUI2.nsh"
!include "x64.nsh"
!ifndef DIST
!error "Set DIST to the absolute staging directory"
!endif
Name "Fadewire"
OutFile "${DIST}/Fadewire-0.2.1-alpha.3-Setup-x64.exe"
InstallDir "$LOCALAPPDATA\Programs\Fadewire"
RequestExecutionLevel user
SetCompressor /SOLID lzma
!define MUI_ICON "../icons/icon.ico"
!define MUI_UNICON "../icons/icon.ico"
!define MUI_ABORTWARNING
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "Russian"
!define KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\Fadewire"

Function .onInit
  ${IfNot} ${RunningX64}
    MessageBox MB_OK "Для Fadewire требуется 64-разрядная Windows."
    Abort
  ${EndIf}
FunctionEnd

Section
  SetShellVarContext current
  SetOutPath "$INSTDIR"
  File "${DIST}/Fadewire.exe"
  File "${DIST}/START-RU.txt"
  File "${DIST}/THIRD-PARTY-NOTICES.txt"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  CreateShortcut "$SMPROGRAMS\Fadewire.lnk" "$INSTDIR\Fadewire.exe"
  WriteRegStr HKCU "${KEY}" "DisplayName" "Fadewire"
  WriteRegStr HKCU "${KEY}" "DisplayVersion" "0.2.1-alpha.3"
  WriteRegStr HKCU "${KEY}" "DisplayIcon" "$INSTDIR\Fadewire.exe"
  WriteRegStr HKCU "${KEY}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegDWORD HKCU "${KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${KEY}" "NoRepair" 1
SectionEnd

Section "Uninstall"
  SetShellVarContext current
  Delete "$SMPROGRAMS\Fadewire.lnk"
  Delete "$INSTDIR\Fadewire.exe"
  Delete "$INSTDIR\START-RU.txt"
  Delete "$INSTDIR\THIRD-PARTY-NOTICES.txt"
  Delete "$INSTDIR\Uninstall.exe"
  DeleteRegKey HKCU "${KEY}"
  RMDir "$INSTDIR"
SectionEnd
