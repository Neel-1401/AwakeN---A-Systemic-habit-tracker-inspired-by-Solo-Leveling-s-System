; Added to electron-builder's installer and uninstaller.

; electron-builder leaves these two out when customCheckAppRunning is defined.
!include "getProcessInfo.nsh"
Var pid

; Before updating or uninstalling: ask the copy in the tray to quit, and wait until it has (10 seconds
; at most, see src/main/index.ts). After that, electron-builder's own check closes anything left.
!macro customCheckAppRunning
  ${if} ${FileExists} "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
    ExecWait '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" --quit'
    ClearErrors
  ${endIf}
  !insertmacro IS_POWERSHELL_AVAILABLE
  !insertmacro _CHECK_APP_RUNNING
!macroend

; "Start AwakeN when I sign in" is stored by Windows under the app ID. An update keeps it.
!macro customUnInstall
  ${ifNot} ${isUpdated}
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "${APP_ID}"
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run" "${APP_ID}"
    ClearErrors
  ${endIf}
!macroend
