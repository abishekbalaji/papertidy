# PaperTidy Roadmap

Modules are ordered by dependency and usefulness.
- After **Phase 1** you have a solid reader.
- After **Phase 2** PaperTidy replaces most everyday Acrobat use.
- **Phase 3** adds the power tools.
- **Phase 4** is polish and shipping.

Every module follows the workflow in the project guide:

> plan → approval → slices → tests → evidence → docs updated

**"Interop check"** below means: save the output, then open it in Acrobat Reader, macOS Preview and Chrome and confirm it looks and behaves the same.

---

## Phase 1: Core reader

### M0: Foundation
**Goal:** the app shell opens a PDF and renders it, with all the plumbing in place and the riskiest technical assumptions proven.

**Setup**
- [x] Scaffold: electron-vite + React + TS strict + Tailwind + shadcn/ui, pnpm, ESLint + Prettier, Vitest, Playwright `_electron`
- [x] Security baseline: context isolation, sandbox, CSP, navigation/new-window blocking

**Plumbing**
- [x] Typed IPC contract in `shared/`: open dialog, read file, atomic save, recent files, settings
- [x] `viewWorker` and `jobWorker` loading MuPDF.js WASM from the local bundle, with Comlink APIs (one view worker per document, D-004). Minimum: `open(bytes, password?) → DocInfo`, `renderPage(docId, page, scale, rotation) → ImageBitmap`
- [x] Settings store (JSON in `userData`) and recent files

**Opening files**
- [x] Open via menu, drag-and-drop, command-line argument and OS "Open with" (macOS `open-file` event); single-instance lock forwards files to the running app (macOS `open-file` and a real file drop are manual QA)
- [x] Tabs: multiple documents open, each tab owns a `docId`
- [x] Password prompt for encrypted PDFs; wrong password handled
- [x] Error boundary + toast system; engine errors mapped to readable messages

**Spikes** (record results in DECISIONS.md)
- [x] MuPDF.js WASM loads in a Worker in dev **and** in a packaged build on the current OS (Windows; D-009)
- [x] Coordinate spaces used by MuPDF.js APIs (origin, y-direction, rotation handling)
- [x] Capability audit: which later modules MuPDF.js supports natively vs needs a workaround or extra library

**Test corpus** (`scripts/make-fixtures.ts`, run with `pnpm fixtures`)
- [x] Generate with MuPDF.js:
  - simple text
  - 500-page and 1500-page docs
  - mixed page sizes
  - rotated pages and non-zero CropBox
  - user-password encrypted
  - owner-password restricted
  - form with every field type
  - annotated doc
  - doc with outline
  - doc with attachments
  - image-only "scanned" doc (render text pages to images, rebuild as PDF)
  - huge embedded images
  - known "secret" strings (for redaction tests)
- [ ] Manually added (document source and license): **open**, see `tests/fixtures/README.md`
  - a real scanned document
  - a truncated/corrupted file
  - non-Latin fonts
  - a PDF with XFA

**Acceptance**
- `pnpm dev` opens the app, and a PDF renders crisply on a HiDPI screen.
- An encrypted file prompts for a password.
- A corrupted file shows an error without crashing.
- `pnpm build:<current OS>` produces an app that still opens PDFs.

---

### M1: Viewer
**Goal:** smooth, Acrobat-grade reading.

**Rendering**
- [x] Continuous vertical scroll with virtualization: only visible pages ± buffer are rendered; placeholders are sized from page dimensions
- [x] Progressive render: fast low-res pass first, then sharp; LRU render cache with a memory budget setting (`renderCacheMB` in settings; no settings UI until M19)
- [x] Correct handling of `/Rotate`, CropBox offsets and mixed page sizes

**Zoom and layout**
- [x] Zoom in/out, presets, fit width, fit page, actual size
- [x] Ctrl/Cmd + scroll and trackpad pinch zoom, anchored at the cursor (real trackpad pinch is manual QA)
- [x] Layouts: single page, continuous, two-page spread (with "cover page" option)
- [x] View-only rotation (does not modify the file)

**Navigation**
- [x] Page number input, first/prev/next/last
- [x] Keyboard: PgUp/PgDn, Home/End, arrows, Space
- [x] Sidebar: lazy thumbnails, outline/bookmarks tree (click to jump)
- [x] Links: internal links jump to the target; external links ask for confirmation, then open in the system browser; hover cursor
- [x] Back/forward view history (Alt+Left / Alt+Right) after links, outline and page jumps (added 2026-10-19, owner-approved)

