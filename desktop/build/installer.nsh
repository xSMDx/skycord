; Extra steps for the Windows installer, pulled in by electron-builder.yml (nsis.include).
;
; An update is this installer run again, silently, by electron-updater. It replaces Skycord.exe,
; and with it the icon, but Windows keeps showing the old one on pinned taskbar buttons, the Start
; menu and desktop shortcuts until it rebuilds its icon cache, which can take days. Telling the
; shell that associations changed (SHCNE_ASSOCCHANGED, 0x08000000) makes it refresh them at once,
; so a new icon appears the moment the update lands.
!macro customInstall
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
  ; SHChangeNotify alone did not reach the taskbar's pinned button after the 0.20.99 update.
  ; ie4uinit -show (Windows 10 and 11) rebuilds the per-user icon cache; it is harmless if absent.
  nsExec::Exec '"$SYSDIR\ie4uinit.exe" -show'

  ; "Open Skycord when you sign in to Windows" is a Run entry holding the path of the installed exe.
  ; If Skycord was reinstalled somewhere else, that entry still points at the old folder, and the app
  ; cannot fix it: Electron only lists entries for the executable that is running. The old uninstaller
  ; runs with --updated on a normal install, a manual reinstall included, so the entry survives it. A
  ; clean reinstall with --delete-app-data removes the entry instead, and then this creates nothing.
  ; Re-point an entry that exists, never create one, so the user's choice is kept either way. The value
  ; is the quoted path with no arguments, the same form Electron writes, so Electron recognises it.
  ReadRegStr $0 HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "xyz.skycord.desktop"
  ${if} $0 != ""
    WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "xyz.skycord.desktop" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}"'
  ${endIf}
!macroend

; The sign-in entry belongs to the user's choice, not to the files, so only a real uninstall removes
; it. An update runs the old uninstaller with --updated, and deleting it then would switch the option
; off at every update. StartupApproved is where Windows records the Task Manager on/off state.
!macro customUnInstall
  ${ifNot} ${isUpdated}
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "xyz.skycord.desktop"
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run" "xyz.skycord.desktop"
  ${endIf}
!macroend
