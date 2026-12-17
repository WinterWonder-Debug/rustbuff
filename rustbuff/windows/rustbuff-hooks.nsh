!define HOOK_FILE_DIR "${__FILEDIR__}"
!define CLI_BINARY "${HOOK_FILE_DIR}\..\..\target\release\rustbuff-cli.exe"
!define LAUNCHER_BINARY "${HOOK_FILE_DIR}\..\..\target\release\rustbuff-cli-launcher.exe"

!macro NSIS_HOOK_POSTINSTALL
  SetOutPath "$INSTDIR"
  File "${CLI_BINARY}"
  File "${LAUNCHER_BINARY}"
  CreateDirectory "$SMPROGRAMS\$AppStartMenuFolder"
  CreateShortcut "$SMPROGRAMS\$AppStartMenuFolder\Rustbuff CLI.lnk" "$INSTDIR\rustbuff-cli-launcher.exe"
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  Delete "$SMPROGRAMS\$AppStartMenuFolder\Rustbuff CLI.lnk"
  RMDir "$SMPROGRAMS\$AppStartMenuFolder"
  Delete "$INSTDIR\rustbuff-cli-launcher.exe"
  Delete "$INSTDIR\rustbuff-cli.exe"
!macroend
