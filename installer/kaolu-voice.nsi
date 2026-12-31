; =============================================================================
; Kaolu Voice — Windows Standalone NSIS Installer (kaolu-voice.nsi)
; =============================================================================
; Per-user Modern UI 2 installer (zero UAC required to install) into:
;   %LOCALAPPDATA%\Programs\Kaolu Voice
; Supports all 15 official Kaona languages via kaona-i18n.nsh and persists the
; chosen installer language so Kaolu Voice opens in that language on 1st run.
;
; Compile example:
;   makensis /DVERSION=2.4.0 /DSOURCE_DIR="..\dist-release\win-unpacked" /DOUT_FILE="..\dist-release\Kaolu-Voice-Setup-2.4.0.exe" kaolu-voice.nsi
; =============================================================================

Unicode True
SetCompressor /SOLID lzma
SetCompressorDictSize 64

!ifndef VERSION
  !define VERSION "2.14.0"
!endif
!ifndef SOURCE_DIR
  !define SOURCE_DIR "..\dist-release\win-unpacked"
!endif
!ifndef OUT_FILE
  !define OUT_FILE "..\dist-release\Kaolu-Voice-Setup-${VERSION}.exe"
!endif

!define APP_NAME "Kaolu Voice"
!define APP_EXE "Kaolu Voice.exe"
!define APP_PUBLISHER "Kaonaya"
; Site address of the build (makensis /DAPP_URL=…); without one the uninstall entry has no link.
!ifndef APP_URL
  !define APP_URL ""
!endif
!define UNINSTALL_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\KaoluVoice"

; Former name of the app: its install is replaced by this one, its data stays where it is
; (the app copies it at its first start, electron/legacy-migration.cjs).
!define FORMER_NAME "Kaona Speech"
!define FORMER_EXE "Kaona Speech.exe"
!define FORMER_KEY "Software\KaonaSpeech"
!define FORMER_DATA "$LOCALAPPDATA\KaonaSpeech"

Name "${APP_NAME} ${VERSION}"
OutFile "${OUT_FILE}"
InstallDir "$LOCALAPPDATA\Programs\Kaolu Voice"
InstallDirRegKey HKCU "Software\KaoluVoice" "InstallDir"
RequestExecutionLevel user

; Métadonnées de l'installeur, éditeur Kaonaya
VIProductVersion "${VERSION}.0"
VIAddVersionKey /LANG=0 "ProductName" "${APP_NAME}"
VIAddVersionKey /LANG=0 "CompanyName" "${APP_PUBLISHER}"
VIAddVersionKey /LANG=0 "LegalCopyright" "© Lucas Moreau (Kaonaya)"
VIAddVersionKey /LANG=0 "FileDescription" "${APP_NAME} Setup"
VIAddVersionKey /LANG=0 "FileVersion" "${VERSION}"
VIAddVersionKey /LANG=0 "ProductVersion" "${VERSION}"
BrandingText "${APP_NAME} v${VERSION} — Kaolu Suite"

!include "MUI2.nsh"
!include "FileFunc.nsh"

!define MUI_ABORTWARNING
!if /FileExists "..\apps\desktop\electron\icon.ico"
  !define MUI_ICON "..\apps\desktop\electron\icon.ico"
  !define MUI_UNICON "..\apps\desktop\electron\icon.ico"
!endif

; --- Installer Pages (must precede MUI_LANGUAGE in kaona-i18n.nsh) ---
!insertmacro MUI_PAGE_WELCOME
; Le dossier choisi finit toujours par « \Kaolu Voice », pour que la
; désinstallation ne vide jamais un dossier existant de l'utilisateur.
!define MUI_PAGE_CUSTOMFUNCTION_LEAVE ForceAppSubdir
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
; À une première installation, « Lancer Kaolu Voice » est décoché (l'appli
; démarre des hooks clavier et plusieurs processus) ; il reste coché pour une mise à jour, que
; l'installeur fait en fermant Kaolu Voice. En silencieux (/S), cette page n'existe pas : rien n'est lancé.
Var IsUpdate
!define MUI_FINISHPAGE_RUN "$INSTDIR\${APP_EXE}"
!define MUI_FINISHPAGE_RUN_TEXT "${APP_NAME}"
!define MUI_PAGE_CUSTOMFUNCTION_SHOW FinishShow
!insertmacro MUI_PAGE_FINISH

; --- Uninstaller Pages ---
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES

