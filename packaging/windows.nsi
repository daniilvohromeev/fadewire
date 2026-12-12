Unicode True
!include "MUI2.nsh"
!include "x64.nsh"
!ifndef DIST
!error "Set DIST to the absolute staging directory"
!endif
Name "Fadewire"
OutFile "${DIST}/Fadewire-0.6.0-alpha.11-Setup-x64.exe"
InstallDir "$LOCALAPPDATA\Programs\Fadewire"
RequestExecutionLevel user
SetCompressor /SOLID lzma
!define MUI_ICON "../icons/icon.ico"
!define MUI_UNICON "../icons/icon.ico"
!define MUI_ABORTWARNING
!define MUI_FINISHPAGE_REBOOTLATER_DEFAULT
!define MUI_WELCOMEPAGE_TEXT "Микшер и виртуальные каналы будут установлены вместе.$\r$\n$\r$\nЕсли USB/IP для Windows ещё не установлен, мастер запустит его подписанный установщик с запросом прав администратора. Устройства USB могут ненадолго отключиться. Завершите копирование файлов и звонки. Рекомендуем создать точку восстановления Windows.$\r$\n$\r$\nПосле установки может потребоваться перезагрузка."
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

Function CheckUSBip
  ClearErrors
  IfFileExists "$PROGRAMFILES64\USBip\usbip.exe" 0 missing
  ReadRegDWORD $0 HKLM "SYSTEM\CurrentControlSet\Services\usbip2_ude" "Type"
  IfErrors missing
  IntCmp $0 1 0 missing missing
  ReadRegDWORD $0 HKLM "SYSTEM\CurrentControlSet\Services\usbip2_filter" "Type"
  IfErrors missing
  IntCmp $0 1 0 missing missing
  Return
  missing:
    SetErrors
FunctionEnd

Section
  SetShellVarContext current
  ; Install the unmodified signed package only on first installation.
  ; The shared USB/IP driver is never removed with the application.
  Call CheckUSBip
  IfErrors 0 installed
  InitPluginsDir
  SetOutPath "$PLUGINSDIR"
  File "${DIST}/USBip-0.9.8.1-x64.exe"
  DetailPrint "Установка USB/IP для виртуальных каналов…"
  ClearErrors
  ExecShellWait "runas" "$PLUGINSDIR\USBip-0.9.8.1-x64.exe" "/SILENT /TYPE=compact /NORESTART /TASKS=vcredist"
  IfErrors failed
  Call CheckUSBip
  IfErrors failed
  SetRebootFlag true
  Goto installed
  failed:
    MessageBox MB_ICONSTOP|MB_OK "Для работы нужны виртуальные каналы USB/IP. Установка драйвера отменена или завершилась с ошибкой."
    SetErrorLevel 1
    Abort
  installed:
  SetOutPath "$INSTDIR"
  File "${DIST}/Fadewire.exe"
  File "${DIST}/START-RU.txt"
  File "${DIST}/THIRD-PARTY-NOTICES.txt"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  CreateShortcut "$SMPROGRAMS\Fadewire.lnk" "$INSTDIR\Fadewire.exe"
  WriteRegStr HKCU "${KEY}" "DisplayName" "Fadewire"
  WriteRegStr HKCU "${KEY}" "DisplayVersion" "0.6.0-alpha.11"
  WriteRegStr HKCU "${KEY}" "DisplayIcon" "$INSTDIR\Fadewire.exe"
  WriteRegStr HKCU "${KEY}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegDWORD HKCU "${KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${KEY}" "NoRepair" 1
SectionEnd

Section "Uninstall"
  SetShellVarContext current
  SetRegView 64
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "Fadewire"
  SetRegView 32
  Delete "$SMPROGRAMS\Fadewire.lnk"
  Delete "$INSTDIR\Fadewire.exe"
  Delete "$INSTDIR\START-RU.txt"
  Delete "$INSTDIR\THIRD-PARTY-NOTICES.txt"
  Delete "$INSTDIR\Uninstall.exe"
  DeleteRegKey HKCU "${KEY}"
  RMDir "$INSTDIR"
SectionEnd
