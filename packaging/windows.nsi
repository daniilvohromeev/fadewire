Unicode True
!include "MUI2.nsh"
!include "x64.nsh"
!include "FileFunc.nsh"
Var Updating
Var Relaunch
!ifndef VERSION
!error "Set VERSION to the version in tauri.conf.json"
!endif
!ifndef DIST
!error "Set DIST to the absolute staging directory"
!endif
Name "Fadewire"
OutFile "${DIST}\Fadewire-${VERSION}-Setup-x64.exe"
InstallDir "$LOCALAPPDATA\Programs\Fadewire"
RequestExecutionLevel user
SetCompressor /SOLID lzma
!define MUI_ICON "..\icons\icon.ico"
!define MUI_UNICON "..\icons\icon.ico"
!define MUI_ABORTWARNING
!define MUI_FINISHPAGE_REBOOTLATER_DEFAULT
!define MUI_WELCOMEPAGE_TEXT "$(FW_Intro)"
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"
!insertmacro MUI_LANGUAGE "Russian"
LangString FW_Intro ${LANG_RUSSIAN} "Микшер и виртуальные каналы будут установлены вместе.$\r$\n$\r$\nЕсли USB/IP для Windows ещё не установлен, мастер запустит его подписанный установщик с запросом прав администратора. Устройства USB могут ненадолго отключиться. Завершите копирование файлов и звонки. Рекомендуем создать точку восстановления Windows.$\r$\n$\r$\nПосле установки может потребоваться перезагрузка."
LangString FW_Intro ${LANG_ENGLISH} "The mixer and virtual channels will be installed together.$\r$\n$\r$\nIf USB/IP for Windows is missing, its signed setup will request administrator access. USB devices may disconnect briefly. Finish file transfers and calls first. We recommend creating a restore point.$\r$\n$\r$\nYou may need to restart Windows."
LangString FW_Requires64 ${LANG_RUSSIAN} "Для Fadewire требуется 64-разрядная Windows."
LangString FW_Requires64 ${LANG_ENGLISH} "Fadewire requires 64-bit Windows."
LangString FW_UsbProgress ${LANG_RUSSIAN} "Установка USB/IP для виртуальных каналов…"
LangString FW_UsbProgress ${LANG_ENGLISH} "Installing USB/IP for virtual channels…"
LangString FW_UsbFailed ${LANG_RUSSIAN} "Для работы нужны виртуальные каналы USB/IP. Установка драйвера отменена или завершилась с ошибкой."
LangString FW_UsbFailed ${LANG_ENGLISH} "USB/IP is required. Driver installation was cancelled or failed."
LangString FW_Description ${LANG_RUSSIAN} "Микшер с поддержкой ссылок Soundpad."
LangString FW_Description ${LANG_ENGLISH} "Audio mixer that opens Soundpad links."
!define KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\Fadewire"
!define CAPABILITIES "Software\Fadewire\Capabilities"
!define SOUNDPAD_ID "Fadewire.Soundpad"
!define SOUNDPAD_CLASS "Software\Classes\${SOUNDPAD_ID}"
!define SOUNDPAD_COMMAND '"$INSTDIR\Fadewire.exe" --soundpad "%1"'

Function .onInit
  ${IfNot} ${RunningX64}
    MessageBox MB_OK "$(FW_Requires64)"
    Abort
  ${EndIf}
  ${GetParameters} $0
  ClearErrors
  ${GetOptions} $0 "/FWUPDATE" $1
  IfErrors done
  StrCpy $Updating "1"
  IfFileExists "$INSTDIR\Fadewire.exe" 0 invalid
  ClearErrors
  ${GetOptions} $0 "/WAITPID=" $1
  IfErrors invalid
  IntCmp $1 0 invalid invalid +1
  System::Call 'kernel32::OpenProcess(i 0x00100000, i 0, i r1) p .r2'
  StrCmp $2 0 flags
  System::Call 'kernel32::WaitForSingleObject(p r2, i 30000) i .r3'
  System::Call 'kernel32::CloseHandle(p r2)'
  IntCmp $3 0 flags invalid invalid
  flags:
    ClearErrors
    ${GetOptions} $0 "/FWRESTART" $1
    IfErrors done
    StrCpy $Relaunch "1"
    Goto done
  invalid:
    SetErrorLevel 1
    Abort
  done:
FunctionEnd

