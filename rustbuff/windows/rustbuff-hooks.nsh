!define HOOK_FILE_DIR "${__FILEDIR__}"
!define CLI_BINARY "${HOOK_FILE_DIR}\..\..\target\release\rustbuff-cli.exe"
!define LAUNCHER_BINARY "${HOOK_FILE_DIR}\..\..\target\release\rustbuff-cli-launcher.exe"
!define CLI_ICON "${HOOK_FILE_DIR}\..\icons\icon.ico"
!define CLI_APP_ID "Rustbuff.CLI"

; Sets the Rustbuff CLI AppUserModelID on a shortcut so Windows toasts show
; the correct name and icon.
!macro SetCliShortcutAppId shortcut
  !insertmacro ComHlpr_CreateInProcInstance ${CLSID_ShellLink} ${IID_IShellLink} r0 ""
  ${If} $0 P<> 0
    ${IUnknown::QueryInterface} $0 '("${IID_IPersistFile}",.r1)'
    ${If} $1 P<> 0
      Push "${shortcut}"
      ${IPersistFile::Load} $1 '(s, ${STGM_READWRITE})'
      ${IUnknown::QueryInterface} $0 '("${IID_IPropertyStore}",.r2)'
      ${If} $2 P<> 0
        System::Call 'Oleaut32::SysAllocString(w "${CLI_APP_ID}") p.r3'
        System::Call '*${SYSSTRUCT_PROPERTYKEY}(${PKEY_AppUserModel_ID})p.r4'
        System::Call '*${SYSSTRUCT_PROPVARIANT}(${VT_LPWSTR},,&i${NSIS_PTR_SIZE} $3)p.r5'
        ${IPropertyStore::SetValue} $2 '($4,$5)'
        System::Call 'Oleaut32::SysFreeString(p r3)'
        System::Free $4
        System::Free $5
        ${IPropertyStore::Commit} $2 ""
        ${IUnknown::Release} $2 ""
        Push "${shortcut}"
        ${IPersistFile::Save} $1 '(s,1)'
      ${EndIf}
      ${IUnknown::Release} $1 ""
    ${EndIf}
    ${IUnknown::Release} $0 ""
  ${EndIf}
!macroend

!macro NSIS_HOOK_POSTINSTALL
  SetOutPath "$INSTDIR"
  File "${CLI_BINARY}"
  File "${LAUNCHER_BINARY}"
  File /oname=rustbuff-cli.ico "${CLI_ICON}"
  CreateDirectory "$SMPROGRAMS\$AppStartMenuFolder"
  CreateShortcut "$SMPROGRAMS\$AppStartMenuFolder\Rustbuff CLI.lnk" "$INSTDIR\rustbuff-cli-launcher.exe" "" "$INSTDIR\rustbuff-cli.ico" 0 "" "" "Rustbuff CLI"
  !insertmacro SetCliShortcutAppId "$SMPROGRAMS\$AppStartMenuFolder\Rustbuff CLI.lnk"
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  Delete "$SMPROGRAMS\$AppStartMenuFolder\Rustbuff CLI.lnk"
  RMDir "$SMPROGRAMS\$AppStartMenuFolder"
  Delete "$INSTDIR\rustbuff-cli-launcher.exe"
  Delete "$INSTDIR\rustbuff-cli.exe"
  Delete "$INSTDIR\rustbuff-cli.ico"
!macroend
