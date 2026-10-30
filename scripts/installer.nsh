; Folio's Windows installer additions (M19, D-042), included by electron-builder (nsis.include).
;
; electron-builder registers the .pdf association (ProgID Folio.Document, see
; electron-builder.yml). Windows lists an app in Settings > Default apps only when
; it also declares its capabilities under RegisteredApplications, so Folio does
; that here. Windows never lets an app make itself the default: the owner picks
; Folio there (Preferences > Make Folio the Default PDF App opens that page).
; SHCTX is HKCU for a per-user install and HKLM for a per-machine one.

!macro customInstall
  WriteRegStr SHCTX "Software\Folio\Capabilities" "ApplicationName" "Folio"
  WriteRegStr SHCTX "Software\Folio\Capabilities" "ApplicationDescription" "A personal PDF editor that works offline."
  WriteRegStr SHCTX "Software\Folio\Capabilities\FileAssociations" ".pdf" "Folio.Document"
  WriteRegStr SHCTX "Software\RegisteredApplications" "Folio" "Software\Folio\Capabilities"
  ; Tell Explorer the associations changed.
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
!macroend

!macro customUnInstall
  DeleteRegValue SHCTX "Software\RegisteredApplications" "Folio"
  DeleteRegKey SHCTX "Software\Folio\Capabilities"
  DeleteRegKey /ifempty SHCTX "Software\Folio"
!macroend