Function .onInstSuccess
  StrCmp $Relaunch "1" 0 +2
  Exec '"$INSTDIR\Fadewire.exe"'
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
  ; In-app updates do not change system drivers or request elevation.
  StrCmp $Updating "1" installed
  ; Install the unmodified signed package only on first installation.
  ; The shared USB/IP driver is never removed with the application.
  Call CheckUSBip
  IfErrors 0 installed
  InitPluginsDir
  SetOutPath "$PLUGINSDIR"
  File "${DIST}\USBip-0.9.8.1-x64.exe"
  DetailPrint "$(FW_UsbProgress)"
  ClearErrors
  ExecShellWait "runas" "$PLUGINSDIR\USBip-0.9.8.1-x64.exe" "/SILENT /TYPE=compact /NORESTART /TASKS=vcredist"
  IfErrors failed
  Call CheckUSBip
  IfErrors failed
  SetRebootFlag true
  Goto installed
  failed:
    MessageBox MB_ICONSTOP|MB_OK "$(FW_UsbFailed)"
    SetErrorLevel 1
    Abort
  installed:
  SetOutPath "$INSTDIR"
  File "${DIST}\Fadewire.exe"
  File "${DIST}\START-RU.txt"
  File "${DIST}\START-EN.txt"
  File "${DIST}\THIRD-PARTY-NOTICES.txt"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  CreateShortcut "$SMPROGRAMS\Fadewire.lnk" "$INSTDIR\Fadewire.exe"
  WriteRegStr HKCU "${KEY}" "DisplayName" "Fadewire"
  WriteRegStr HKCU "${KEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${KEY}" "DisplayIcon" "$INSTDIR\Fadewire.exe"
  WriteRegStr HKCU "${KEY}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegDWORD HKCU "${KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${KEY}" "NoRepair" 1

  ; Offer Fadewire in Default Apps on both install and update. Windows owns
  ; the user's choice. Never replace the shared soundpad scheme registration.
  SetRegView 64
  WriteRegStr HKCU "${SOUNDPAD_CLASS}" "" "URL:Fadewire Soundpad"
  WriteRegStr HKCU "${SOUNDPAD_CLASS}" "URL Protocol" ""
  WriteRegStr HKCU "${SOUNDPAD_CLASS}\DefaultIcon" "" '"$INSTDIR\Fadewire.exe",0'
  WriteRegStr HKCU "${SOUNDPAD_CLASS}\shell\open\command" "" '${SOUNDPAD_COMMAND}'
  WriteRegStr HKCU "${CAPABILITIES}" "ApplicationName" "Fadewire"
  WriteRegStr HKCU "${CAPABILITIES}" "ApplicationDescription" "$(FW_Description)"
  WriteRegStr HKCU "${CAPABILITIES}" "ApplicationIcon" '"$INSTDIR\Fadewire.exe",0'
  WriteRegStr HKCU "${CAPABILITIES}\URLAssociations" "soundpad" "${SOUNDPAD_ID}"
  WriteRegStr HKCU "Software\RegisteredApplications" "Fadewire" "${CAPABILITIES}"
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
SectionEnd

Section "Uninstall"
  SetShellVarContext current
  SetRegView 64
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "Fadewire"
  ; A newer installation in another directory may now own this ProgID.
  ReadRegStr $0 HKCU "${SOUNDPAD_CLASS}\shell\open\command" ""
  ${If} $0 == '${SOUNDPAD_COMMAND}'
    ReadRegStr $1 HKCU "Software\RegisteredApplications" "Fadewire"
    ${If} $1 == "${CAPABILITIES}"
      DeleteRegValue HKCU "Software\RegisteredApplications" "Fadewire"
    ${EndIf}
    DeleteRegKey HKCU "${CAPABILITIES}"
    DeleteRegKey /ifempty HKCU "Software\Fadewire"
    DeleteRegKey HKCU "${SOUNDPAD_CLASS}"
    System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
  ${EndIf}
  SetRegView 32
  Delete "$SMPROGRAMS\Fadewire.lnk"
  Delete "$INSTDIR\Fadewire.exe"
  Delete "$INSTDIR\START-RU.txt"
  Delete "$INSTDIR\START-EN.txt"
  Delete "$INSTDIR\THIRD-PARTY-NOTICES.txt"
  Delete "$INSTDIR\Uninstall.exe"
  DeleteRegKey HKCU "${KEY}"
  RMDir "$INSTDIR"
SectionEnd