; --- 15 Official Kaona Languages + customInit / customInstall ---
!include "kaona-i18n.nsh"

; Folder of the install at the former name, checked before anything is removed there; empty when none.
Var FormerDir

!macro FIND_FORMER_DIR
  ReadRegStr $FormerDir HKCU "${FORMER_KEY}" "InstallDir"
  StrCpy $0 "$FormerDir" "" -13
  StrCmp $0 "\${FORMER_NAME}" 0 +2
  IfFileExists "$FormerDir\${FORMER_EXE}" +2 0
    StrCpy $FormerDir ""
!macroend

Function .onInit
  !insertmacro FIND_FORMER_DIR
  ; An existing install (its folder is recorded before any file is copied) means an update.
  ReadRegStr $IsUpdate HKCU "Software\KaoluVoice" "InstallDir"
  StrCmp $IsUpdate "" 0 init_done
  StrCmp $FormerDir "" init_done
    ; Update from the former name: next to it, unless a folder was given (/D=).
    StrCpy $IsUpdate "$FormerDir"
    StrCmp $INSTDIR "$LOCALAPPDATA\Programs\Kaolu Voice" 0 init_done
    ${GetParent} "$FormerDir" $0
    StrCpy $INSTDIR "$0\Kaolu Voice"
  init_done:
  !insertmacro customInit
FunctionEnd

; One-step update from the app (engine/updater.py: installer /S /RELAUNCH): once the files are
; replaced, the new version starts by itself. A normal install keeps the "run" box of its last page.
Function .onInstSuccess
  ${GetParameters} $R0
  ${GetOptions} $R0 "/RELAUNCH" $R1
  IfErrors kaona_no_relaunch
  Exec '"$INSTDIR\${APP_EXE}"'
  kaona_no_relaunch:
FunctionEnd

Function FinishShow
  StrCmp $IsUpdate "" 0 +2
    SendMessage $mui.FinishPage.Run 0x00F1 0 0 ; BM_SETCHECK, BST_UNCHECKED
FunctionEnd

; No taskkill. The running app is asked to quit through a file it
; watches (quit-request in its data folder, electron/main.cjs: the current one, or the former
; one until the data has been copied); it then stops its
; engine itself. "Still running" = its exe cannot be opened for writing. After 15 s the user
; is asked to close it (silent mode: the setup stops, nothing is overwritten).
!macro KAONA_CLOSE_APP_FUNC UN
; $R3: the exe to wait for.
Function ${UN}CloseRunningApp
  IfFileExists "$R3" 0 kca_done
  kca_try:
  ClearErrors
  FileOpen $R0 "$R3" a
  IfErrors 0 kca_closed
  CreateDirectory "$LOCALAPPDATA\KaoluVoice"
  FileOpen $R1 "$LOCALAPPDATA\KaoluVoice\quit-request" w
  FileClose $R1
  IfFileExists "${FORMER_DATA}\*.*" 0 kca_asked
    FileOpen $R1 "${FORMER_DATA}\quit-request" w
    FileClose $R1
  kca_asked:
  StrCpy $R2 0
  kca_wait:
    Sleep 500
    ClearErrors
    FileOpen $R0 "$R3" a
    IfErrors 0 kca_closed
    IntOp $R2 $R2 + 1
    IntCmp $R2 30 0 kca_wait 0
  Delete "$LOCALAPPDATA\KaoluVoice\quit-request"
  Delete "${FORMER_DATA}\quit-request"
  MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "$(KAONA_CLOSE_APP)" /SD IDCANCEL IDRETRY kca_try
  Abort
  kca_closed:
  FileClose $R0
  Delete "$LOCALAPPDATA\KaoluVoice\quit-request"
  Delete "${FORMER_DATA}\quit-request"
  ; Let the last helper processes of the app release their files.
  Sleep 800
  kca_done:
FunctionEnd
!macroend
!insertmacro KAONA_CLOSE_APP_FUNC ""
!insertmacro KAONA_CLOSE_APP_FUNC "un."

Function ForceAppSubdir
  StrCpy $0 "$INSTDIR" "" -12
  StrCmp $0 "\Kaolu Voice" done
  ; The folder of the former name is not reused: next to it.
  StrCpy $0 "$INSTDIR" "" -13
  StrCmp $0 "\${FORMER_NAME}" 0 add_subdir
    ${GetParent} "$INSTDIR" $INSTDIR
  add_subdir:
    StrCpy $INSTDIR "$INSTDIR\Kaolu Voice"
  done:
