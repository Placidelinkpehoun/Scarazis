; Name shown by Windows in "Open with" / "Choose an app" (overrides the cached exe description).
!macro customInstall
  WriteRegStr HKCU "Software\Classes\Applications\Scarazis.exe" "FriendlyAppName" "Scarazis"
  WriteRegStr HKCU "Software\Classes\Local Settings\Software\Microsoft\Windows\Shell\MuiCache" "$INSTDIR\Scarazis.exe.FriendlyAppName" "Scarazis"
!macroend

!macro customUnInstall
  DeleteRegKey HKCU "Software\Classes\Applications\Scarazis.exe"
  DeleteRegValue HKCU "Software\Classes\Local Settings\Software\Microsoft\Windows\Shell\MuiCache" "$INSTDIR\Scarazis.exe.FriendlyAppName"
!macroend
