Unicode True
!include "MUI2.nsh"
!include "nsDialogs.nsh"
!include "x64.nsh"
!include "FileFunc.nsh"
Name "Unmute"
Caption "Установка Unmute"
OutFile "..\dist\Unmute-Setup.exe"
InstallDir "$LOCALAPPDATA\Programs\Unmute"
RequestExecutionLevel user
AutoCloseWindow true
AllowSkipFiles off
SetCompressor /SOLID lzma
!define MUI_ICON "..\assets\icon_black.ico"
!define MUI_UNICON "..\assets\icon_black.ico"
!define KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\Unmute"
VIProductVersion "2.6.0.0"
VIAddVersionKey "ProductName" "Unmute"
VIAddVersionKey "FileDescription" "Unmute для Windows x64"
VIAddVersionKey "FileVersion" "2.6.0"
VIAddVersionKey "LegalCopyright" "Unmute contributors / MIT"
Var Smoke
Var DesktopLink
Var RunNow
Page custom Welcome SaveOptions
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "Russian"
Function .onInit
 ${IfNot} ${RunningX64}
 MessageBox MB_ICONSTOP "Нужна 64-разрядная версия Windows." /SD IDOK
 Abort
 ${EndIf}
 StrCpy $INSTDIR "$LOCALAPPDATA\Programs\Unmute"
 ${GetParameters} $0
 IfSilent 0 normal
 StrCmp $0 "/S /TEST" +2
 Abort
 StrCpy $Smoke 1
 StrCpy $INSTDIR "$LOCALAPPDATA\Unmute-Setup-Smoke-Test"
 normal:
FunctionEnd
Function Welcome
 !insertmacro MUI_HEADER_TEXT "Unmute  2.6    /    Бета" "Яндекс Музыка и Spotify   •   Windows x64"
 nsDialogs::Create 1018
 Pop $0
 SetCtlColors $0 171717 FFFFFF
 ${NSD_CreateLabel} 12u 9u 275u 24u "Установить Unmute"
 Pop $1
 CreateFont $2 "Segoe UI" 16 700
 SendMessage $1 ${WM_SETFONT} $2 1
 SetCtlColors $1 141414 transparent
 ${NSD_CreateLabel} 12u 38u 271u 31u "После установки выберите плеер в Unmute. Приложение загрузит нужные компоненты при подключении."
 Pop $1
 SetCtlColors $1 393939 transparent
 ${NSD_CreateCheckbox} 12u 75u 274u 13u "Создать ярлык на рабочем столе"
 Pop $DesktopLink
 ${NSD_Check} $DesktopLink
 SetCtlColors $DesktopLink 171717 transparent
 ${NSD_CreateCheckbox} 12u 94u 274u 13u "Открыть Unmute после установки"
 Pop $RunNow
 ${NSD_Check} $RunNow
 SetCtlColors $RunNow 171717 transparent
 ${NSD_CreateLabel} 12u 119u 273u 19u "$INSTDIR"
 Pop $1
 SetCtlColors $1 656565 transparent
 GetDlgItem $1 $HWNDPARENT 1
 SendMessage $1 ${WM_SETTEXT} 0 "STR:Установить"
 nsDialogs::Show
FunctionEnd
Function SaveOptions
 ${NSD_GetState} $RunNow $RunNow
 ${NSD_GetState} $DesktopLink $DesktopLink
FunctionEnd
Section
 SetShellVarContext current
 SetOutPath "$INSTDIR"
 ClearErrors
 IfFileExists "$INSTDIR\Unmute.new" blocked
 IfFileExists "$INSTDIR\Unmute.previous" blocked
 SetOverwrite on
 File /oname=Unmute.new "..\dist\Unmute.exe"
 IfErrors fail
 IfFileExists "$INSTDIR\Unmute.exe" 0 replace
 IfFileExists "$INSTDIR\Uninstall.exe" 0 fail
 ClearErrors
 Rename "$INSTDIR\Unmute.exe" "$INSTDIR\Unmute.previous"
 IfErrors fail
 replace:
 ClearErrors
 Rename "$INSTDIR\Unmute.new" "$INSTDIR\Unmute.exe"
 IfErrors rollback
 WriteUninstaller "$INSTDIR\Uninstall.exe"
 IfErrors rollback
 File "..\LICENSE"
 File "..\cmd\F_ckCensor\NOTICES.txt"
 Delete "$INSTDIR\Unmute.previous"
 StrCmp $Smoke 1 end
 CreateShortcut "$SMPROGRAMS\Unmute.lnk" "$INSTDIR\Unmute.exe"
 StrCmp $DesktopLink 1 0 register
 CreateShortcut "$DESKTOP\Unmute.lnk" "$INSTDIR\Unmute.exe"
 register:
 WriteRegStr HKCU "${KEY}" "DisplayName" "Unmute"
 WriteRegStr HKCU "${KEY}" "Publisher" "uvi0n"
 WriteRegStr HKCU "${KEY}" "DisplayVersion" "2.6.0"
 WriteRegStr HKCU "${KEY}" "DisplayIcon" "$INSTDIR\Unmute.exe"
 WriteRegStr HKCU "${KEY}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
 WriteRegStr HKCU "${KEY}" "URLInfoAbout" "https://github.com/uvi0n/Unmute"
 WriteRegDWORD HKCU "${KEY}" "NoModify" 1
 WriteRegDWORD HKCU "${KEY}" "NoRepair" 1
 StrCmp $RunNow 1 0 end
 Exec '"$INSTDIR\Unmute.exe"'
 Goto end
 rollback:
 Delete "$INSTDIR\Unmute.exe"
 Rename "$INSTDIR\Unmute.previous" "$INSTDIR\Unmute.exe"
 fail:
 Delete "$INSTDIR\Unmute.new"
 blocked:
 MessageBox MB_ICONSTOP "Закройте Unmute через значок в трее и проверьте папку установки." /SD IDOK
 SetErrorLevel 1
 Abort
 end:
SectionEnd
Section "Uninstall"
 SetShellVarContext current
 StrCmp $INSTDIR "$LOCALAPPDATA\Unmute-Setup-Smoke-Test" removeFiles
 StrCmp $INSTDIR "$LOCALAPPDATA\Programs\Unmute" 0 skip
 removeFiles:
 ClearErrors
 Delete "$INSTDIR\Unmute.exe"
 IfErrors 0 +4
 MessageBox MB_ICONSTOP "Сначала закройте Unmute через значок в трее." /SD IDOK
 SetErrorLevel 1
 Abort
 StrCmp $INSTDIR "$LOCALAPPDATA\Unmute-Setup-Smoke-Test" cleanup
 ReadRegStr $0 HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "F_ckCensor"
 StrCmp $0 '"$INSTDIR\Unmute.exe" --tray' 0 +2
 DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "F_ckCensor"
 DeleteRegKey HKCU "${KEY}"
 Delete "$SMPROGRAMS\Unmute.lnk"
 Delete "$DESKTOP\Unmute.lnk"
 cleanup:
 Delete "$INSTDIR\LICENSE"
 Delete "$INSTDIR\NOTICES.txt"
 Delete "$INSTDIR\Uninstall.exe"
 RMDir "$INSTDIR"
 skip:
SectionEnd
