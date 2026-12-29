; PaperTidy's Windows installer additions (M19, D-042), included by electron-builder (nsis.include).
;
; electron-builder registers the .pdf association (ProgID PaperTidy.Document, see
; electron-builder.yml). Windows lists an app in Settings > Default apps only when
; it also declares its capabilities under RegisteredApplications, so PaperTidy does
; that here. Windows never lets an app make itself the default: the owner picks
; PaperTidy there (Preferences > Make PaperTidy the Default PDF App opens that page).
; SHCTX is HKCU for a per-user install and HKLM for a per-machine one.

!macro customInstall
  WriteRegStr SHCTX "Software\PaperTidy\Capabilities" "ApplicationName" "PaperTidy"
  WriteRegStr SHCTX "Software\PaperTidy\Capabilities" "ApplicationDescription" "A free, private PDF editor that works offline."
  WriteRegStr SHCTX "Software\PaperTidy\Capabilities\FileAssociations" ".pdf" "PaperTidy.Document"
  WriteRegStr SHCTX "Software\RegisteredApplications" "PaperTidy" "Software\PaperTidy\Capabilities"
  ; Tell Explorer the associations changed.
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
!macroend

!macro customUnInstall
  DeleteRegValue SHCTX "Software\RegisteredApplications" "PaperTidy"
  DeleteRegKey SHCTX "Software\PaperTidy\Capabilities"
  DeleteRegKey /ifempty SHCTX "Software\PaperTidy"
!macroend