**Reading comfort**
- [x] Dark UI theme, "night reading" page inversion, full-screen presentation mode (one page per screen, arrow keys)
- [x] Remember last page and zoom per file

**Acceptance**
- The 1500-page fixture scrolls without visible jank, and memory stays within budget.
- Zoom keeps the point under the cursor fixed.
- Thumbnails, outline and links work on fixtures.

---

### M2: Text selection, search and copy
**Selection and copy**
- [x] Text layer from MuPDF structured text (characters with quads)
- [x] Selection: drag across lines and pages; double-click word, triple-click line; select all on page
- [x] Copy to clipboard in sensible reading order; handle ligatures and end-of-line hyphens

**Search**
- [x] Find bar: incremental search, match count, next/prev, highlight all, case-sensitive and whole-word options
- [x] Search runs in a worker, streams results progressively and is cancellable
- [x] Search panel listing results with context snippets; click to jump

**Export**
- [x] Export all text as `.txt` / `.md` with page separators
- [x] Pages with no text layer show a hint suggesting OCR (hook for M11)

**Acceptance**
- Copied text matches the fixture's known text.
- Searching the 1500-page doc stays responsive and shows results as they're found.

---

### M3: Editing core (undo/redo, dirty state, save)
**Goal:** the safety net every later module depends on.

**Command system**
- [x] Command bus: every mutation goes through it
- [x] Per-document undo/redo stacks with labels in the Edit menu (e.g. "Undo Add Highlight")
- [x] Snapshot mechanism for destructive ops (temp dir, cleaned up on close/quit)

**Saving**
- [x] Dirty indicator in tab/title; prompt on closing a tab or quitting with unsaved changes
- [x] Save (atomic, `.bak` option), Save As, Save a Copy
- [x] Support both incremental and full-rewrite saves; incremental is required to keep existing signatures valid (M9)

**Recovery and external changes**
- [x] Crash recovery: periodic recovery copy in `userData`; offer to restore on the next launch
- [x] Detect external changes to an open file and offer to reload

**Acceptance**
- A test command (e.g. rotate page) undoes and redoes correctly.
- Saved output reopens in PaperTidy and passes the interop check.
- Killing the app mid-edit leads to a restore offer on relaunch.

---

## Phase 2: Everyday editing

### M4: Annotations
**Creating annotations**
- [x] Text markup from selection: highlight, underline, strikeout, squiggly; color palette
- [x] Sticky notes with popup and reply threads (`IRT`)
- [x] Free-text boxes: font, size, color, border, background
- [x] Ink pen with stroke smoothing, plus an ink eraser
- [x] Shapes: rectangle, ellipse, line, arrow, polyline, polygon
- [x] Stamps: built-in set (Approved, Draft, Confidential, etc.) and custom image stamps

**Editing and managing**
- [x] Select, move, resize, delete
- [x] Properties panel: color, opacity, stroke width, author, contents
- [x] Annotations sidebar: grouped by page, filter by type/author, click to jump
- [x] Annotations from other apps display and are editable where supported; unsupported types render read-only
- [x] Appearance streams generated for every annotation (so they render identically in every viewer)
- [x] Flatten annotations, all or selected (destructive, snapshot first)
- [x] Import/export annotations as XFDF
- [x] Default author name in settings

**Acceptance**
- Annotations made in PaperTidy pass the interop check.
- Annotations made in Acrobat/Preview display in PaperTidy.
- Everything is undoable and survives save/reopen.

---

### M5: Page organizer
**Basic page operations**
- [x] Organizer view: thumbnail grid, multi-select (Shift/Cmd/Ctrl), drag to reorder
- [x] Rotate (persists `/Rotate`), delete, duplicate, move to position
- [x] Insert a blank page with size picker
- [x] Insert pages from another PDF (range + position); drop a file onto the grid to insert

**Extracting and splitting**
- [x] Extract selected pages to a new PDF
- [x] Split by ranges (e.g. `1-3,5,8-`), every N pages, top-level bookmarks, or max file size

**Merging**
- [x] Merge dialog: file list, reorder, per-file page ranges
- [x] Source outlines kept as nested bookmarks

**Page geometry**
- [x] Crop: draw a crop box, apply to selected/all pages; auto-crop margins from the content bounding box
- [x] Resize pages to a standard size (A4, Letter) with content scaled and centered
- [x] N-up (2 or 4 pages per sheet)

**Other**
- [x] Interleave: merge odd/even duplex scans, with an option to reverse the second file
- [x] Edit page labels (e.g. roman numerals for front matter)

