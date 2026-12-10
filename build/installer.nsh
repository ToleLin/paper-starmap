; Custom NSIS include for electron-builder (nsis.include).
; Force a per-user install: skips the "Only for me / Anyone who uses this computer" page of the
; assisted installer, so no UAC prompt can ever be triggered.
!macro customInstallMode
  StrCpy $isForceCurrentInstall "1"
!macroend
