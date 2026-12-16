!define HOOK_FILE_DIR "${__FILEDIR__}"
!define CLI_BINARY "${HOOK_FILE_DIR}\..\..\target\release\rustbuff-cli.exe"

!macro NSIS_HOOK_POSTINSTALL
  SetOutPath "$INSTDIR"
  File "${CLI_BINARY}"
  CreateDirectory "$SMPROGRAMS\$AppStartMenuFolder"
  CreateShortcut "$SMPROGRAMS\$AppStartMenuFolder\Rustbuff CLI.lnk" "$INSTDIR\rustbuff-cli.exe"
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  Delete "$SMPROGRAMS\$AppStartMenuFolder\Rustbuff CLI.lnk"
  RMDir "$SMPROGRAMS\$AppStartMenuFolder"
  Delete "$INSTDIR\rustbuff-cli.exe"
!macroend