**Acceptance**
- Operations on the 500-page fixture feel instant.
- After reordering, internal links and bookmarks point to the right pages; links whose target was deleted are removed cleanly.
- Everything is undoable.

---

### M6: Forms
**Filling (Part A)**
- [x] Detect AcroForm fields and render widgets
- [x] Interactive filling:
  - text (single/multi-line, comb, max length)
  - checkbox
  - radio groups
  - dropdown
  - list box
- [x] Tab order navigation; field-highlight toggle; required-field indicator
- [x] Appearances regenerated on change, so filled values show in every viewer
- [x] Reset form; flatten form (bake values into page content)
- [x] Import/export form data as JSON and FDF/XFDF

**Limits**
- [x] Embedded form JavaScript (calculations, validation) is **never executed**; show a notice when present
- [x] XFA: detect it. Pure XFA shows a clear "not supported" message; hybrid forms use the AcroForm part.

**Form designer (Part B, can be deferred)**
- [x] Add text field, checkbox, radio group, dropdown and signature field
- [x] Set name, default value, required, font size

**Acceptance**
- The all-fields fixture can be filled, saved, and passes the interop check.
- Flattening produces a non-editable page that looks the same.

---

### M7: Fill & Sign (visual signatures)
**Fill tools**
- [x] "Fill & Sign" toolbar: typewriter text anywhere, date, checkmark, cross, dot

**Signature library**
- [x] Draw (smoothed strokes), type (bundled OFL script fonts), or import an image (auto-remove white background)
- [x] Separate initials
- [x] Stored locally; optionally encrypted with Electron `safeStorage`

**Placing**
- [x] Place, resize and rotate
- [x] Insert as a stamp annotation, with a "flatten on save" option

**Note:** these are visual signatures only. Cryptographic signing is M9.

**Acceptance**
- A signed page passes the interop check.
- The signature library persists across restarts.

---

### M8: Add and edit content
**Text and images**
- [x] Add a text box as page content (not an annotation): standard-14 fonts plus embedded TTF/OTF (bundled or system), size, color, alignment
- [x] Add PNG/JPG images; move/resize; delete or replace existing image objects on a page

**Links**
- [x] Add, edit and remove links (to a page or a URL)

**Page decorations**
- [x] Watermark: text or image, with opacity, rotation, position, page range, and behind/above content. Tagged (optional content/artifact) so PaperTidy can later remove its own watermarks.
- [x] Header/footer: left/center/right templates with tokens `{page}`, `{total}`, `{date}`, `{filename}`; margins; page ranges
- [x] Page numbers (preset of header/footer)
- [x] Bates numbering: prefix, start number, digits; across a set of files
- [x] Background color or image

**Acceptance**
- Added content passes the interop check.
- Added text is selectable and searchable.
- PaperTidy watermarks are removable.

---

## Phase 3: Power tools

### M9: Digital signatures (cryptographic)
**Setup**
- [x] Spike first: does MuPDF.js expose signing and verification? If not, use `@signpdf/*` in the main process. Record the decision.

**Identities**
- [x] Create a self-signed PKCS#12 identity, or import `.p12`/`.pfx`
- [x] Passphrase held in memory per session, or stored via `safeStorage` if I opt in

**Signing**
- [x] Sign into an existing signature field, or create a new one with a visible appearance (name, date, reason, optional M7 signature image)
- [x] Always save signed documents incrementally; explain this in the UI

**Verifying**
- [x] Signatures panel shows, for each signature:
  - integrity (unchanged since signing)
  - signer certificate details
  - trust status (self-signed/untrusted vs chained)
  - whether the document was modified after signing

**Out of scope:** RFC 3161 timestamps (they need a network TSA).

**Acceptance**
- A PaperTidy-signed PDF shows as intact (valid but untrusted, since self-signed) in Acrobat.
- PaperTidy detects edits made after signing.

---

### M10: Redaction and sanitize
**Marking**
- [x] Mark for redaction by drawn area, text selection, or whole page(s)
- [x] Search & redact: terms, regex, and editable presets (emails, phone numbers, URLs, card-number patterns, dates, custom ID patterns)
- [x] Review list: accept/reject each mark, preview

**Applying**
- [x] Apply removes:
  - text/glyphs
  - image pixels under the mark (or the whole image)
  - vector graphics
- [x] Fill color and optional overlay label
- [x] Verification report: after applying, re-extract text and confirm no marked string remains anywhere