FunctionEnd

; « -- » avant le lien, pour qu'il ne puisse jamais être lu comme une option.
!macro KAONA_LINK SCHEME
  WriteRegStr HKCU "Software\Classes\${SCHEME}" "" "URL:Kaolu Voice Protocol"
  WriteRegStr HKCU "Software\Classes\${SCHEME}" "URL Protocol" ""
  WriteRegStr HKCU "Software\Classes\${SCHEME}\DefaultIcon" "" '"$INSTDIR\${APP_EXE}",0'
  WriteRegStr HKCU "Software\Classes\${SCHEME}\shell\open\command" "" '"$INSTDIR\${APP_EXE}" -- "%1"'
!macroend

; Shortcuts and uninstall entries left by the versions at the former names.
!macro REMOVE_FORMER_ENTRIES
  Delete "$DESKTOP\Kaona Flow.lnk"
  Delete "$DESKTOP\Kaona Speech.lnk"
  RMDir /r "$SMPROGRAMS\Kaona Flow"
  RMDir /r "$SMPROGRAMS\Kaona Speech"
  DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\KaonaFlow"
  DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\KaonaSpeech"
!macroend

Section "Kaolu Voice" SecMain
  SectionIn RO

  ; Close a running Kaolu Voice cleanly (it stops its engine itself), without taskkill.
  StrCpy $R3 "$INSTDIR\${APP_EXE}"
  Call CloseRunningApp
  StrCmp $FormerDir "" +3
    StrCpy $R3 "$FormerDir\${FORMER_EXE}"
    Call CloseRunningApp

  ; Since 2.4.2 the app ships as resources\app.asar: remove the loose resources\app of an older
  ; install (the OnlyLoadAppFromAsar fuse already ignores it) and a stale unpacked folder.
  RMDir /r "$INSTDIR\resources\app"
  RMDir /r "$INSTDIR\resources\app.asar.unpacked"

  SetOutPath "$INSTDIR"
  File /r "${SOURCE_DIR}\*.*"

  ; Persist install directory & chosen installer language (15-language sync)
  WriteRegStr HKCU "Software\KaoluVoice" "InstallDir" "$INSTDIR"
  WriteRegStr HKCU "Software\KaoluVoice" "Version" "${VERSION}"
  !insertmacro customInstall

  ; Register the kaonaspeech:// and kaoluvoice:// links (QR code, microphone of the phone).
  !insertmacro KAONA_LINK "kaonaspeech"
  !insertmacro KAONA_LINK "kaoluvoice"

  ; Create Start Menu & Desktop shortcuts
  CreateDirectory "$SMPROGRAMS\${APP_NAME}"
  CreateShortcut "$SMPROGRAMS\${APP_NAME}\${APP_NAME}.lnk" "$INSTDIR\${APP_EXE}" "" "$INSTDIR\${APP_EXE}" 0
  CreateShortcut "$SMPROGRAMS\${APP_NAME}\Uninstall ${APP_NAME}.lnk" "$INSTDIR\Uninstall Kaolu Voice.exe"
  CreateShortcut "$DESKTOP\${APP_NAME}.lnk" "$INSTDIR\${APP_EXE}" "" "$INSTDIR\${APP_EXE}" 0

  ; Write Uninstaller & Add/Remove Programs metadata
  WriteUninstaller "$INSTDIR\Uninstall Kaolu Voice.exe"

  ${GetSize} "$INSTDIR" "/S=0K" $0 $1 $2
  IntFmt $0 "0x%08X" $0

  !insertmacro REMOVE_FORMER_ENTRIES
  ; The new files are in place: the former program folder goes (checked in FIND_FORMER_DIR).
  StrCmp $FormerDir "" former_removed
  ; Not when the new folder is that one or inside it.
  StrLen $R4 "$FormerDir\"
  StrCpy $R5 "$INSTDIR\" $R4
  StrCmp $R5 "$FormerDir\" former_removed
    SetOutPath "$INSTDIR"
    RMDir /r "$FormerDir"
  former_removed:
  DeleteRegKey HKCU "${FORMER_KEY}"

  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayName" "${APP_NAME}"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "Publisher" "${APP_PUBLISHER}"
  !if "${APP_URL}" != ""
    WriteRegStr HKCU "${UNINSTALL_KEY}" "URLInfoAbout" "${APP_URL}"
  !endif
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayIcon" '"$INSTDIR\${APP_EXE}",0'
  WriteRegStr HKCU "${UNINSTALL_KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "UninstallString" '"$INSTDIR\Uninstall Kaolu Voice.exe"'
  WriteRegStr HKCU "${UNINSTALL_KEY}" "QuietUninstallString" '"$INSTDIR\Uninstall Kaolu Voice.exe" /S'
  WriteRegDWORD HKCU "${UNINSTALL_KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNINSTALL_KEY}" "NoRepair" 1
  WriteRegDWORD HKCU "${UNINSTALL_KEY}" "EstimatedSize" "$0"