**Sanitize** (each item optional)
- [x] Remove Info + XMP metadata
- [x] Remove hidden text (invisible, white-on-white, off-page)
- [x] Remove embedded files, JavaScript and actions
- [x] Remove comments and hidden layers
- [x] Discard previous incremental revisions

**Saving**
- [x] Redacted output is saved as a new file by default (`_redacted` suffix)
- [x] Always a full rewrite with garbage collection, **never incremental**, because old revisions would keep the content

**Acceptance**
After apply + save:
- The secret-string fixture's secrets are absent from extracted text.
- They are also absent from the raw bytes of a decompressed save (grep test).
- Partially redacted images have their pixels removed.

---

### M11: OCR (done on Windows, 2026-10-26)
**Detection and running**
- [x] Detect pages with no text layer (image-only)
- [x] tesseract.js worker pool (`cores − 1`), with language packs bundled locally and selectable in settings
- [x] Options: all pages / selected pages / skip pages that already have text / force redo
- [x] Per-page progress, cancellable

**Image preparation**
- [x] Render at 300 DPI
- [x] Optional deskew, auto-rotate (orientation detection) and contrast boost

**Output**
- [x] Invisible text layer (render mode 3) positioned from word boxes, each word scaled to fit its box; the original image is left untouched
- [x] Confidence report with low-confidence pages flagged

**Acceptance**
- The scanned fixture becomes searchable.
- Selecting OCR'd text highlights the right words.
- Copy returns the recognized text.

---

### M12: Optimize and compress (done on Windows, 2026-10-28)
**Analysis**
- [x] Size breakdown: images, fonts, content streams, metadata, other

**Lossless**
- [x] Garbage collection and object deduplication
- [x] Stream compression and object streams
- [x] Remove unused resources
- ~~Linearize ("fast web view")~~ cut: MuPDF no longer writes it, and PaperTidy is offline (D-006)

**Lossy**
- [x] Downsample images above a target DPI
- [x] JPEG recompression at a chosen quality
- [x] Optional grayscale conversion
- [x] Presets: High quality / Balanced / Smallest

**Implementation and output**
- [x] Spike: can MuPDF.js recompress images natively? If not: extract → re-encode → replace, or use Ghostscript if installed (optional).
- [x] Before/after size report; never output a larger file; never overwrite unless I choose to

**Acceptance**
- The scanned fixture shrinks substantially on Balanced and stays readable.
- Lossless mode passes a pixel-diff test against the original renders.

---

### M13: Security and properties (done on Windows, 2026-10-28)
**Encryption**
- [x] Encrypt with an open password and/or a permissions password + flags (print, copy, edit, annotate, fill forms). AES-256 by default.
- [x] Change or remove a password (the current password is required)

**Properties**
- [x] Document properties dialog shows:
  - title, author, subject, keywords
  - creator, producer, dates
  - PDF version, page sizes
  - fonts (embedded/subset)
  - file size
  - encryption and permissions
  - tagged and linearized status
- [x] Edit metadata, keeping Info and XMP in sync

**Acceptance**
- Encrypted output asks for the password in Acrobat, Preview and Chrome.
- Permissions are reported correctly.

---

### M14: Convert, export and create (done on Windows, 2026-10-29)
**Into PDF**
- [x] Images → PDF: multi-select, reorder, page size (fit image / A4 / Letter), margins, auto-orientation
- [x] Paste an image from the clipboard as a new page
- [x] Create a new blank PDF
- [x] Local HTML file → PDF via Electron `printToPDF`. URL → PDF only as an explicit user action.
- [x] Office → PDF via LibreOffice headless, only if `soffice` is detected

**Out of PDF**
- [x] PDF → images (PNG/JPG/WebP, DPI, page range)
- [x] Extract all embedded images, in their original format where possible
- [x] PDF → text / Markdown (heading heuristics) / HTML
- [x] PDF → DOCX: **experimental**, labeled as low fidelity

**Acceptance**
- Each conversion produces the expected output on fixtures.
- Features that need a missing external tool are hidden or explain what to install.

---

### M15: Compare (done on Windows, 2026-10-29)
- [x] Compare two PDFs, or the current vs last-saved version
- [x] Page alignment by text similarity, so inserted/deleted pages are handled
- [x] Text diff: word-level, side-by-side with synchronized scrolling and highlights
- [x] Visual diff: pixel-diff overlay with changed regions boxed; sensitivity slider
- [x] Change summary; export the comparison as an annotated PDF

**Acceptance**
Fixtures with known edits produce exactly those differences.

---

## Phase 4: Polish and shipping

### M16: Document structure (done on Windows, 2026-10-29)
**Bookmarks**
- [x] Add (from current view or selected text), rename, drag to nest/reorder, delete
- [x] Auto-generate bookmarks from headings (font-size heuristic)

**Other structure**
- [x] Attachments panel: list, open, save, add, remove
- [x] Layers (optional content groups): list and toggle visibility for view and print
- [x] Page labels shown in navigation and the page number input

---

### M17: Print (done on Windows, 2026-10-30)
**Print dialog options**
- [x] Page range and copies
- [x] Scale: fit / actual / custom; auto-rotate and center
- [x] Include annotations and form fields on/off
- [x] Grayscale

**Implementation**
- [x] Spike the most reliable cross-platform approach (e.g. a hidden window with high-DPI page renders via `webContents.print`, versus alternatives), and record the decision

**Acceptance**
Text prints sharp on macOS and Windows; ranges and scaling are correct.

---

### M18: Batch and automation
**Actions**
- [x] Action builder: chain steps (e.g. OCR → compress → watermark → page numbers → encrypt) and save them as named Actions
- [x] Run on multiple files or a folder: output folder, naming pattern, per-file progress, error log, continue on failure
- [x] Watch folder (optional)

**CLI**
- [x] `papertidy <command>` built on `src/engine` in plain Node, no Electron
- [x] Commands: `merge`, `split`, `compress`, `ocr`, `encrypt`, `watermark`, `run-action`

**Acceptance**
A batch of 20 files that includes one corrupted file finishes the other 19 and reports the failure.

---

### M19: UX polish
**Commands and shortcuts**
- [x] Command palette (Cmd/Ctrl+K) covering every action
- [x] Customizable keyboard shortcuts and a shortcut cheat sheet

**Layout and appearance**
- [x] Acrobat-style tool modes: View / Comment / Edit / Organize / Fill & Sign / Protect / Tools
- [x] Light/dark/system theme; UI scale
- [x] Tab drag-reorder; split view (two documents side by side)
- [x] Welcome screen with recent files (thumbnails) and pinned files

**System integration**
- [x] Register as a PDF handler (optional "set as default")

**Quality**
- [x] Keyboard-navigable UI with visible focus states and ARIA labels
- [x] Performance pass: profile startup, open, scroll and search on the 1500-page and huge-image fixtures, and fix hotspots
- [x] Local log file and a "Reveal logs" menu item

---

### M20: Packaging and release
**Build targets**
- [x] electron-builder: macOS dmg (arm64 + x64), Windows NSIS installer + portable, Linux AppImage + deb (Windows built here; macOS and Linux build on the first CI run)
- [x] WASM, tesseract data and fonts shipped as resources; paths verified in packaged builds
- [x] App icon, `.pdf` file associations, single instance

**Unsigned builds**
- [x] Short doc explaining how to open them: macOS right-click → Open, or `xattr -dr com.apple.quarantine`; Windows SmartScreen "Run anyway"

**CI and testing**
- [x] GitHub Actions matrix build (mac/win/linux) uploading artifacts (written; first run when the repository is pushed)
- [x] E2E smoke test against the packaged app on each OS (Windows passes here; macOS and Linux on the first CI run)

---

### M21: Review follow-ups
Found by the review after M20: follow-ups earlier modules left for M19 that M19 didn't do (D-044).
- [x] Render-cache budget in Preferences (M1's follow-up)
- [x] Select All in the whole document, with progress for long copies (M2)
- [x] Context menus: page area, thumbnails and organizer, tabs (M2)
- [x] Annotations: marquee select, polyline and polygon vertex editing, copy, cut and paste across documents (M4)
- [x] Merge images and Office documents (M5)

---

## Experimental (only after Phase 3)

### X1: Edit existing text in place
- [x] Spike: click a text run to edit it (one line at a time, D-045)
  - If the font is embedded with the needed glyphs and the edit fits, rewrite the run in the content stream.
  - Otherwise, fall back to redact-the-run + overlay new text in the closest matching font.
- [x] Clearly flag runs that can't be edited faithfully. Expect imperfection; this is Acrobat's hardest feature.

### X2: Higher-fidelity PDF → DOCX
- [x] Investigate options and report trade-offs before building anything (D-046: PaperTidy's own writer, with tables and page columns).

---

## Out of scope
- Full XFA support (detect and warn only)
- PDF/A and PDF/UA validation, accessibility tagging
- 3D, multimedia and rich media
- Executing JavaScript embedded in PDFs
- Cloud sync, accounts, collaboration
- AI features