SectionEnd

Section "Uninstall"
  StrCpy $R3 "$INSTDIR\${APP_EXE}"
  Call un.CloseRunningApp

  ; Retirer le pont UIPI élevé s'il est installé (une demande UAC) : la tâche
  ; planifiée (schtasks /End arrête aussi son processus, sans taskkill), et l'exécutable copié dans Program Files\Kaolu Voice\UipiBridge.
  ; La tâche se détecte en ouvrant son fichier en lecture, sans plugin (celui qui
  ; lançait schtasks /Query était déposé dans %TEMP% à chaque désinstallation).
  ; « Sysnative » : l'installeur est en 32 bits. IfFileExists ne convient pas : sans droits
  ; administrateur, le dossier Tasks ne se liste pas.
  StrCpy $2 "0"
  ClearErrors
  FileOpen $0 "$WINDIR\Sysnative\Tasks\KaoluVoiceUIPIBridge" r
  IfErrors no_bridge_task
    FileClose $0
    StrCpy $2 "1"
  no_bridge_task:
  ClearErrors
  FileOpen $0 "$WINDIR\Sysnative\Tasks\KaonaSpeechUIPIBridge" r
  IfErrors no_former_task
    FileClose $0
    StrCpy $2 "1"
  no_former_task:
  IfFileExists "$PROGRAMFILES64\Kaolu Voice\UipiBridge\*.*" 0 +2
    StrCpy $2 "1"
  IfFileExists "$PROGRAMFILES64\Kaona Speech\UipiBridge\*.*" 0 +2
    StrCpy $2 "1"
  StrCmp $2 "1" 0 +2
    ExecShellWait "runas" "$SYSDIR\cmd.exe" '/C ""$SYSDIR\schtasks.exe" /End /TN KaoluVoiceUIPIBridge & "$SYSDIR\schtasks.exe" /Delete /TN KaoluVoiceUIPIBridge /F & rmdir /S /Q "$PROGRAMFILES64\Kaolu Voice\UipiBridge" & rmdir "$PROGRAMFILES64\Kaolu Voice" & "$SYSDIR\schtasks.exe" /End /TN KaonaSpeechUIPIBridge & "$SYSDIR\schtasks.exe" /Delete /TN KaonaSpeechUIPIBridge /F & rmdir /S /Q "$PROGRAMFILES64\Kaona Speech\UipiBridge" & rmdir "$PROGRAMFILES64\Kaona Speech""' SW_HIDE
  ; (cmd retire la première et la dernière guillemet de la ligne : d'où la paire en plus.)

  Delete "$DESKTOP\${APP_NAME}.lnk"
  RMDir /r "$SMPROGRAMS\${APP_NAME}"
  ; On ne vide le dossier que s'il s'agit bien d'une installation de Kaolu Voice
  ; (nom « \Kaolu Voice » et exécutable présent). Sinon, on retire seulement nos fichiers.
  StrCpy $0 "$INSTDIR" "" -12
  StrCmp $0 "\Kaolu Voice" 0 partial_remove
  IfFileExists "$INSTDIR\${APP_EXE}" 0 partial_remove
    RMDir /r "$INSTDIR"
    Goto removed
  partial_remove:
    Delete "$INSTDIR\${APP_EXE}"
    Delete "$INSTDIR\Uninstall Kaolu Voice.exe"
    RMDir /r "$INSTDIR\resources"
    RMDir /r "$INSTDIR\locales"
    RMDir "$INSTDIR"
  removed:

  DeleteRegKey HKCU "${UNINSTALL_KEY}"
  DeleteRegKey HKCU "Software\Classes\kaonaspeech"
  DeleteRegKey HKCU "Software\Classes\kaoluvoice"
  DeleteRegKey HKCU "Software\KaoluVoice"
SectionEnd
