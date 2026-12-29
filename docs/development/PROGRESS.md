# PaperTidy Progress

The working diary: what was built when, how it was tested, and what's still imperfect. For how the app works now, see [ARCHITECTURE.md](../ARCHITECTURE.md).

Update this file at the end of every module, and before any break in the middle of a module.

## Now

- **Current module:** X2 (PDF → Word fidelity) is done on Windows, after X1. Every roadmap module is now done. CI, and so macOS and Linux, wait for the owner to push to a private GitHub repository.
- **Next action:** getting ready to share it (see "Before going public" below): the repository is up (`abishekbalaji/papertidy`, private for now); CI passes on Windows; next the first Windows release (0.1.0, D-053), then making it public and the landing page. The M20, M21, X1 and X2 QA checklists are still open.
- **Open questions for the owner** (carried over):
  1. Manual fixtures (real scan, real corrupted file, CJK/RTL, XFA), plus files annotated in Acrobat and Preview.
  2. The remaining roadmap changes from the pre-M0 review.
  3. QA for M0–M20.
  4. QA for M21, X1 and X2.

## Environment

| Item | Value | Checked |
|---|---|---|
| OS (dev) | Windows 11, devicePixelRatio 1 | 2026-10-19 |
| Node | 24.8.0 | 2026-10-18 |
| pnpm | 11.5.2 | 2026-10-18 |
| mupdf | 1.28.1 (pinned) | 2026-10-18 |
| Electron | 45.8.2 | 2026-12-29 |
| TypeScript | 6.0.3 (pinned below 7, see DECISIONS dependencies) | 2026-10-18 |

## Module status

Statuses: `todo` · `planning` · `in progress` · `done` · `deferred` · `cut`

| Module | Status | Notes |
|---|---|---|
| M0 Foundation | done (Windows) | Manual fixtures outstanding; macOS/Linux builds not run |
| M1 Viewer | done (Windows) | Includes view history; trackpad pinch and HiDPI crispness are manual QA |
| M2 Text, search, copy | done (Windows) | Own matcher over the copy text model (D-018) |
| M3 Editing core | done (Windows) | Journal undo (D-005), save, close prompts, snapshots, crash recovery, external changes |
| M4 Annotations | done (Windows) | Journal commands per annotation, per-page render versions (D-026), D-027 |
| M5 Page organizer | done (Windows) | Journal page commands with render remapping, new documents without a file, D-028 |
| M6 Forms | done (Windows) | Filling, reset, flatten, form data, designer; D-029 |
| M7 Fill & Sign | done (Windows) | Fill tools, signature library (sealed), draw/type/image, place/turn, flatten on save; D-030 |
| M8 Add/edit content | done (Windows) | Content toolkit (D-008), fonts, text, images, links, watermark, header/footer, background, Bates; D-031 |
| M9 Digital signatures | done (Windows) | Digital IDs, signing (own splice + `@signpdf/signer-p12`), verification (pkijs, own change detection), Signatures panel, save rules; D-007, D-032 |
| M10 Redaction & sanitize | done (Windows) | Marks (text, area, pages, Search & Redact), review and preview, apply with fill and label, sanitize, verification report, redacted saves; D-033 |
| M11 OCR | done (Windows) | tesseract.js pool, invisible text layer as a marked form, auto-rotate and deskew, confidence report, added languages; D-034 |
| M12 Optimize | done (Windows) | Size breakdown, lossless rewrite and unused resources, downsampling and JPEG, grayscale, presets, never larger; linearize cut (D-006); D-035 |
| M13 Security & properties | done (Windows) | Document Properties (Ctrl+D), metadata in Info and XMP, Security… (AES, passwords, permissions, unlock); D-036 |
| M14 Convert | done (Windows) | New document, images/HTML/web page/Office into PDF, paste image as page, pages and embedded images out, Markdown/HTML/Word (experimental) export; D-037 |
| M15 Compare | done (Windows) | Compare two PDFs or with the saved version; page alignment (moved pages too), word diff across pages, visual diff with sensitivity, side-by-side view, change list, annotated PDF export; D-038 |
| M16 Document structure | done (Windows) | Bookmark editing (add, rename, drag, keyboard, delete) and from headings, attachments panel (open safely, save, add, remove), layers panel (show, print), page labels in tooltips; D-039 |
| M17 Print | done (Windows) | Print dialog (printer, copies, range, paper, fit/actual/custom, auto-rotate, centre, comments, fields, grayscale, as image), vector SVG pages laid out on sheets and printed from a hidden window, print permissions; D-040 |
| M18 Batch & CLI | done (Windows) | Actions (8 step types, saved, import/export), Run Action on files or folders (pattern, existing-file policy, per-file table, log, Cancel), watch folder, `papertidy` CLI with 7 commands in plain Node or PaperTidy's runtime, packaged with launchers; D-041 |
| M19 UX polish | done (Windows) | Command palette over the live menu, shortcut cheat sheet and editor, tool modes, UI size, welcome thumbnails and pins, tab reorder, split view, default PDF app, axe-clean accessibility with F6 regions, local log, performance harness; D-042 |
| M20 Packaging | done (Windows; CI pending) | Icon, packages for all three OSes (0.1.0, unsigned), licence files, @smoke suite on the package, GitHub Actions matrix (first run waits for a push), docs/INSTALL.md; D-012 kept; D-043 |
| M21 Review follow-ups | done (Windows) | Cache budget in Preferences, Select All in the document, context menus, annotation marquee, vertex editing, copy/cut/paste across documents, merging images and Office files; D-044 |
| X1 Edit text in place | done (Windows, experimental) | One line at a time: in place in its own font when the operations allow, else replaced (text-only redaction + closest font), with the verdict and reason shown first; D-045 |
| X2 PDF to DOCX | done (Windows) | Investigated four routes (D-046); PaperTidy's own export now writes tables (ruled from MuPDF's table finder, unruled by alignment, merged cells, header rows, joined across pages) and page columns to Word, HTML and Markdown |

## Spike results (M0)

Details and numbers are in DECISIONS.md D-009.

| ID | Spike | Result | Evidence |
|---|---|---|---|
| S1 | WASM in a Worker, dev and packaged | Pass (Windows) | `tests/e2e/engine.spec.ts`; full E2E suite on packaged `PaperTidy.exe` (`pnpm test:e2e:packaged`) |
| S2 | HiDPI render speed | Partial: text 10 ms, first page of 1500 ~150 ms; dense vector ~300 ms (missed 250 ms) | `tests/e2e/spikes.spec.ts` › S2 |
| S3 | Annotation appearance streams | Pass, 13 types | `tests/spikes/annotations-redaction.spike.test.ts` › S3 |
| S4 | Redaction apply | Pass: text, hidden text, vector, partial image | same file › S4 |
| S5 | Incremental save | Pass | `tests/spikes/save-security-journal.spike.test.ts` › S5 |
| S6 | Encryption | Pass | same file › S6 |
| S7 | Coordinate spaces | Pass | `tests/spikes/coordinates.spike.test.ts`, `tests/unit/shared/geometry.test.ts` |
| S8 | Memory ceiling and worker crash containment | Pass | `tests/e2e/spikes.spec.ts` › S8, `tests/e2e/opening.spec.ts` › crashed worker |
| S9 | Journal undo/redo | Pass, with an `abandonOperation` quirk | `save-security-journal.spike.test.ts` › S9 |
| S10 | Responsive, cancellable search | Pass: render p95 ~40 ms, cancel ~10–30 ms | `tests/e2e/spikes.spec.ts` › S10 |

## Module log

Add a section per module when it finishes (or pauses), using this template:

```
### Mx: <name> (<status>, <date>)
**Built:** what works, with the key files
**Evidence:** acceptance criterion → test name or manual step
**Known gaps:** what's missing or imperfect, and why
**Follow-ups:** work pushed to a later module (name the module)
**Interop check:** Acrobat ☐  Preview ☐  Chrome ☐ (owner)
```

### Pre-M0 review (done, 2026-10-18)

**Built:** the kit was copied into the repo. The capability audit is in DECISIONS.md (D-003), and the spike list is above.

### M0: Foundation (done on Windows, 2026-10-19)

**Built:**
- **Shell:**
  - electron-vite 6 / Electron 44 / React 19 / Tailwind 4 / shadcn
  - Renderer served from `papertidy://app` with a strict CSP (`src/main/app/app-protocol.ts`, `security*.ts`)
  - Sandboxed, context-isolated renderer
  - Navigation, popups, permissions and remote network blocked
- **IPC:**
  - Typed contract (`src/shared/ipc.ts`) and a minimal preload bridge
  - File access only through main-issued grants (D-013)
  - Atomic save with `.bak` (`src/main/files/atomic-write.ts`)
  - Settings and recent files in `userData`
- **Engine:**
  - `src/engine/engine.ts` (pure TS, runs in workers and Node): open with password gating, page sizes, RGBA render, chunked search
  - `EngineHost` gives each document its own view worker, sharing one compiled WASM (D-004)
  - Job worker skeleton
- **Opening:**
  - File menu, recent files, drag-and-drop, command line, second instance and macOS `open-file` (`src/main/files/file-intake.ts`, `menu.ts`, `open-requests.ts`)
  - Tabs, password dialog, per-tab errors with Reopen, toasts
  - Minimal page view at zoom × devicePixelRatio
- **Geometry:** `src/shared/geometry.ts`, the single page ↔ pixel conversion module, shared with the engine.
- **Fixtures:** `pnpm fixtures` builds 19 PDFs with a manifest (`scripts/fixtures/`); tests regenerate them when missing.
- **Packaging:** `pnpm build:win` (NSIS + portable; app.asar 11.5 MB). `pnpm test:e2e:packaged` runs the E2E suite against it.

**Evidence:**
- **`pnpm dev` opens the app, and a PDF renders crisply on a HiDPI screen:**
  - `opening.spec.ts` › "pages render at the screen scale factor (HiDPI)": forced 2× gives a 1224×1584 bitmap shown at 612 CSS px
  - "File > Open renders the first page"
  - `pnpm dev` started cleanly with HMR and no CSP violations
  - Crispness on a real HiDPI screen is manual QA
- **An encrypted file prompts for a password:** `opening.spec.ts` › "encrypted file prompts for a password; a wrong one is rejected"; `engine.test.ts` › encrypted.
- **A corrupted file shows an error without crashing:** `opening.spec.ts` › "corrupted and non-PDF files show a readable error; other tabs keep working"; `engine.test.ts` › truncated/garbage/empty.
- **`pnpm build:win` produces an app that still opens PDFs:** `pnpm test:e2e:packaged` passes 33/33 against `release/0.0.1/win-unpacked/PaperTidy.exe`.
- **Totals:** `pnpm check` gives 102 unit/engine/spike tests; `pnpm test:e2e` gives 33 E2E tests (built and packaged).

**Known gaps:**
- **Manual fixtures are missing:** real scan, real corrupted file, CJK/RTL, XFA. MuPDF's WASM has no CJK/RTL fonts to generate them.
- **Only Windows was built and tested.** `build:mac` and `build:linux` are configured but not run (needs those OSes). The macOS `open-file` path has code but no test on macOS.
- **No E2E test for a real OS drag-and-drop** (Playwright can't create a `File` with a disk path). The grant path is covered by tests; the real drop is manual QA.
- **S2:** the dense vector page renders in ~300 ms at 2×, against a 250 ms target. Mitigation is planned for M1 (D-011).
- **Memory:** the renderer keeps each open document's bytes (for crash reopen), and the view worker holds its own copy, so memory is roughly 2× file size per document.
- **App icon:** the default Electron icon is used (M20).
- **Code signing:** the build isn't signed. electron-builder logs a "signing with signtool" step, but no certificate is configured.

**Follow-ups:**
- M1: progressive render, render cache and stuck-render recovery (D-011); zoom (the page view is fixed at 100 %).
- M2: search UI on `searchPages` (D-010).
- M3: decide D-005.
- M20: strip or keep test hooks (D-012), add the icon, CI for mac/linux.

**Interop check (owner):** open these in Acrobat, Preview and Chrome. Acrobat ☐ Preview ☐ Chrome ☐
- `tests/fixtures/generated/spikes/s3-annotations.pdf`
- `s4-redacted.pdf`
- `s5-incremental.pdf`
- `s6-encrypted-user-open-me.pdf` (password `open-me`)
- `tests/fixtures/generated/forms-all-fields.pdf`
- `annotated.pdf`

### M1: Viewer (done on Windows, 2026-10-19)

**Built:** (`src/renderer/src/viewer/`)
- **Layout math** (`core/layout.ts`):
  - single, continuous and two-page spread with cover
  - mixed sizes and view rotation
  - fit width/page, zoom presets 10–1600 %
  - cursor-anchored zoom, scroll to page points (XYZ)
- **Rendering:**
  - render cache with a byte budget; scheduler with priorities, multiple clients and the stuck-render watchdog (`core/render-cache.ts`, `core/scheduler.ts`)
  - job planning with a low-res pass, prefetch and 1024 px tiles over 16 MP (`core/jobs.ts`)
  - the viewer paints one viewport canvas, snapped to device pixels (`Viewer.tsx`, `draw.ts`)
- **Toolbar:**
  - back/forward, first/previous/page box/next/last (`PageNav.tsx`)
  - zoom out/picker/in (`ZoomControls.tsx`)
  - layout modes, view rotation, night reading, presentation
- **Zoom input:** Ctrl+wheel and pinch around the cursor; View menu zoom items with Acrobat shortcuts.
- **Keyboard:** Home/End, Page Up/Down, Space, Left/Right; single-page mode turns pages at a page's end (keys and wheel).
- **View history** (`core/history.ts`): Alt+Left / Alt+Right, also in the View menu and toolbar.
- **Sidebar** (F4): resizable; virtualized thumbnails as a separate scheduler client; outline tree.
- **Links** (`LinkLayer.tsx`, `links.ts`, D-015): overlays from page space; internal jumps; external http(s)/mailto only after confirmation, re-validated in main. MuPDF drops JavaScript links.
- **Reading comfort:**
  - Theme (system/light/dark) in the View menu, persisted, driving `nativeTheme`
  - Night reading
  - Presentation mode (full screen)
  - Last page/zoom/layout remembered per file (`src/main/stores/view-state-store.ts`, D-016)
- **Engine:** `pageSizes`, `pageLinks`, `outline`, and clipped (tile) renders.

**Evidence:**
- **The 1500-page fixture scrolls without visible jank, and memory stays within budget:** `viewer.spec.ts` › "1500 pages: a fling…"
  - 180-frame fling: p95 frame ~18 ms, no long tasks
  - the render cache stays within its budget
  - the whole app uses ~810 MB, under a 2 GB guard
  - same results in the packaged build
- **Zoom keeps the point under the cursor fixed:** `viewer.spec.ts` › "Ctrl+wheel zooms around the cursor": the page-relative point stays within 0.005 when zooming in, and vertically when zooming out (horizontally too while sideways scrolling remains). The unit tests in `layout.test.ts` cover every layout mode and rotation.
- **Thumbnails, outline and links work on fixtures:**
  - `sidebar.spec.ts`: thumbnails render and jump; 1500-page virtualization; outline expand/jump; toggle/resize
  - `links.spec.ts`: internal + XYZ, external confirm/open/cancel, JavaScript/broken refused, main re-validation, rotated-page link
- **Also covered:**
  - layouts, rotation and mixed sizes; stuck render (`viewer.spec.ts`)
  - navigation and history (`navigation.spec.ts`)
  - theme, night, presentation, remembered view (`comfort.spec.ts`)
- **Totals:** 186 unit/engine/spike tests; 58 E2E tests pass on both the built app and the packaged `PaperTidy.exe`.

**Known gaps:**
- **Trackpad pinch** is tested with synthetic Ctrl+wheel only.
- **Real HiDPI crispness** is tested at a forced 2× scale only; this machine runs at devicePixelRatio 1.
- **Render-cache budget** can't be changed in the UI yet (settings UI is M19).
- **Max zoom is 1600 %** (Acrobat goes to 6400 %).
- **Page labels** aren't shown in the page box (M16).
- **Tile seams:** possible faint differences from anti-aliasing (D-003 quirks).
- **Stuck-render restart** reopens the document; safe now, but must be revisited in M3 when there are unsaved edits (D-011).
- **Thumbnails** use the page view's rotation; there's no separate thumbnail size setting.

**Follow-ups:**
- M2: a text layer in the page overlays (D-014) and search UI on `searchPages`.
- M3: the watchdog with unsaved changes, and the document version in cache keys.
- M16: page labels.
- M19: settings UI (cache budget), customizable shortcuts.

**Interop check:** not applicable; M1 writes no PDFs.

### M2: Text selection, search and copy (done on Windows, 2026-10-19)

**Built:**
- **Engine:**
  - `pageText`: lines in reading order, one quad per UTF-16 unit, a 200-page LRU (`src/engine/text/text.ts`)
  - `searchText` and `plainText`
- **Shared text logic** (`src/shared/text/text.ts`):
  - hit-testing on character quads, including rotated text
  - word ranges
  - copy joining (D-019) with a source map
  - case folding that keeps offsets
  - literal / whole-word matching
  - per-page search with highlight quads and snippets
- **Selection** (`viewer/selection/`):
  - drag across lines and pages with auto-scroll
  - double- and triple-click (own click counting)
  - I-beam cursor
  - SVG highlights
  - Escape and blank clicks clear
  - Edit > Copy / Ctrl+C through main (D-020); Edit > Select All selects the page
- **Find bar** (`viewer/search/`):
  - Ctrl+F, F3/Shift+F3, Enter/Shift+Enter, Escape
  - incremental and streaming, with a count, progress and cancel
  - match-case and whole-word toggles
  - highlights; the current match is revealed and becomes the selection
- **Search panel:** a sidebar tab with its own box, results grouped by page with snippets, virtualized; a click jumps and records history.
- **Export Text:** File > Export Text as `.txt` / `.md`. Asks for the path first (D-021), shows progress with Cancel, writes atomically.
- **No-text hint:** pages without text show it; pages are recorded per document for M11.
- **`textFeatures` fixture:** ligatures, hyphens, two columns, a rotated run, a `/Rotate 90` page, an image-only page.

**Evidence:**
- **Copied text matches the fixture's known text** (`selection.spec.ts`):
  - drag-select over page 1 of `textFeatures` gives exactly `copyPage0` (ligatures expanded, hyphenated words rejoined, "Twenty-" kept)
  - word / line clicks, Select All (two columns in reading order), across a page break, rotated run and `/Rotate 90` page, Cyrillic
  - Engine-level copy tests in `tests/engine/text.test.ts`
- **Searching the 1500-page doc stays responsive and shows results as they're found** (`find.spec.ts` › "1500 pages"):
  - "1 of N…" appears while the search is still running
  - render p95 during the search is 44–64 ms (built and packaged)
  - a new query replaces the running one
  - the search panel handles ~100k results with fewer than 60 rows in the DOM
- **Totals:** 223 unit/engine/spike tests; 75 E2E tests pass on both the built app and the packaged `PaperTidy.exe`.

**Fixes made along the way:**
- **Fit modes no longer re-zoom while scrolling mixed page sizes** (they jumped as each page became current).
- **A jumped-to page stays current near the document end** (it used to show the last page instead).
- **The selection scrollbar check** used page-relative `offsetX`.

**Known gaps:**
- **No context menu** (right-click Copy); deferred to M19.
- **Select All covers the current page only**, per the roadmap; Acrobat selects the whole document.
- **Phrases crossing a page break aren't found.**
- **No regex search in the UI** (M10's presets will need it).
- **The current match looks muddy:** its highlight blends with the selection over it (orange + blue). Purely cosmetic.

**Follow-ups:**
- M10: search & redact can reuse `searchText` hits and their quads directly.
- M11: OCR can read `useNoTextPages`.
- M19: context menu, select-all-in-document.

**Interop check:** not applicable (M2 writes only `.txt` / `.md` files).

### M3: Editing core (done on Windows, 2026-10-19)

**Built:**
- **Engine edit core** (`src/engine/edit.ts`, `engine.ts`):
  - commands run as MuPDF journal operations (D-005, accepted): `apply`, `undo`, `redo`, edit state with step labels
  - a version bump per change; dirty = journal position ≠ saved position (or forced)
  - permission checks (`PERMISSION_DENIED`)
  - `save` (incremental when MuPDF can, D-003), `markSaved`, `markDirty`
  - the first command: Rotate Page
- **Command bus** (`state/commands.ts`):
  - per-document queue for every change, undo, redo, save and job
  - moves the viewer to each new version: page sizes and version together, older renders dropped, text/links/no-text hints reloaded, search re-run without moving the view
- **Edit menu:**
  - "Undo Rotate Page" / "Redo …" labels from main's validated menu state
  - Ctrl+Z, Ctrl+Y and Ctrl+Shift+Z handled in the renderer, so text fields keep their native undo
  - Document > Rotate Page Right/Left (Ctrl+Shift+= / Ctrl+Shift+-)
- **Saving** (`state/save.ts`, D-022):
  - Save (incremental when possible; `.bak` per setting), Save As (the tab switches), Save a Copy
  - path first via `files:chooseSavePath`, atomic writes, clear errors for locked or read-only files, progress after 200 ms
- **Unsaved changes** (`state/unsaved.ts`, `main/app/close-guard.ts`):
  - a dot in the tab, "•" in the window title
  - Save / Don't Save / Cancel on closing a tab, closing the window and quitting; one "Save All" prompt for several documents
- **Destructive operations** (D-023):
  - snapshots in a per-process temp folder
  - jobs on their own job worker, with progress and Cancel
  - undo/redo across the snapshot boundary; cleanup on close, at quit and after a crash
- **Crash recovery** (D-024):
  - every `recoveryIntervalSec` (default 30) unsaved documents go to `userData/recovery`; files over 200 MB are skipped
  - the next start offers Restore / Discard
- **External changes** (D-025): checked every 3 s and on focus; Reload offer; asks first if there are unsaved changes; PaperTidy's own saves are ignored.
- **Stuck renders on unsaved documents** no longer restart the worker ("Still rendering…"). Restarts and crash reopenings keep versions increasing.

**Evidence:**
- **"A test command (rotate page) undoes and redoes correctly":**
  - engine: `tests/engine/edit.test.ts` › "rotate page changes /Rotate and page size; undo and redo restore them", plus labels, versions and dirty tracking
  - app: `tests/e2e/edit.spec.ts` › "Rotate Page Right/Left re-renders the page at its new size", "Undo/Redo: Edit menu labels, Ctrl+Z / Ctrl+Y / Ctrl+Shift+Z and menu clicks", "text and search follow the rotated page", "a focused text field keeps its own undo"
- **"Saved output reopens in PaperTidy and passes the interop check":**
  - `tests/engine/m3-interop.test.ts` saves four files and reopens each without repair:
    - incremental rotate
    - two saves (incremental, then full)
    - a 500-page full rewrite
    - an encrypted incremental save
  - `tests/e2e/save.spec.ts` checks the files on disk (original bytes kept as the prefix, `.bak`, Save As, Save a Copy, a real exclusive lock)
  - Interop check is the owner's step, below.
- **"Killing the app mid-edit leads to a restore offer on relaunch":** `tests/e2e/recovery.spec.ts` › "after a crash the next start offers the changes…". It kills the whole process tree, relaunches with the same profile, restores, and checks that Save writes the original file.
- **Other roadmap items:**
  - snapshots: `tests/e2e/snapshots.spec.ts`
  - close prompts: `tests/e2e/unsaved.spec.ts`
  - external changes: `tests/e2e/external.spec.ts`
  - main-side stores: `tests/unit/main/{snapshots,recovery-store,file-watcher,menu-state,save-paths}.test.ts`
- **Totals:** 262 unit/engine/spike tests pass. E2E: all 103 pass on the built app in one full run.
  - Packaged `PaperTidy.exe`: 96 tests passed in the full run. The 7 copy tests ran separately once the clipboard was free (all pass, also with the real clipboard).
  - For most of the session another program held the Windows clipboard, so those 7 couldn't read it. `PAPERTIDY_E2E_FAKE_CLIPBOARD=1` gives main an in-memory clipboard for such machines. The copy path through renderer and IPC is the same.

**Dependencies:** none added.

**Found along the way (MuPDF 1.28.1, D-003):**
- **After an incremental save, the next incremental save is corrupt** (stale `/Prev`). Later saves are full rewrites. Full saves don't have this problem.
- **`garbage=compact` / `deduplicate` renumber objects in the open document**, so undo silently stops working. Full saves use `garbage=1,compress`.

**Known gaps:**
- **Save can't be cancelled** once started (D-022, deliberate: atomic and short). It shows progress.
- **Only the latest destructive operation is undoable;** the history before it is gone (D-023).
- **Undo history is lost** when a stuck render forces a worker restart. That only happens for documents without unsaved changes.
- **Recovery restores all entries or none;** there's no per-file choice.
- **The window-focus check** isn't covered by E2E (the 3 s check is).
- **Two load-sensitive tests**, each failed once in this module's runs and passed on every rerun:
  - `tests/engine/text.test.ts` › "1500-page … fast enough" (205 ms against 200 ms)
  - `tests/e2e/viewer.spec.ts` › "a stuck render is cut off" (the "slow to render" notice didn't appear within 15 s during a run where the machine was slow; it passed 3/3 alone, in its file, and in the next full run)
  - Watch them; widen their margins if they keep flaking.

**Interop check (owner):** open these from `tests/fixtures/generated/spikes/` in Acrobat, Preview and Chrome. Acrobat ☐ Preview ☐ Chrome ☐
- `m3-incremental-rotate.pdf`: page 1 landscape, page 2 portrait
- `m3-saved-twice.pdf`: page 1 turned right, page 2 turned left
- `m3-full-rewrite.pdf`: 500 pages, page 4 upside down
- `m3-encrypted-rotate-open-me.pdf`: password `folio-user`, page 1 landscape

**Manual QA checklist (owner):**
1. Open a PDF copy. Document > Rotate Page Right (Ctrl+Shift+=), then Left (Ctrl+Shift+-). The page turns and stays sharp; the tab shows a dot; the title starts with "•".
2. Edit menu: "Undo Rotate Page". Ctrl+Z, Ctrl+Y, Ctrl+Shift+Z step through it; the dot goes away when you're back at the saved state.
3. Type in the find box (Ctrl+F) and press Ctrl+Z: only the text in the box is undone.
4. Ctrl+S: the file is saved, `<name>.pdf.bak` holds the previous version, and the dot goes. Turn "keep .bak" off in settings and save again: no new `.bak`.
5. File > Save As… to a new name: the tab shows the new name; the original file is unchanged. Save a Copy…: the tab stays and is still unsaved.
6. Open the file in Acrobat (which locks it), then save in PaperTidy: a clear "in use by another program" message, and the document stays unsaved.
7. Close a tab, close the window and quit (Ctrl+Q / File > Exit) with unsaved changes: Save / Don't Save / Cancel each work. Two unsaved documents get one "Save All" prompt.
8. Rotate a page, wait 30 s, then end PaperTidy in Task Manager. Start it again: "Recover unsaved changes?" lists the file. Restore shows the rotated page as unsaved; Save writes it.
9. With a file open in PaperTidy, change it in another program (e.g. save it from Acrobat). Within ~3 s, or on switching back to PaperTidy, a Reload notice appears. With unsaved changes in PaperTidy you're asked first.
10. Interop check: the four `m3-*.pdf` files listed above.

### M4: Annotations (done on Windows, 2026-10-21)

**Built:**
- **Groundwork:**
  - per-page content versions (D-026): an edit re-renders only its own page, and the previous bitmap stays up meanwhile
  - the engine annotation model with stable ids (`src/engine/annotations/annotations.ts`)
  - spikes S11–S16
- **Annotation layer and pointer routing** (`viewer/annotations/`):
  - hover outline and tooltip; click and Shift+click to select
  - Delete, Backspace and Edit > Delete; arrow keys nudge (1 pt, Shift 10 pt)
  - drag to move, handles to resize, line end points
- **Comment toolbar** (View > Comment Toolbar, Ctrl+Shift+E; keys V H U K Q N T S P E R O L A Y G):
  - text markup from selected text, or by dragging with a markup tool
  - notes with PaperTidy's pop-up (text, reply thread with review states, reply, delete reply)
  - free-text boxes typed in place (double-click to edit)
  - pen with smoothing, and an eraser that splits strokes
  - rectangle, ellipse, line, arrow, polyline, polygon (Shift constrains)
  - standard and custom image stamps (library in `userData/stamps`)
  - colour palette, width, fill, font and size per tool, kept in settings
- **Properties panel:** colour, fill, opacity, width, dashed, line ends, font, author and text, each one undo step.
- **Edit > Preferences:** author, keep `.bak`, recovery interval.
- **Comments sidebar tab:** by page, with reply counts; filters by type and author; click to jump and select.
- **Flatten all or selected** (destructive job, snapshot, undo).
- **XFDF export and import** (PaperTidy's own XML reader).
- **New fixture `foreignAnnots`** (version 6): annotations as other apps write them.

**Evidence:**
- **"Annotations made in PaperTidy pass the interop check":**
  - `tests/engine/m4-interop.test.ts` creates one of every kind plus a reply and checks each has `/AP /N` and survives save and reopen
  - it writes `m4-annotations.pdf` and `m4-annotations.xfdf` for the owner's check (below)
- **"Annotations made in Acrobat/Preview display in PaperTidy":** the `foreignAnnots` fixture, with hand-made appearances, cloudy border, attachment, caret, pop-up, replies, review state, locked free text and ink without `/AP`:
  - `tests/engine/annotations.test.ts` › "annotations from other apps": listing, flags, rendering
  - `tests/e2e/annotations.spec.ts` › "annotations from other apps show as they are…": its own colours on screen, locked ones protected, unsupported ones deletable
  - `move-resize.spec.ts` › "a foreign annotation keeps its own look when moved"
  - Real Acrobat and Preview files are the owner's manual step.
- **"Everything is undoable and survives save/reopen":**
  - every command has an undo test: E2E specs `annotations`, `markup`, `shapes`, `move-resize`, `ink`, `notes`, `freetext`, `stamps`, `properties`, `flatten`, `xfdf`; engine tests for each command
  - save and reopen: `markup.spec.ts` (highlight with author), `m4-interop.test.ts` (every kind), `annotations.test.ts` (replies)
- **Totals:** 351 unit/engine/spike tests pass. E2E: all 140 pass on the built app and on the packaged `PaperTidy.exe`.

**Dependencies:** none added.

**Found along the way (MuPDF 1.28.1, D-003):**
- **`setRect()` throws away a hand-made appearance.** Edit `/Rect` directly to keep it.
- **Free text:** no `/IC` (setting it throws); the border is drawn in the text colour.
- **`Pixmap.clear()` makes pixels opaque.**
- **Deleting while looping over `getAnnotations()` skips some annotations.**
- **Note icons are 16 pt, and MuPDF resets a note's rect on `update()`.**

**Known gaps:**
- **Free-text borders take the text colour;** no separate border colour (MuPDF's appearance).
- **No live pixel preview while dragging:** moves and resizes preview the selection outline; the annotation redraws on release. Opacity commits on release.
- **XFDF doesn't carry** file attachments, sounds, or an image stamp's image (it imports as a plain stamp).
- **The pen makes one ink annotation per stroke.**
- **Plain text only** in notes and boxes (no rich text).
- **Deferred as planned:**
  - marquee select, vertex editing, copy/paste (M19)
  - free-text callouts, creating review states
  - embedded fonts (M8)
- **Load-sensitive tests:** the M2 search timing test now retries twice. E2E tests that click right after the page re-fits wait for the zoom to settle (`openCommentToolbar`).

**Manual QA checklist (owner):**
1. Open a PDF and press Ctrl+Shift+E (Comment toolbar).
   - Select text and click Highlight: the text turns yellow and stays selected as an annotation.
   - Pick Underline, then drag over other text: it's underlined; Esc goes back to Select.
2. Draw a rectangle, an ellipse (with Shift, a circle), a line, an arrow, a polyline (double-click to finish) and a polygon (click the first point to close).
3. Click an annotation, drag it, resize it by a handle, nudge it with the arrow keys, delete it. Ctrl+Z undoes each step.
4. Pen: draw a few strokes (on a trackpad or tablet, check smoothness). Eraser: rub through the middle of a stroke; it splits.
5. Sticky note: click to place it, type, click away. Select it again: reply, and see the reply in the thread.
6. Text box: click to place it, type; double-click to edit; change font, size and colours in the panel on the right.
7. Stamps: Approved; then add a PNG with transparency via "Add image stamp" and place it.
8. Comments tab in the sidebar: filter by type and author, and click an entry.
9. Document > Flatten All Annotations, then Ctrl+Z.
10. File > Export Annotations, then Import Annotations into another PDF.
11. Edit > Preferences: change the author, then add a highlight; its tooltip shows the new author.
12. **Interop check:** open `tests/fixtures/generated/spikes/m4-annotations.pdf` in Acrobat, Preview and Chrome. Each viewer should show the same as PaperTidy: yellow highlight, blue underline, red strikethrough and squiggly, red rectangle, green-filled ellipse, a line and a red arrow, purple polyline, cyan polygon, blue ink, a note with one reply, a yellow text box, an Approved stamp and a green image stamp (its right quarter transparent). Acrobat ☐ Preview ☐ Chrome ☐
13. **XFDF in Acrobat:** import `m4-annotations.xfdf` into a copy of `simple.pdf` (Comment > Import).
14. **Annotations from other apps:** annotate a PDF in Acrobat and in Preview (highlight, note with reply, drawing, text box, stamp), save, open in PaperTidy. They look the same; moving one keeps its look.

### M5: Page organizer (done on Windows, 2026-10-22)

**Built:**
- **Spikes S17–S23** (`tests/spikes/organizer-m5.spike.test.ts`). They found that `rearrangePages` rebuilds the catalog, that undo loses `/Names`, an outline repair step, and that `graftPage` drops annotations (D-003, D-028).
- **Page commands** (one undo step each):
  - move, delete, duplicate, rotate, insert blank
  - insert from another PDF
  - crop, resize, page labels
- **Reorders show at once:** the render cache moves each page's bitmap to its new number (`PageChange.order`); the reader stays on their page; the outline reloads.
- **Organizer view** (Document > Organize Pages, Ctrl+Shift+O):
  - a virtualized thumbnail grid with a size slider
  - click, Ctrl/Cmd+click, Shift+click, arrows and Ctrl+A to select
  - drag to reorder, with a drop marker and auto-scroll
  - Delete, Ctrl+D, Enter opens the page, Esc
  - toolbar: rotate, delete, duplicate, move, insert blank, insert from file, extract, split, crop, resize, pages per sheet, page labels
- **Insert pages from a file:** a range and a position; locked files ask for their password; PDFs dropped on the grid go in at the marker. Annotations, links and fields come along (D-028).
- **New documents without a file:** extract, merge, interleave and N-up open as tabs named in italics. Save asks where; closing asks first; crash recovery keeps them.
- **Extract and split** (job, progress, Cancel):
  - split by ranges, every N pages, top-level bookmarks (files named after them) or file size
  - the files go into a chosen folder; PaperTidy asks before replacing any
- **File > Merge Files:**
  - add files by picker, by drop, or the current document with its unsaved changes
  - reorder with up/down; per-file page ranges; passwords
  - Merge nests each file's bookmarks under its name
  - Interleave alternates fronts and backs, with the backs optionally reversed
- **Crop:** margins in mm, in or pt, for some or all pages; Remove White Margins (content bounds); Remove Crop; Draw on the Page.
- **Resize Pages** (standard sizes, each page's orientation or forced) and **Pages per Sheet** (2 or 4, across or down, margin, borders).
- **Page labels:** a dialog with ranges, style, prefix and start; shown in the page box (which takes labels), the thumbnails and the organizer.
- **New fixture** `organizer` (version 7); interop outputs `m5-organized.pdf`, `m5-merged.pdf`, `m5-resized.pdf`, `m5-nup.pdf`.

**Evidence:**
- **"Operations on the 500-page fixture feel instant":**
  - `tests/engine/pages.test.ts` › "a 500-page document reorders in well under the 200 ms budget": move, delete and undo average under 150 ms (S23: 30–40 ms each)
  - `tests/e2e/organizer.spec.ts` › "500 pages: moving the last page to the front shows at once…": under 200 ms end to end, and the moved page's thumbnail is drawn from the cache at once
  - `tests/e2e/pages.spec.ts` › "the reader stays on the same page…" (pages500)
- **"After reordering, internal links and bookmarks point to the right pages; links whose target was deleted are removed cleanly":**
  - `tests/engine/pages.test.ts` on the `organizer` fixture, covering explicit and named destinations, the two-level outline, and old-style `/Dests`:
    - "moving pages keeps links, bookmarks and the catalog…"
    - "deleting pages removes links, bookmarks, destinations and fields that pointed there"
    - "old-style named destinations…"
  - `tests/engine/m5-interop.test.ts` (move, delete and duplicate together)
  - `tests/e2e/pages.spec.ts`: the outline refreshes
- **"Everything is undoable":**
  - In-document operations: each has an undo test (engine `pages`, `crop`, `resize`, `labels`; E2E `organizer`, `insert-pages`, `crop`, `resize-nup`, `labels`).
  - Extract, split, merge, interleave and N-up don't change the document; their tests check the original is still clean.
- **Totals:** 430 unit and engine tests (53 files); 175 E2E tests on the built app and on the packaged `release\0.0.1\win-unpacked\PaperTidy.exe`.

**Dependencies:** none added.

**Found along the way (MuPDF 1.28.1, D-003):**
- **`rearrangePages` rebuilds the catalog;** undoing it loses `/Names`; reading the outline afterwards adds a journal step.
- **`deletePage` leaves dangling links;** a repeated index in `rearrangePages` shares one page object.
- **`graftPage` copies no annotations;** a graft map can't take objects added to the source after its first use.
- **Named destinations:** with `/Root/Dests` present MuPDF never looks in `/Names`, and it finds Name-typed destinations only there.
- **`insertEmbeddedFile` rewrites `/Names`;** `PDFObject.Null.get()` throws.

**Known gaps:**
- **Pages moved past XYZ destinations:** after Resize or N-up, a link or bookmark with an exact position (XYZ) goes to the right page but keeps its old coordinates, so it may land a little off.
- **Structure tree:** deleting pages drops the tagged structure (MuPDF's behaviour). Inserted and merged pages bring no tags, and their optional-content (layer) settings aren't merged.
- **Big documents:** a reorder on 1,500 pages takes ~300 ms with no progress shown (rule 5 asks for progress over ~200 ms; a journal step can't be cancelled). 500 pages are well under.
- **N-up:** links and form fields don't carry over (as agreed); annotations are baked in.
- **Resize:** borders and free-text font sizes aren't scaled; if MuPDF later rebuilds an appearance, the text is drawn at its original size.
- **Merge order:** reordering in the Merge dialog uses up/down buttons, not drag.
- **Deferred as planned:**
  - organizing in the sidebar thumbnails
  - dragging pages between windows
  - replace pages, booklets
  - merging non-PDF files (M15)
- **Load-sensitive tests:** none new.

**Manual QA checklist (owner):**
1. Open a 100+ page PDF and press Ctrl+Shift+O. The grid scrolls smoothly. Change the thumbnail size with the slider.
2. Select pages with click, Shift+click and Ctrl+click, and drag them somewhere else. The drop marker shows where they'll go. Ctrl+Z puts them back.
3. Delete, duplicate (Ctrl+D) and rotate a few pages, and insert two blank A4 pages. Check that each Ctrl+Z undoes one step.
4. Insert from file: Document > Insert Pages from File, pick a PDF, type `2-3`, choose At the end. Then drag a PDF from Explorer or Finder onto the grid.
5. In a PDF with internal links and bookmarks (a manual or a paper), move and delete pages. Click links and bookmarks: they go to the right pages. Links to deleted pages are gone.
6. Extract pages 2–4: a new tab in italics. Ctrl+S asks where to save. Close it unsaved: PaperTidy asks first.
7. Split Document every 2 pages into an empty folder, then at bookmarks. Do it again into the same folder: PaperTidy asks before replacing.
8. File > Merge Files: two PDFs, reordered, one with a range, plus one password-protected. Check the bookmarks in the result. Then Interleave a fronts file and a backs file with Reverse on.
9. Crop: draw a box on a page; use Remove White Margins on a scan with wide margins; then Remove Crop.
10. Resize Pages to A4 on a Letter document with comments: the comments stay on their text. Pages per Sheet: 2-up and 4-up with borders, then print preview one.
11. Page Labels: i–iv for the first four pages, then 1. Type `iii` in the page box.
12. **Interop check:** open `tests/fixtures/generated/spikes/m5-organized.pdf`, `m5-merged.pdf`, `m5-resized.pdf` and `m5-nup.pdf` in Acrobat, Preview and Chrome.
    - In `m5-organized.pdf`, the pages read 6, 1, 2, 2, 4, 5, and the fifth page (Organizer page 4) is cropped to its top half.
    - Page labels show as Cover, i, ii, A-1… (Acrobat and Preview).
    - Page 2's links go to Organizer page 5 and page 4.
    - The form fields work, and the note with its reply is on both copies of page 2.
    - In `m5-merged.pdf`, the bookmarks are nested under "organizer" and "outline".
    - Acrobat ☐ Preview ☐ Chrome ☐

### M6: Forms (done on Windows, 2026-10-22)

**Built:**
- **Spikes S24–S29** (`tests/spikes/forms-m6.spike.test.ts`) and fixtures `formsExtra`, `xfaHybrid`, `xfaPure` (version 9).
- **Engine form model** (`engine/forms/forms.ts`): fields with values, options, flags and tab order; scripts and XFA detection.
- **Filling in the viewer:**
  - text fields: max length, several lines, comb, password
  - check boxes and radio buttons; Space toggles
  - dropdowns, including editable ones; list boxes, including multi-select
  - one undo step per field; read-only fields are inert
- **Tab and Shift+Tab** in tab order across pages.
- **Field highlight** (View > Highlight Form Fields, the form bar); required fields are outlined in red.
- **The form bar:** the document has fields; its scripts never run; XFA notices.
- **Reset Form** (menu, form bar, and push buttons with a ResetForm action); **Flatten Form Fields** (job; Ctrl+Z restores).
- **File > Import and Export Form Data:** FDF, XFDF and JSON.
- **Prepare Form** (designer):
  - draw text fields, check boxes, radio buttons, dropdowns and signature fields
  - a properties panel: name, required, font size, default value, several lines, options, value when chosen
  - Delete removes a field
- **Interop outputs:** `m6-filled.pdf`, `m6-flattened.pdf`, `m6-designed.pdf`.

**Evidence:**
- **"The all-fields fixture can be filled, saved, and passes the interop check":**
  - `tests/engine/m6-interop.test.ts` fills every field type, saves incrementally (as Ctrl+S does), reopens, checks the values and that every widget has its appearance, and writes `m6-filled.pdf` for the owner's check.
  - `tests/e2e/forms.spec.ts` types, toggles and picks in the app, with undo.
- **"Flattening produces a non-editable page that looks the same":**
  - `tests/engine/fill.test.ts` › "flattening bakes the fields in…": no widgets, no `/AcroForm`, the value is page text, and the render is pixel-identical.
  - `tests/e2e/forms.spec.ts` › "Flatten Form Fields…".
- **Limits:**
  - Scripts never run: `fill.test.ts` › "scripts never run…" and the S27 spike.
  - XFA: `forms.test.ts` › "form info…" and `forms.spec.ts` › "the form bar…" (pure and hybrid).
- **Totals:** 464 unit and engine tests (59 files); 188 E2E tests on the built app and on the packaged `release\0.0.1\win-unpacked\PaperTidy.exe`.

**Dependencies:** none added.

**Found along the way (MuPDF 1.28.1, D-003):**
- **MuPDF doesn't enforce `/MaxLen` or read-only fields** when setting values.
- **List boxes:** the appearance never shows the selection; `getValue()` is "" for multi-select.
- **`resetForm(emptyArray, true)` resets nothing.**
- **No JavaScript in the WASM build.**

**Known gaps:**
- **No formatting or calculation:** fields whose scripts format, calculate or check values store exactly what is typed.
- **Non-Latin text in field fonts:** characters outside Helvetica's encoding may not show in the field's appearance until embedded fonts (M8).
- **List boxes with more options than fit** show the first ones (no scrolling to `/TI`).
- **Rich-text fields** are filled as plain text.
- **Signature fields:** they can be placed, not signed (M7 and M9).
- **Designer:** fields can't be moved or resized after drawing (delete and draw again); no list boxes or push buttons; no tab-order editing.
- **The editor over a text field** uses the screen's font, so it may not match the field's appearance exactly while typing; the page shows MuPDF's appearance once committed.

**Manual QA checklist (owner):**
1. Open a real form (a tax or government form). The form bar appears, and the fields are tinted.
2. Type into a few fields and press Tab between them, onto the next page too. Shift+Tab goes back. Ctrl+Z undoes one field at a time.
3. Tick check boxes with the mouse and with Space; pick radio buttons and dropdown values; choose several items in a list (Ctrl+click), then click away.
4. View > Highlight Form Fields off and on; required fields have a red outline.
5. Document > Reset Form, then Ctrl+Z.
6. File > Export Form Data as FDF, then Import Form Data into a fresh copy of the form.
7. Document > Flatten Form Fields: the page looks the same, and the fields can't be clicked. Ctrl+Z brings them back.
8. Document > Prepare Form: draw a text field, two radio buttons, a dropdown (options Small, Medium, Large) and a signature field; rename one; Done; fill them in; save.
9. **Interop check:** open `tests/fixtures/generated/spikes/m6-filled.pdf`, `m6-flattened.pdf` and `m6-designed.pdf` in Acrobat, Preview and Chrome.
   - The values show; the check box is ticked and "Large" is chosen.
   - The list shows Apple and Cherry selected, and the comb field spaces 1–8 into cells.
   - In Acrobat, the fields of `m6-filled.pdf` and `m6-designed.pdf` can still be edited, and the flattened file has none.
   - Acrobat ☐ Preview ☐ Chrome ☐

### M7: Fill & Sign (done on Windows, 2026-10-22)

**Built:**
- **Spikes S30–S34** (`tests/spikes/sign-m7.spike.test.ts`, `tests/e2e/sign-spikes.spec.ts`, `tests/unit/shared/remove-white.test.ts`): all passed, no fallbacks needed.
- **View > Fill & Sign:**
  - typewriter text that fits its box, today's date, check mark, cross, dot
  - one size and colour for all of them, which apply to the selection
  - placed items can be dragged and resized without leaving the tool
- **The signature library** in `userData/signatures`:
  - signatures and initials, sealed with the OS keychain by default
  - Preferences switch, with a note when the system has no keychain and a way out when the library is locked
- **Making signatures:** draw (smoothed, vector), type (three bundled OFL handwriting fonts), or import a picture (paper made transparent, with a slider).
- **The Sign menu:** previews of the saved ones; delete with Undo.
- **Placing:** a ghost under the pointer, click to place, resize with the M4 handles, turn with a rotation handle (Shift: 15° steps). Signatures stay upright on rotated pages.
- **Flatten on save** (default on): Save and Save As bake the signatures into the page as an undoable step; Save a Copy flattens only the copy; Document > Flatten Signatures and the toolbar's Flatten do it at once.
- **Interop outputs:** `m7-signed.pdf` and `m7-signed-flat.pdf`.

**Evidence:**
- **"A signed page passes the interop check":**
  - `tests/engine/m7-interop.test.ts` signs a page every way: typewriter text, date, check, cross, dot, a drawn signature, a picture signature and turned initials.
  - It saves incrementally (as Ctrl+S does) and reopens. Every annotation has its own appearance, and the typewriter intent is kept.
  - The flattened copy has the signatures in the page content and looks the same (under 0.1 % of pixels differ).
  - Files for the owner: `m7-signed.pdf` and `m7-signed-flat.pdf`.
- **"The signature library persists across restarts":** `tests/e2e/signatures.spec.ts` › "signatures and initials persist across restarts, encrypted on disk". It restarts the app on the same profile, and the files on disk show nothing of the signature.
- **Roadmap items:**
  - Fill tools: `tests/e2e/fill-sign.spec.ts`, `tests/engine/fill-sign.test.ts`, `tests/unit/shared/fill-marks.test.ts`.
  - Draw, type and image with white removal: `tests/e2e/signature-dialog.spec.ts`.
  - Separate initials: `signature-dialog.spec.ts` › "type initials…" and `sign-place.spec.ts`.
  - Stored locally, optionally encrypted: `tests/unit/main/signature-store.test.ts` and `tests/e2e/signatures.spec.ts` › "Preferences turns encryption off and on…".
  - Place, resize and rotate: `tests/e2e/sign-place.spec.ts` and `tests/engine/signatures.test.ts` (upright on /Rotate 90, 180, 270).
  - Stamp with "flatten on save": `tests/e2e/sign-save.spec.ts`.
- **Totals:** 499 unit and engine tests (66 files); 207 E2E tests on the built app and on the packaged `release\0.0.1\win-unpacked\PaperTidy.exe`.

**Dependencies:** `@fontsource/dancing-script`, `@fontsource/great-vibes`, `@fontsource/caveat` 5.3.0 (OFL-1.1).

**Found along the way (MuPDF 1.28.1, D-003):**
- **Free text layout:** no inset, first baseline 0.8 × size, 1.2 × size per line, clipped to the box.
- **Annotation text isn't in the page's structured text** until flattened.
- **Also fixed:** the M6 designer E2E sometimes measured a page slot while it was being replaced.

**Known gaps:**
- **Visual signatures only:** a signed file proves nothing about who signed it. Cryptographic signing is M9.
- **Fill & Sign's colour and size aren't remembered between runs** (the settings only keep plain tool names). The Comment toolbar's choices are.
- **Typewriter text is Helvetica** and, like M6 fields, may not show characters outside its encoding until M8 embeds fonts.
- **Leaving a new, empty text** removes it, which leaves both "Add" and "Delete" in the undo history.
- **Placed signatures can't be recoloured or made transparent:** colour and opacity are refused, to keep the picture as made.
- **Rotation handle:** only signatures have one, not other stamps or annotations.
- **Drawing:** no pen pressure; strokes have one width.
- **Typed and imported signatures are pictures** (typed at 4×, imports at most 1600 px); drawn ones stay vector.
- **Linux without a keychain** stores the library unencrypted (Preferences says so); not tested on Linux or macOS yet.

**Manual QA checklist (owner):**
1. Open a form, then View > Fill & Sign.
   - Click Text and type your name; click elsewhere for the next line; Esc ends.
   - Add today's date, a check mark, a cross and a dot. A+ and Blue change the selected one.
   - Drag a placed item without leaving the tool.
2. Sign > Add a signature…
   - Draw it with the mouse (or a pen or touch). It's saved and the Sign tool picks it up: a ghost follows the pointer. Click to place it.
   - Add initials in the Type tab, in each of the three fonts.
3. Sign > Add a signature… > Image.
   - Pick a phone photo of your signature on white paper. The preview shows the paper gone.
   - Move the slider, then place it. Check there is no white box around it on a coloured or scanned page.
4. Select a placed signature. Resize it by a corner (it keeps its proportions); turn it with the round handle, with Shift too; Ctrl+Z.
5. Rotate a page (Ctrl+R), then place a signature on it: it comes out upright.
6. Save (Ctrl+S).
   - Reopen the file: the signature is part of the page; the other annotations can still be edited.
   - In PaperTidy, Ctrl+Z after saving brings the signature back as a movable stamp.
7. Edit > Preferences: turn off "Flatten signatures when saving", sign and save again. The saved signature can still be moved.
8. Quit and restart PaperTidy: Sign shows your saved signatures and initials. In Preferences, turn encryption off and on again; they're still there.
9. **Interop check:** open `tests/fixtures/generated/spikes/m7-signed.pdf` and `m7-signed-flat.pdf` in Acrobat, Preview and Chrome.
   - Both show the typed name, the date, the check, the cross and the dot.
   - They show the blue drawn signature, the black wave (with no white box), and the small initials tilted up to the right.
   - In `m7-signed.pdf` the signatures are stamps you can select in Acrobat; in the flat file they're part of the page.
   - Acrobat ☐ Preview ☐ Chrome ☐

### Before going public: security (2026-12-29)

The owner wants to share the app free of charge: first a public repository, then a landing page. This is the security part.

**Fixed:**
1. **MuPDF's memory** no longer breaks after many errors or in deeply nested files (D-047).
   - Tests: `wasm-guard.test.ts`, `damaged-pdfs.test.ts`, `runaway-pdf.test.ts`.
2. **Updates:** Electron 45.8.2 and node-forge 1.5.0 (one high advisory); the production audit is clean. MuPDF stays at 1.28.1: 1.28.6 loses undo after any save (D-048).
3. **What ships is locked down** (D-048). Tests: `packaged.spec.ts` › "what ships can't be driven…".
4. **Offline, shown** by Chromium's network log: `offline.spec.ts`. It missed a proxy lookup at startup, found by the first CI run and fixed since (D-052).

**Not done yet:**
- **Done since:** the new name, PaperTidy, with what Folio kept carried over (D-049); Check for Updates and a Source Code button in About (D-050); README, SECURITY.md, the install guide and the release workflow. The workflow hasn't run yet.
- **Windows only** for the first release.

**Runs** (Electron 45.8.2; the E2E suite now runs in four parallel parts, `--shard` with its own `--output`, about 4 minutes instead of 10):
- **Unit and engine:** 916 passed, 2 skipped (macOS and Linux only).
- **Built E2E:** 338 of 339 passed. The failure was a race in `signed-save.spec.ts` (the undo state read just before the saved file had reopened); it now waits, and passed 4 of 4.
- **Packaged** (installer rebuilt): 341 passed, 4 skipped (perf).

**Runs after the rename** (D-049):
- **Unit and engine:** 918 passed; the packaged command-line test, skipped until the rebuild, then passed too. 2 skipped (macOS and Linux only).
- **Built E2E:** 338 of 340 passed. The two failures were tests expecting the old name (text of a test PDF; the sort order of a log file); fixed, and both files passed twice.
- **Packaged:** 342 passed, 4 skipped (perf).

**Runs after the tidy-up** (D-051), with Check for Updates (D-050):
- **Unit and engine:** 919 passed, 2 skipped (macOS and Linux only).
- **Built E2E:** 341 passed. **Packaged:** 343 passed, 4 skipped (perf).

**Runs after the first CI run's fixes** (D-052):
- **Packaged:** 343 passed, 4 skipped (perf). Under the load that hung 5 of 24 Playwright starts before, 0 of 105 did.
- **Built E2E:** 340 of 341 passed. The failure was a race in `sign-place.spec.ts` (a corner handle taken before it had followed the turn); it now waits.
- **Unit and engine:** 918 passed, 2 skipped. The failure was the 1500-page search's time limit, with eight other runs going on; it passes alone.

**Runs for the first release** (0.1.0, D-053: new build tools, installer rebuilt):
- **Unit and engine:** 918 passed, 3 skipped.
- **Packaged:** 344 of 345 passed, 4 skipped (perf). In the failure, `crop.spec.ts`, someone's typing had gone into the test's window (the margin read "36" and stray letters, which the dialog refused); it then passed 64 of 64.

### Security check (2026-11-10)

A check of dependencies, Electron settings, IPC, child processes, content handling and stored data, at the owner's request. No high-severity issues.

**Checked and fine:**
- **Dependencies:** the production audit is clean.
- **Electron settings:** sandbox and context isolation everywhere; a strict CSP (only `wasm-unsafe-eval`); pop-ups, navigation, webviews and permissions blocked; the app window's network limited to its own origin.
- **IPC:** every handler checks its sender; files come only through dialog grants, and fonts only from PaperTidy's own scan.
- **Links and PDF scripts:** links open for http, https and mailto only; PDF JavaScript can't run.
- **Child processes:** started without a shell.
- **The hidden windows** for local HTML and print are confined to their own folder.
- **Stored data:** the keychain seals signatures, the log scrubs passwords, and temp folders are owner-only.

**Fixed** (owner's answers: an allowlist, archives save-only, private addresses blocked only from public pages):
1. **Attachments** open only known-safe types (documents, pictures, audio, video), marked as downloaded (Mark of the Web; macOS quarantine).
   - Tests: `attachments.test.ts` (including the Windows types the old list missed), `attachment-files.test.ts` (the mark read back on Windows; macOS's on macOS only).
2. **Web Page to PDF** denies permission checks, and a public page can't reach localhost or private networks.
   - Tests: `net-address.test.ts`; `html-office.spec.ts` still converts a page served from localhost.
3. **Office conversions** use an owner-only temporary folder. Test: `office.test.ts` (0700; macOS and Linux).
4. **Electron 44.9.1 → 44.10.2:** upstream Chromium, V8, Skia and PDFium backports.

**Left as they are:**
- **Test switches** (`PAPERTIDY_SOFFICE`, `PAPERTIDY_E2E_PRINT`, the test-hooks flag) work in packaged builds; the packaged tests need them, and using them requires control of the environment or command line.
- **Dev-only advisories** (fast-uri, minimatch) don't ship.

**Open for the owner:** Electron 45 is now the current stable (PaperTidy is on 44, still supported). The stack says "current stable", so upgrading is a decision to make.

**Runs** (Electron 44.10.2):
- **Unit and engine:** 883 passed, 2 skipped (the macOS quarantine and macOS/Linux folder-permission checks).
- **Built E2E:** 337 of 338 passed (5 skipped). The failure was `bookmarks.spec.ts`: its drag selected the whole line, likely from character positions read while the view was still scrolling. The test now waits for the view to settle, then passed 15 of 15.
- **Packaged** (0.1.0, rebuilt): 339 passed, 4 skipped (perf).

**QA for the owner:**
1. Open a `.docx` attachment: Word opens it in Protected View.
2. A `.zip` or `.html` attachment is refused, with a Save button.
3. Convert a web page (File > Create PDF > From Web Page…) as before.

### Review after X2 (2026-11-03)

A review of X1 and X2 against the rules, with probes for suspected bugs, at the owner's request.

**Fixed:**
- **Links lost under text-only redaction:** MuPDF deletes the links under redaction marks.
  - **Where it bit:** Edit Text's replacement removed a hyperlink over the line, and Sanitize's hidden-text removal did the same over hidden text.
  - **The fix:** both now put back every link the redaction dropped. Apply Redactions still removes them, as it should.
  - **Tests:** `text-edit.test.ts` › "a link over the replaced line stays…"; `redact.test.ts` › "hidden text goes; a link over it stays".
- **Edit Text could delete unseen text:** a glyph whose character the font doesn't name counted as a space when checking that an operation draws only the edited line. Such a line is now replaced instead. Test: "an operation that also draws other text…".
- **Typing lost when switching lines:** clicking another line while editing one opened the new editor and dropped the typing, because the press kept focus in the old editor. The open editor is now written first. Test: `edit-text.spec.ts` › "clicking another line while typing…".
- **Export header rows:** a table bold throughout made all but its last row header rows. It now gets 1, and any table at most 3. Test: `export-tables.test.ts` › "a table bold throughout…".
- **Accessibility:** the Edit Text editor and its three verdicts are now in the axe scan (no problems found).

**Checked, nothing to fix:**
- **Speed:**
  - `textLineAt` on a whole embedded Noto Sans (3,035 characters ink-tested): 122 ms the first time, 7 ms after (cached).
  - Export with table finding on the vector stress fixtures: 86 ms and 175 ms.
- **Audit:** the production audit is clean. The dev-only advisories (fast-uri, minimatch) are unchanged.
- **Code scans:** no `any`, TODOs or `console.log`; every test skip has a reason.

**Built after it, on the owner's approval:** **keyboard access to Edit Text** (D-045).
- **How it works:**
  - The page's lines are one tab stop, the arrows move between them (across pages), and Enter edits.
  - Choosing the tool from the keyboard lands on the first line.
  - Closing the editor comes back to the line.
- **Tests:**
  - `edit-text.spec.ts` › "keyboard only…": the tool from the keyboard, Down twice, Enter, type, Enter (written; focus back on the line), Esc, End then Down onto page 2, Page Up, and Enter on a replaced line opening its text-box editor.
  - The axe scan has the line group focused.
- **QA for the owner:** with the keyboard only, Edit > Edit Text & Images, Tab to the Edit Text tool, Enter, then arrows, Enter, type, Enter. A screen reader says "Line n of m: …" on each line.
- **Runs:**
  - **Unit:** 878 tests pass.
  - **Built E2E:** a first full run had 336 of 338 pass; a second was clean (338 passed, 5 skipped).
  - **Packaged:** 338 of 339 passed (4 skipped).
- **Flaky tests to watch:** the failures were three timing-sensitive annotation tests, one each, in Comment mode where Edit Text doesn't run. Each passed when repeated (24 of 24, and 33 of 33 on the package). Root causes not found.
  - `ink.spec.ts` › "the pen draws smoothed ink…": 137 points kept, fewer than 80 expected
  - `move-resize.spec.ts` › "drag moves an annotation…": the Esc-cancelled drag moved it
  - `shapes.spec.ts` › "drawing on a /Rotate 90 page…": timed out

**After the fixes:**
- **Unit and engine:** 878 tests pass.
- **E2E, built:** 336 of 337 passed (5 skipped). The failure was the command palette's "Rotate Page Right": the page didn't turn within 5 s, once, and the test passed 10 of 10 alone.
  - **Likely cause** (the failure's snapshot was lost to the reruns): the palette lists the menu as it was when it opened, and just after a file opens the page commands may still be disabled. Enter on a disabled entry does nothing.
  - **The fix:** the test now reopens the palette until Rotate is enabled. It passed 10 of 10.
- **E2E, packaged** (0.1.0, rebuilt): 338 passed, 4 skipped (perf).

### X2: Higher-fidelity PDF → Word (done on Windows, 2026-11-02)

**Investigated first** (D-046), on three PDFs:
- **PaperTidy's own writer:** good text and styles, but no tables or columns.
- **MuPDF's DOCX writer:** not in the WASM build; through PyMuPDF it lost 16–41 % of the words and wrote an invalid table.
- **pdf2docx:** good tables and columns, but no styles, and it needs Python, PyMuPDF and OpenCV.
- **Word automation:** hung unattended.
- **LibreOffice:** not installed, so not measured.

The owner approved extending PaperTidy's own writer, with pdf2docx's methods.

**Built:**
- **Tables in the export model:**
  - Ruled ones come from MuPDF's table finder, with merged cells where a line is missing.
  - Unruled ones come from rows lined up in 3 or more columns of short cells.
  - Header rows are the leading bold rows.
  - A table that runs onto the next page, its header repeated, becomes one table.
- **Page columns:** blocks standing side by side.
- **Word:** real tables (the PDF's widths, borders where the PDF had lines, merged cells, header rows repeated on each page) and column sections.
- **HTML:** tables (`thead`, `colspan`/`rowspan`) and CSS columns.
- **Markdown:** pipe tables.
- **The export toast** now says Word keeps tables and columns (still experimental).
- **Code:** `engine/export/tables.ts` (new), plus `model.ts`, `docx.ts`, `html.ts` and `markdown.ts`. Headings for bookmarks skip table finding.
- **Fixtures** (version 23): `export-tables.pdf` and `export-columns.pdf`.

**Evidence:**
- **Detection:** `export-x2.spike.test.ts` (S90):
  - every fixture table with its rows, columns, header and cell text, including the "Q3" cell spanning 3 columns and the 15-row table joined across pages
  - 2 and 3 columns found
  - no tables in 14 other fixtures (simple, exportStructure, textFeatures, nonLatinGenerated, properties, secrets, sanitize, organizer, forms, annotated, three text-edit fixtures, 20 pages of pages500)
- **Writers:** `export-tables.test.ts`:
  - **Word:** 4 tables with the right columns and rows; borders only on the ruled ones; header rows; `gridSpan` 3 for Q3; the page-crossing table's header once; the list, prose and labels left as paragraphs; a `vMerge` placeholder for a cell merged down; sections with 1, 2, 1, 3, 1 columns.
  - **HTML:** ruled and plain tables, `colspan`, `thead`, column divs.
  - **Markdown:** pipe tables.
- **UI:** `export-document.spec.ts` › "Word export of tables and columns…": File > Export > Word through the menu gives 4 tables, 3 with borders, a span and header rows.
- **Outside PaperTidy** (python-docx 1.2.0, throwaway environment): every table and section reads back.
- **Re-measured:** on the investigation's report PDF, PaperTidy now writes both tables (40 cells) and the columns, with 100 % of words and its Heading styles.
- **Interop files** for the owner: `tests/fixtures/generated/spikes/x2-tables.docx`, `x2-columns.docx` and `x2-tables.html`.
- **Totals:**
  - **Unit and engine:** 133 files, 874 tests, all passing (`pnpm check`).
  - **E2E** (`PAPERTIDY_E2E_FAKE_CLIPBOARD=1`):
    - **Built:** 334 of 335 passed (5 skipped). The failure was Fill & Sign's typewriter test, flaky since M19: its second Escape sometimes went back to View. The test was fixed to stop at Select, then passed 10 of 10 (`--repeat-each=10`).
    - **Packaged** (0.1.0, rebuilt): 336 passed, 4 skipped (perf).

**Known gaps:**
- **Flowing, not positioned:** no exact layout, fonts or line breaks (by choice, answer 2).
- **Lists** still need the marker and text in one line of the PDF.
- **Unruled tables** need 3 columns or more; two-column label lists stay paragraphs.
- **Tables inside page columns** are fitted to the full text width.
- **Merged cells** come only from ruled tables. Shaded cells and cell colours aren't kept.
- **Markdown** has no merged cells.

**Follow-ups:** none planned. The roadmap's modules are all done.

**Interop check:** Word ☐  LibreOffice ☐  Google Docs ☐ (owner, with the spike files and a real document)

**Manual QA checklist (owner):**
1. **Export `x2-tables.docx`'s source** (`tests/fixtures/generated/export-tables.pdf`) to Word and open it in Word:
   - 4 tables, the first three with lines
   - "Q3" spans three months
   - the long table is one table whose header repeats if it crosses a page
2. **Export a real invoice or report with tables** and compare it with the PDF: cells in the right places; no table made out of ordinary text.
3. **Export a two-column article:** Word shows two columns where the PDF had them.
4. **The same file to HTML and Markdown:** tables render in a browser and in a Markdown viewer.

### X1: Edit existing text (done on Windows, experimental, 2026-11-02)

**Built** (D-045):
- **Edit Content > Edit the page's text** (the new tool after Select): the line under the pointer is outlined. A click opens a one-line editor over it, with the verdict:
  - **Edits in place** (green), in its font and size; or
  - **Replaced: closest font X** (amber), with the reason: "Its font can't show Ω", "The line mixes fonts or styles", "The text is inside a form…", "A Type 3 font…", "Vertical text", and others.
  - It updates as you type; the engine is asked which font can really show the text, and "No font PaperTidy has can show this text" (red) says so before Enter.
  - Enter or leaving writes it, Esc drops it. One undo step, "Edit Text".
- **In place:** the line's own operations are rewritten in its own font. Font, size, colour, position and direction are kept, and text after it doesn't move. The characters it accepts are those the font can really draw (a subset offers only what it kept).
- **Replaced:** the old glyphs go by text-only redaction (images, vector art and neighbouring lines stay), and the new text is set on the same baseline in the closest font. The replaced line has an amber outline and a "Replaced" tag on hover for the session.
- **The old text is gone from the saved file:** the next save after an edit is full; on a signed document, PaperTidy warns first.
- **Code:**
  - engine: `engine/content/text-state.ts` (interpreter), `engine/content/pdf-font.ts` (font dictionaries), `engine/content/text-edit.ts`, the `replaceTextLine` command and `textLineAt`
  - shared: `shared/text/font-match.ts`
  - renderer: `viewer/content/TextLineEditor.tsx`, the Edit Text tool in `ContentLayer.tsx` and `EditContentToolbar.tsx`
- **Fixtures** (version 22): `text-edit-standard`, `-embedded`, `-mixed` and `-overlap`.

**Evidence:**
- **The interpreter:** `text-edit-x1.spike.test.ts` › S87. All placed glyphs (about 45,000 on 11 fixtures: the four new ones, simple, textFeatures, nonLatinGenerated, properties, exportStructure, secrets, the first 20 pages of pages500) are within 0.5 pt of structured text.
- **In place keeps font, size, colour and position; the old text is gone from the bytes; one undo step:** `text-edit.test.ts` › "a standard-14 line…". Every decoded stream of the saved file is searched for the old number.
- **Other lines don't move:** every in-place test compares every other line's position before and after. Cases covered:
  - TJ kerning
  - T*, ' and "
  - Tc/Tw, Tz and Ts
  - Tm scaled and rotated 45°
  - cm
  - a paragraph's middle line
  - a /Rotate 90 page and an offset crop
  - accents in WinAnsi
  - an embedded subset (Latin and Greek)
  - a simple embedded TrueType
  - a ligature line
- **A subset offers only its glyphs:** "an embedded subset…": every letter the page uses is offered, and q, z, Q, Z aren't.
- **Replacement:** "a character the font lacks…": the standard 14 is refused (MISSING_GLYPHS); in Noto Sans the old glyphs are gone, and the new line sits at the old origin and size.
- **Nothing else changes:** "images, vector art and touching lines are untouched". After replacing four lines, pixels of the image, the rule and the panel equal the original's, and the line 13 pt below is intact.
- **Says why:** "says why a line can't be edited in place" (form, Type 3, two fonts).
- **Refusals:**
  - with redaction marks on the page (REDACTIONS_PENDING)
  - when the line has changed (TEXT_NOT_FOUND)
  - "the next save … is full"
- **Closest font:** `font-match.test.ts`: family keys from PDF names, bundled then system by name, standard 14 by name or style, Noto for non-WinAnsi text.
- **UI:** `edit-text.spec.ts`:
  - hover outline, "Edits in place", Enter, search finds the new text and not the old, "Edit Text", undo
  - Ω gives "Replaced: closest font Noto Sans"; → gives "No font PaperTidy has…"; Esc changes nothing; the replaced box is marked and shows "Replaced" on hover
  - the mixed-fonts line says why before typing
- **Interop files** for the owner: `tests/fixtures/generated/spikes/x1-in-place.pdf` and `x1-replaced.pdf` (made by the S88/S89 spike).
- **Totals:**
  - **Unit and engine:** 131 files, 866 tests, all passing (`pnpm check`).
  - **E2E** (`PAPERTIDY_E2E_FAKE_CLIPBOARD=1`):
    - **Built:** 334 passed, 5 skipped (perf, packaged-only).
    - **Packaged** (0.1.0, rebuilt): 335 passed, 4 skipped (perf).

**Known gaps:**
- **One line at a time;** no reflow into the next line, and kerning inside an edited line is not kept.
- **Read-only cases, always replaced:**
  - CMaps other than Identity-H
  - vertical text
  - Type 3 fonts
  - text in forms (including OCR layers and PaperTidy's own text boxes, which open their own editor)
  - lines drawn in pieces or mixing fonts or colours
- **Fonts with very many glyphs:** over 4,000 codes aren't ink-tested, so only what the page shows is offered in place.
- **A replaced line** becomes a PaperTidy text box (editable as one later, upright).
- **Replacing needs the page's redaction marks** applied or removed first.
- **The session marker** goes when PaperTidy closes.

**Follow-ups:** none planned. X2 (PDF → DOCX) is next: investigate and report first.

**Interop check:** Acrobat ☐  Preview ☐  Chrome ☐ (owner; the two spike files, and a real document after QA step 2)

**Manual QA checklist (owner):**
1. **Open a real invoice or letter** (Word or Acrobat made). Edit > Edit Text & Images, then the Edit Text tool (the second button). Hover lines: each is outlined.
2. **Change a number in a line** that says "Edits in place". The line looks the same apart from the change, and text after it hasn't moved. Save, then open in Acrobat, Preview and Chrome, and search for the old number: not found. Acrobat ☐ Preview ☐ Chrome ☐
3. **Type a character the font lacks** (or edit a line marked "Replaced"). The badge names the font it will use and why. After Enter, nearby lines, pictures and rules are unchanged, and hovering the new text shows "Replaced".
4. **Ctrl+Z** brings the old line back; Esc while typing leaves it unchanged.
5. **On a signed document,** editing a line warns first.

### M21: Review follow-ups (done on Windows, 2026-10-31)

**Built** (the five items "Review after M20" found missing):
- **Preferences > Memory for drawn pages:** 256 MB to 4 GB, applied at once.
- **Select All:** the whole document's text (Ctrl/Cmd+A, Edit > Select All).
  - Long copies and markups show progress with Cancel.
  - Marking up more than 50 pages asks first.
- **Right-click menus:**
  - **Page area:** on text (Copy, Select All, Highlight, Underline, Strikethrough, Find); on an annotation (Copy, Cut, Delete, Properties…, Flatten); on the page (Paste Annotations, Select All, Rotate Page Right/Left, Add Bookmark Here).
  - **Thumbnails and organizer pages:** Rotate, Duplicate, Extract…, Insert Blank Pages…, Delete.
  - **Tabs:** Close, Close Others, Show in Folder, Copy Path.
  - Shift+F10 and the Menu key open them.
- **Annotations:**
  - **Marquee select:** in Comment mode, from blank space; Shift adds.
  - **Vertex handles** on polylines and polygons: drag, or arrow keys.
  - **Copy, cut and paste** within a document and between documents: pasted where they were, or offset on their own page; selected; one undo step.
- **Merge** takes images (one page each) and Office documents (through LibreOffice), with progress and Cancel.

**Evidence:**
- **Cache budget:** `welcome.spec.ts` › "Preferences: the memory for drawn pages…" (the viewer's budget goes from 512 MB to 2 GB at once).
- **Select All:** `selection.spec.ts`:
  - "Select All (Ctrl+A) selects the whole document's text…": pages 1–4 of `textFeatures`, the empty page 5 left out, the copied text in order.
  - "Select All on 1500 pages…": the selection spans 1–1500. Copying shows "Copying… page n of 1500" and Cancel copies nothing. Highlighting asks first, and Cancel adds nothing.
- **Context menus:**
  - `context-menu.spec.ts`: text (Copy works), an annotation (selected, Delete), the page (Rotate Page Right turns that page, Shift+F10 opens it), a thumbnail (Rotate Right turns that page only), a tab (Show in Folder, Copy Path, Close Others).
  - The open menu is in the axe scan (`accessibility.spec.ts`).
- **Marquee:** `marquee.spec.ts`: four rectangles; a box selects the left two, Shift adds the right two, and a click clears. `annot-geometry.test.ts` covers `annotationsInBox`.
- **Vertices:**
  - `shapes.spec.ts` › "a polygon's vertices…": vertex handles and no box handles, a drag with a preview, "Move Vertex", undo, and Shift+→ moving 10 pt.
  - `annotations.test.ts` › setVertices (S86: style kept, redrawn, one undo, bad input refused).
- **Copy and paste:**
  - `annot-clipboard.test.ts` (S85): into another engine, types, places, colours and text kept, appearance streams and new names in the saved file, one undo; placed and kept on the page; form fields not copied.
  - `annot-clipboard.spec.ts`: Ctrl+C, Ctrl+V into another document, two pastes on the same page at +10 and +20, Ctrl+X, and Paste from the menu.
- **Merge:** `merge.spec.ts` › "images and Office documents join a merge…": a PDF, a JPEG, a WebP and a .docx (fake LibreOffice) make 5 pages.
- **Totals:**
  - **Unit and engine:** 128 files, 838 tests, all passing (`pnpm check`).
  - **E2E** (`PAPERTIDY_E2E_FAKE_CLIPBOARD=1`):
    - **Packaged** (0.1.0, rebuilt): 332 passed, 4 skipped (perf).
    - **Built:** 330 of 331 passed (5 skipped). The new vertex test clicked Comment again after `open()` had already entered it, which re-fit the page while it was drawing. Fixed; `shapes.spec.ts` then passed 15 of 15 (`--repeat-each=3`).

**Known gaps:**
- **Vertices:** no adding or removing them.
- **The annotation clipboard** lasts for the session and is PaperTidy's only: other apps can't paste annotations.
- **Marquee** works on one page at a time, as the selection does.
- **The context menus** cover the page area, thumbnails, organizer and tabs. The sidebar's other panels (comments list, attachments, layers) keep their own buttons; bookmarks already had a menu.
- **Find "…"** uses the selection's first 200 characters.

**Manual QA checklist (owner):**
1. **Preferences:** set Memory for drawn pages to 2 GB, then scroll a big document back and forth.
2. **Ctrl+A on a long real document**, then Ctrl+C: the progress toast appears, and the whole text pastes into a text editor.
3. **Right-click** text, an annotation, blank page space, a thumbnail and a tab (a touchpad two-finger tap too), and Shift+F10.
4. **Comment mode:**
   - drag a box round some annotations; Shift adds
   - draw a polygon and move its corners with the mouse and the arrows
5. **Copy a placed signature and an image stamp** to another document: they look the same there. Save it, then open it in Acrobat, Preview and Chrome. Acrobat ☐ Preview ☐ Chrome ☐
6. **Merge** a PDF, a photo and a Word file (with LibreOffice installed). The merged file opens in Acrobat, Preview and Chrome.

### Review after M20 (2026-10-31)

A full review of docs, code, rules and dependencies, at the owner's request.

**Fixed:**
- **Thumbnail privacy (M19):** page 1 of a password-protected file was stored unencrypted in `userData/thumbnails`. A thumbnail could also show a page from before it was redacted.
  - Protected documents now get no thumbnail, and a file's thumbnail is dropped whenever PaperTidy saves over it.
  - Tests: `welcome.spec.ts` › "no thumbnail for a password-protected file…", `recent-pins.test.ts`.
- **Security updates** (`pnpm audit`):
  - **node-forge 1.4.0 → 1.4.1:** 12 advisories, among them a PKCS#12 MAC forgery and X.509 chain bypasses (Digital IDs, M9).
  - **Electron 44.9.0 → 44.9.1:** a high advisory on compromised intermediate certificates.
  - The production audit is now clean. Dev-only advisories (fast-uri, minimatch) don't ship.
- **CI would have failed on every OS:** Electron 44 downloads its binary only when first asked for, and the CLI tests used a fixed path to it. They now ask through `require('electron')`.
  - Checked with a fresh install, as on a CI runner: the binary is fetched on demand.
- **A test that would fail on macOS and Linux:** the stamp-store test passed a Windows path. It now uses this system's.
- **Small:**
  - each Start Watching added a window listener that was never removed
  - the fixed-shortcut list was kept twice (main and the editor); it's now one shared constant

**Checked, nothing to fix:**
- **Code scans:**
  - no skipped or focused tests (two platform skips with reasons)
  - no TODOs, no `any`, no stray `console.log`
  - every `eslint-disable` has a reason
- **IPC:** every handler goes through the trusted-sender check.
- **Batch outputs:** names are made safe, and main refuses to overwrite inputs.
- **Rule 7:** no network use apart from URL-to-PDF (user-initiated) and local files.
- **The CLI** finds saved Actions where the packaged app keeps them.

**After the fixes** (Electron 44.9.1, node-forge 1.4.1):
- **Unit and engine:** 832 tests pass.
- **E2E:** 320 built and 321 packaged pass (the skips are the perf tests, and the packaged-only test in the built run).
- **The package:** rebuilt with `pnpm build:os`.

**Missed: follow-ups earlier modules left for M19 that M19 didn't do.** All five were built in M21 (above):
- **Context menu** (right-click: Copy, Select All…): M2's follow-up.
- **Select All in the whole document** (Ctrl+A now selects the current page): M2.
- **Render-cache budget in Preferences** (the setting exists; no UI): M1.
- **Annotations:** marquee select, vertex editing, copy and paste: M4.
- **Merging non-PDF files** (images, Office) in Merge: M5, which pointed at M15; M15 became Compare.

### M20: Packaging and release (done on Windows; macOS and Linux wait for the first CI run, 2026-10-31)

**Built:**
- **Icon:** `build/icon.svg` → `build/icon.png` and `build/icons/` (`pnpm icon`, Chromium in a hidden Electron window). It's in the Windows executable and installer, and is the Linux window icon.
- **Packages** (0.1.0):
  - **Windows:** `PaperTidy-Setup-0.1.0.exe` and `PaperTidy-0.1.0-portable.exe`.
  - **macOS:** an unsigned dmg for arm64 and for x64.
  - **Linux:** AppImage and deb, with `papertidy.desktop`.
  - Every package carries `resources/licenses/` (LICENSE, THIRD-PARTY-NOTICES.txt for 123 packages).
- **Smoke suite:** `@smoke` (10 tests), `pnpm test:smoke:packaged`, including `packaged.spec.ts` for the package's own contents and the CLI launcher.
- **CI:** `.github/workflows/build.yml`: check, package, smoke-test and upload on Windows, macOS and Linux. `pnpm ci:smoke` and `pnpm build:os` do the same locally.
- **`docs/INSTALL.md`:** opening the unsigned builds on each system, the default PDF app, the CLI on PATH, data folders, licences.
- **D-012:** the test hooks stay in release builds, behind their flag.

**Evidence:**
- **"electron-builder: macOS dmg (arm64 + x64), Windows NSIS installer + portable, Linux AppImage + deb":**
  - **Windows:** `pnpm build:os` makes both Windows artifacts with the new names; the installer compiles with its include.
  - **macOS and Linux:** configured, building in CI. They can't be built on Windows, so they're unverified until the first run.
- **"WASM, tesseract data and fonts shipped as resources; paths verified in packaged builds":**
  - `packaged.spec.ts` (the asar alone; the CLI with its WASM, models and fonts; the icon; the licences).
  - The other @smoke tests show the package rendering, recognizing text (`ocr.spec.ts` acceptance), loading bundled fonts and printing.
  - The full suite also runs against the packaged app.
- **"App icon, .pdf file associations, single instance":**
  - **Icon:** taken from the built `PaperTidy.exe`.
  - **File associations:** `PaperTidy.Document` and Default apps (M19); the mac document types and the Linux MIME type are in the config.
  - **Single instance:** `opening.spec.ts` › "a second launch forwards its file…" (@smoke).
- **"Short doc explaining how to open them":** `docs/INSTALL.md`.
- **"GitHub Actions matrix build (mac/win/linux) uploading artifacts":** the workflow parses (one job, three OSes, 11 steps) and its steps run locally as `pnpm ci:smoke`. **Its first real run waits for you to push to a private GitHub repository.**
- **"E2E smoke test against the packaged app on each OS":** 10 of 10 on the Windows package. macOS and Linux get it in CI.
- **Totals:**
  - **Unit and engine:** 127 files, 831 tests, all passing (`pnpm check`).
  - **E2E** (`PAPERTIDY_E2E_FAKE_CLIPBOARD=1`):
    - **Built:** 319 passed; 5 skipped (the 4 perf tests, which need `PAPERTIDY_PERF=1`, and `packaged.spec.ts`, which needs a package).
    - **Packaged** (`release/0.1.0/win-unpacked/PaperTidy.exe`, built by `pnpm build:os`): 320 passed; 4 skipped (perf).
    - **Smoke** (`pnpm test:smoke:packaged`): 10 of 10.

**Found along the way** (D-003): MuPDF's WASM build can't open SVG. Chromium's offscreen capture failed in Electron 44 here (`UnknownVizError`); a canvas in a hidden window works. `pnpm licenses` is a built-in pnpm command, so PaperTidy's script is `pnpm notices`.

**Known gaps:**
- **CI hasn't run:** there's no remote and no `gh` here. The first run may need fixes for macOS and Linux (fonts, paths, timing, the sandbox), which have never run PaperTidy.
- **The full E2E suite on macOS and Linux** comes after the smoke suite is green there.
- **Unsigned:** SmartScreen and Gatekeeper warn on first open. Signing and notarization need paid certificates.
- **The portable Windows build and the AppImage** aren't registered for PDFs and don't reach the CLI launcher.
- **No auto-update** (`publish: null`): a new version is downloaded by hand.
- **The deb is x64 only;** no arm64 Linux.
- **Electron 44 needs macOS 12 or later.**

**Manual QA checklist (owner):**
1. **Push to a new private GitHub repository** (for example `git remote add origin …` then `git push -u origin main`). Watch **Actions > Build**: all three jobs green, and three artifacts. Send me any red job's log (or the `test-results-<OS>` artifact).
2. **Windows:** run `PaperTidy-Setup-0.1.0.exe` (SmartScreen > More info > Run anyway):
   - the Start menu and taskbar icon
   - Default apps lists PaperTidy (M19)
   - double-click a PDF
   - the CLI from `%LOCALAPPDATA%\Programs\PaperTidy\resources\cli`
   - uninstall
   - `PaperTidy-0.1.0-portable.exe` runs
3. **macOS** (CI's dmg, on your Mac):
   - drag to Applications
   - right-click Open (on Sequoia, Privacy & Security > Open Anyway), or `xattr -dr com.apple.quarantine /Applications/PaperTidy.app`
   - the icon on a Retina screen
   - open a PDF from Finder (Open With > PaperTidy)
   - OCR a scan, print, and run the CLI from `Contents/Resources/cli`
4. **Linux** (CI's AppImage and deb):
   - **AppImage:** `chmod +x`, then run it (libfuse2).
   - **deb:** `sudo apt install ./PaperTidy-0.1.0-linux-amd64.deb`. PaperTidy is in the menu; Preferences > Make PaperTidy the Default PDF App; double-click a PDF.
5. **Licences:** `resources/licenses/THIRD-PARTY-NOTICES.txt` opens and lists mupdf and tesseract.js.
6. **Interop:** a PDF annotated and saved by each OS's build opens in Acrobat, Preview and Chrome. Acrobat ☐ Preview ☐ Chrome ☐

### M19: UX polish (done on Windows, 2026-10-30)

**Built:**
- **Spikes:**
  - **S79:** the root font size scales the app's controls while pages keep their physical size (`welcome.spec.ts` › "UI size…").
  - **S80:** menu snapshot and shortcut changes applied when the menu is built (`menu-snapshot.test.ts`, `shortcuts.spec.ts`).
  - **S81:** the installer compiles with PaperTidy's RegisteredApplications include. Installing it is the owner's check.
  - **S82:** blob: images were already allowed by the CSP.
- **Command palette** (View > Command Palette…, Ctrl/Cmd+K): every item of the live menu, plus tool modes and the comment and Fill & Sign tools, with fuzzy search, arrow keys and checked marks. Menu items that act on a document are now disabled while none is open.
- **Help > Keyboard Shortcuts…** (Ctrl/Cmd+/): every menu, tool and viewer shortcut, filterable.
  - Change one by pressing the new keys; main takes the press before the menu does.
  - Conflicts offer to move the shortcut; Remove, Reset and Reset All.
  - Changes are kept in settings and applied to the menu.
- **Tool modes:** a mode bar (View, Comment, Edit, Organize, Fill & Sign, Protect, Tools).
  - **Edit:** Edit Text & Images, Prepare Form, Watermark, Header & Footer, Page Numbers, Background, Bates.
  - **Protect:** redaction plus Apply, Sanitize, Passwords & Permissions, Sign with Certificate, Properties.
  - **Tools:** a grouped panel of everything else.
  - The menu's toggles now switch modes. Escape goes back to View.
- **Appearance:**
  - **UI Size** 80–150 % (View menu and Preferences).
  - **Welcome screen:** cards with page-1 thumbnails, Pinned above Recent, a pin button, and a right-click menu (Open, Pin, Show in Folder, Remove).
- **Tabs and split view:** tabs drag to a new place or move with Ctrl/Cmd+Shift+Page Up/Down. View > Split View shows two documents side by side, with a resizable divider; a click makes a pane active.
- **Default PDF app:** Preferences > Make PaperTidy the Default PDF App.
  - **Windows:** opens Default apps at PaperTidy; the installer now registers PaperTidy there.
  - **macOS:** shows the Finder steps.
  - **Linux:** runs xdg-mime.
- **Accessibility:**
  - axe-clean (WCAG 2.1 A/AA, serious and critical) on the welcome screen, viewer, every mode and 16 dialogs, in light and dark themes
  - darker muted text
  - a tab bar that holds only tabs, with arrows, Home, End and Delete
  - labels for the print and batch fields
  - F6 / Shift+F6 between regions, and a focus ring on the page area
- **Log:** `userData/logs/papertidy.log` (rotated, passwords hidden, floods limited). Help > Reveal Logs, Help > About PaperTidy.
- **Performance harness:** `tests/e2e/perf.spec.ts` with `PAPERTIDY_PERF=1`. The thumbnail work moved into the worker.

**Evidence:**
- **"Command palette (Cmd/Ctrl+K) covering every action":**
  - `command-palette.spec.ts` › "lists every menu action…":
    - every runnable menu item's id, read from the menu itself, is in the palette, plus role items and tools
    - Ctrl+K is the item's accelerator
    - disabled without a document; a radio item works
  - "runs a menu action and a comment tool…": "rpr" runs Rotate Page Right; Highlight picks the tool.
  - `fuzzy-shortcuts.test.ts` covers the ranking.
- **"Customizable keyboard shortcuts and a shortcut cheat sheet":** `shortcuts.spec.ts`:
  - **Cheat sheet:** menu, tool and viewer keys, and the filter.
  - **Editor:**
    - Zoom In remapped to Ctrl+Alt+I; a conflict moves Ctrl+S
    - a bare letter is refused; a tool key changes, and works
    - every change is still there after a restart; Reset and Reset All
  - **Unit tests:**
    - `fuzzy-shortcuts.test.ts`: the key press to accelerator, validation and conflicts
    - `shortcut-recorder.test.ts`: main takes the press before the menu
    - `menu-snapshot.test.ts`
- **"Acrobat-style tool modes…":** `modes.spec.ts`. Each mode shows its own tools and closes the others. Tools runs a menu item. Escape closes a dialog first, then goes back to View. The menu toggles agree, and the bar works from the keyboard.
- **"Light/dark/system theme; UI scale":** the theme came in M0 and M1; UI scale is in `welcome.spec.ts` › "UI size scales the controls, not the pages…". At 125 %, the root is 20 px and the mode bar grows, while zoom and page width are unchanged. The setting survives a restart, and Preferences changes it.
- **"Tab drag-reorder; split view":** `split-view.spec.ts`:
  - drag and Move Tab Left/Right
  - two panes, a click activates one, find and Comment follow the active pane, the divider moves from the keyboard, closing a pane ends the split
  - it needs two documents
- **"Welcome screen with recent files (thumbnails) and pinned files":** `welcome.spec.ts` › "opened files get a thumbnail; pins stay on top…":
  - thumbnails written and shown
  - a pin survives a restart
  - Clear Recent keeps the pin and its thumbnail and removes the rest
  - Unit tests: `recent-pins.test.ts` (pin order, limit, thumbnail store).
- **"Register as a PDF handler (optional set as default)":**
  - **Registration:** `.pdf` is associated by the installer (M0), and the installer now declares PaperTidy's capabilities. `build:win` compiles the include.
  - **Set as default:** `welcome.spec.ts` › "Make PaperTidy the default PDF app…" (Settings opened, stubbed) and `default-app.test.ts` (all three systems).
  - **Installed behaviour** is the owner's QA.
- **"Keyboard-navigable UI with visible focus states and ARIA labels":** `accessibility.spec.ts`:
  - axe on 27 screens (viewer, 6 modes, 16 dialogs, and the viewer, shortcuts and welcome screen in the dark theme, plus the welcome screen in light)
  - keyboard only: open from the welcome screen, F6 through every region and back, tab-bar arrows, a mode chosen from the keyboard, Escape, Delete closes a tab
  - every visible button has a name in every mode
- **"Performance pass…":** `perf.spec.ts`, run three times. Typical results:

  | Measure | Before | After | Budget |
  |---|---|---|---|
  | Startup to welcome | 636 ms | 611 ms | 1.5 s |
  | 1500 pages: first page | 378 ms | 385 ms | 1 s |
  | 1500 pages: longest task while opening | 135 ms | 0 ms | 200 ms |
  | Scroll 1500 pages: frame p50 / p95 / longest | 18 / 22 / 47 ms | 18 / 22 / 37 ms | |
  | Scroll 1500 pages: long tasks | 0 | 0 | none over 200 ms |
  | Search 1500 pages | 4.7 s | 4.7 s | 10 s |
  | Huge images: first page | 1.02 s | 1.00 s | 3 s |
  | Huge images: longest task | 64 ms | 63 ms | 200 ms |

  The one hotspot the profile showed, the thumbnail encoding, was M19's own.
- **"Local log file and a Reveal logs menu item":** `logs.spec.ts` (the startup line; renderer errors kept with the password hidden; plain logs left out; Reveal Logs shows the file; About names the versions) and `logger.test.ts` (rotation, scrubbing, flood limit, an unwritable folder).
- **Totals:**
  - **Unit and engine:** 126 files, 829 tests, all passing (`pnpm check`).
  - **E2E** (`PAPERTIDY_E2E_FAKE_CLIPBOARD=1`: another program held the Windows clipboard during these runs, so copy tests read nothing without it), 319 tests:
    - **Built:** 318 of 319. The keyboard-only test raced its own focus (fixed).
    - **Packaged:** 317 of 319. The default-app test expected the development build's page, and `external.spec.ts` › "…offers Reload…" missed its toast once.
    - **After the fixes:** the three files pass 20 of 20 on both apps (`--repeat-each=2`).
    - **Perf harness:** run separately with `PAPERTIDY_PERF=1`.

**Found along the way** (D-003): synthetic key presses reach neither menu accelerators nor `before-input-event`; `MenuItem.click` runs role items given a window; AxeBuilder needs legacy mode in Electron. Also: the cert-sign E2E drags started off-screen once the mode bar moved the page down, and the compare-export and crop tests read state a moment too early. Fixed in the tests.

**Known gaps:**
- **Not tested on macOS or Linux:**
  - the Finder steps and xdg-mime
  - the native recent-file menu
  - `before-input-event` recording on macOS, where menus see keys first; that's the reason for the main-side recorder
- **Windows default app:** the installed RegisteredApplications entry and the Settings deep link are untested here, since that needs the installer run. A development build opens the plain Default apps page.
- **Recording shortcuts in tests** goes through the page's own keydown. The main-side path is unit-tested; real key presses are the owner's QA.
- **Split view:**
  - two different documents only, side by side only
  - the inactive pane shows no mode bar or tool panels
  - the sidebar opens in both panes
- **The tab close button** isn't reachable by Tab (Delete or Ctrl/Cmd+W instead), and screen readers don't announce it.
- **Thumbnails** are page 1 as it was when the file was opened, refreshed the next time PaperTidy opens it (once per run).
- **The palette** shows "Not available now" for disabled items without saying why.
- **UI Size** has no keyboard shortcut. A few sizes set in pixels (for example the sidebar width) don't scale.
- **Screen readers** haven't been tried; that's in the QA checklist.

**Manual QA checklist (owner):**
1. **Ctrl+K** (a real key press): type "rotate", Enter. Then **Ctrl+/**:
   - change Zoom In to Ctrl+Alt+I and press it for real
   - record Ctrl+S on another item: Save must not run
   - Reset All
2. **Modes:** click through each one. Press Esc with nothing selected: back to View.
3. **View > UI Size 150 %** on your HiDPI screen: the controls are bigger, and 100 % zoom is still the physical page size (measure a Letter page).
4. **Welcome:** open three PDFs, quit and restart: thumbnails. Pin one, then Clear Recent: the pin stays. Right-click a card: Show in Folder.
5. **Tabs:** drag to reorder; Ctrl+Shift+Page Down. **Split View:** two long documents, scroll both, edit in one, save.
6. **Installed build on Windows:**
   - install `PaperTidy Setup 0.0.1.exe`
   - Preferences > Make PaperTidy the Default PDF App: Settings opens at PaperTidy; choose it for .pdf
   - double-click a PDF, and check "Open with"
7. **macOS and Linux:** the default-app steps, when you have those machines.
8. **Keyboard and screen reader:**
   - unplug the mouse: F6 around the window, arrows in the tab bar and mode bar
   - Narrator (or VoiceOver) reads tabs, modes and buttons sensibly
9. **Help > Reveal Logs:** the log has startup lines and no document text.
10. **Interop:** a file edited and saved in split view opens in Acrobat, Preview and Chrome. Acrobat ☐ Preview ☐ Chrome ☐

### M18: Batch and automation (done on Windows, 2026-10-30)

**Built:**
- **Spikes:**
  - **S76** (`tests/spikes/batch-m18.spike.test.ts`): tesseract.js in plain Node with the bundled models read from local files, no network.
  - **S77, S78** (`tests/cli/cli-commands.test.ts`): the built CLI runs OCR under node and on PaperTidy's own runtime (`ELECTRON_RUN_AS_NODE=1`), from the files beside it.
- **Actions** (Tools > Actions…): name, steps (OCR, optimize, watermark, header & footer, Bates, flatten, sanitize, security) with compact editors, reorder, remove; New, Delete, Import…, Export… (`.papertidy-action.json`). Saved in `userData/actions.json` without passwords.
- **Tools > Run Action…:**
  - an Action; files or a folder (with subfolders); an output folder; a naming pattern with a preview
  - existing outputs: Ask, Skip or Replace
  - the Security step's passwords and one password for protected inputs, asked each run
  - a per-file table (waiting, the step being done, done → name, failed: why), Cancel after the current file, a summary, Show Folder
  - `papertidy-batch-log.txt` in the output folder
  - an output that would replace an input or an open document is refused by main
- **Tools > Watch Folder…:** while PaperTidy is open, PDFs that land in the watched folder and stop changing run through an Action into the output folder, each once (a replaced file again). It keeps watching with the window closed. There's an on-screen log, and `papertidy-watch-log.txt`.
- **Command line** (`src/cli/`, `pnpm build:cli`, `pnpm papertidy` from source):
  - **Commands:**
    - `merge`
    - `split` (`--every`, `--ranges`, `--bookmarks`)
    - `compress` (`--preset`, `--grayscale`)
    - `ocr` (`--lang eng+deu`, `--redo`, `--no-deskew`, `--no-rotate`, `--contrast`)
    - `encrypt`, `watermark`
    - `run-action` (a file or a saved Action's name)
  - **Common options:** `-o`, `--password`, `--overwrite`, `--recursive`, `--pattern`, `--quiet`.
  - **Exit codes:** 0, 1 (some failed) and 2 (usage).
  - **Packaged:** in `resources/cli/` with `papertidy.cmd` and `papertidy` launchers that run it on PaperTidy's executable.

**Evidence:**
- **"Action builder … save them as named Actions":** `tests/engine/batch.test.ts` (each step's check, the pipeline with watermark, header & footer, flatten, Bates across files, security, optimize, sanitize, OCR) and `tests/e2e/actions.spec.ts` (make, reorder, save, reopen, export, import, delete; no passwords on disk).
- **"Run on multiple files or a folder: output folder, naming pattern, per-file progress, error log, continue on failure":** `tests/e2e/run-action.spec.ts`. It covers the 20-file folder, the pattern preview, the per-row status, the log, Ask, Skip and Replace, the refusal to replace an input, and Cancel.
- **"Watch folder":** `tests/unit/folder-watch.test.ts` (steady files only, never twice, a replaced file again, existing files left alone) and `tests/e2e/watch-folder.spec.ts` (new files done, a damaged one logged, existing ones left, keeps watching with the window closed, Stop, the same folder refused).
- **"`papertidy <command>` … in plain Node, no Electron" and the seven commands:** `tests/cli/cli-commands.test.ts`. Every command, from source, then the built bundle under node, on Electron's runtime and through the packaged launcher (`release/0.0.1/win-unpacked/resources/cli/papertidy.cmd`).
- **Acceptance, "a batch of 20 files that includes one corrupted file finishes the other 19 and reports the failure":**
  - **Engine:** `batch.test.ts` › "20 files with one damaged…".
  - **CLI:** `cli-commands.test.ts` › "run-action with the built CLI…" (19 outputs, exit 1, the log says `done: 19; failed: 1`).
  - **App:** `run-action.spec.ts` › "20 files, one damaged…" (19 done rows and outputs, file-07 failed with its reason, the log names it, inputs unchanged).
- **Totals:**
  - **Unit and engine:** 120 files, 802 tests, all passing (`pnpm check`). The packaged-launcher test runs when a `build:<os>` package exists.
  - **E2E:** 303 of 303 on the built app and 303 of 303 on the packaged one (`release/0.0.1/win-unpacked/PaperTidy.exe`).

**Found along the way** (D-003): tesseract.js in Node needs its worker as a file and each core's `.wasm` beside it. `@types/node` has no `WebAssembly`. tsx runs a `.ts` entry as CommonJS.

**Known gaps:**
- **CLI fonts:** only the standard 14 and Noto Sans regular and bold. A step using another font (a system font, Noto Serif or Mono) fails on the command line, with a message.
- **CLI on PATH:** adding `resources/cli` to PATH is manual (M20 may add it to the installer). The portable Windows build unpacks to a temporary folder, so its launcher isn't useful; use the installed one.
- **Watch folder:** only while PaperTidy is open, one at a time, and the folder itself (not subfolders). Its settings aren't remembered across restarts. Polling every 3 s means a file waits 3–6 s.
- **Step editors** are compact: a watermark image, a header and footer's look and the optimize settings have fewer controls than the full dialogs (the defaults are the dialogs').
- **macOS and Linux:** the `papertidy` launcher is untested here.

**Manual QA checklist (owner):**
1. **Tools > Actions…:** make "Scan prep" (OCR → Optimize → Watermark → Header & footer `{page}` → Security with an open password). Save it, close and reopen it, export it, and import it back.
2. **Tools > Run Action…** on a folder of about 20 PDFs that includes a damaged one (rename a .txt to .pdf). Watch the table: 19 done, one failed with a reason. Open `papertidy-batch-log.txt`. The Security step asks for its password, and the outputs need it.
3. **Run it again into the same folder:** Ask offers Replace; Skip leaves those files out. Choose the input folder as output with pattern `{name}`: every file is refused, and nothing is changed.
4. **Cancel** an OCR batch midway: the current file finishes and the rest are "Not run (cancelled)".
5. **Tools > Watch Folder…:** watch a folder, then copy a large PDF into it (it waits until the copy finishes) and a damaged one. Close the window, drop another file, then Stop.
6. **CLI from the installed app:** open a terminal in `<PaperTidy>\resources\cli` and try:
   - `papertidy --help`
   - `papertidy merge a.pdf b.pdf -o ab.pdf`
   - `papertidy ocr scan.pdf -o scan-ocr.pdf --lang eng+deu`
   - `papertidy run-action "Scan prep" <folder> -o <out> --password x`
   - Check `echo %ERRORLEVEL%` after a batch with a damaged file (1).
7. **Interop check:** outputs of steps 2 and 6 open in Acrobat, Preview and Chrome (the encrypted ones with their password). Acrobat ☐ Preview ☐ Chrome ☐

### M17: Print (done on Windows, 2026-10-30)

**Built:**
- **Spikes:**
  - **S74** (`tests/spikes/print-m17.spike.test.ts`):
    - pages as vector SVG (text as outlines)
    - print flags applied by hand
    - print layer states by rewriting a throwaway copy
    - a gray device that keeps pages vector
    - costs: 100 pages in 0.3 s as SVG against 8.2 s as 300 dpi pictures
  - **S75** (`tests/e2e/print-spike.spec.ts`):
    - Chromium keeps SVG sheets vector, gives every sheet the paper's size, and fits, turns and centres as laid out
    - a CSS grayscale filter would rasterize
- **Fixture** (version 21): `print-mix.pdf`. Page 1 is Letter portrait with a highlight, a note without the Print flag and a filled field; page 2 is A4 landscape; page 3 is a small card.
- **File > Print… (Ctrl+P):**
  - printer (the default first), copies and collate
  - all pages, the current page, or a range
  - paper and orientation (suggested from the first page or the region)
  - fit, actual or a custom size; auto-rotate; centre
  - comments; form fields; grayscale; print as image (300 or 600 dpi)
  - a preview of the first sheet
  - **Print** goes to the chosen printer; **System Dialog…** hands over to the system's.
  - Options are remembered for the session.
- **Pages:** made in a job worker with progress and Cancel, laid out on paper-sized sheets, and printed from a hidden, sandboxed, script-free window (`main/services/print.ts`).
- **Print permissions:**
  - **"No printing":** refused until the document is unlocked.
  - **"Low resolution only":** prints 150 dpi pictures, and says so.
- **Layers:** M16's Print toggles are honoured.
- **Interop output:** `tests/fixtures/generated/spikes/m17-print.pdf` is the whole fixture as printed, through `printToPDF`.

**Evidence:**
- **"Page range and copies":** `tests/e2e/print.spec.ts` › "a range with copies to the chosen printer…": range 2–3, two copies, no collate, sent to the chosen printer. The output has exactly those two pages. Bad ranges are refused in "a bad range is refused…".
- **"Scale: fit / actual / custom; auto-rotate and center":**
  - **Layout:** `tests/unit/shared/print.test.ts` checks fit inside the margin, the turned page, no auto-rotate, actual size, custom with top-left placement, and the sheet in landscape.
  - **Output:** S75 and `print.spec.ts` show the A4 landscape page turned onto Letter, with every output sheet 612 × 792. The highlight is found exactly where `placePage` puts it.
- **"Include annotations and form fields on/off":**
  - `tests/engine/print.test.ts` › "comments and form fields come and go…", which also checks that the no-Print note never prints.
  - `print.spec.ts` › "comments and form fields on and off…", where the highlight is gone from the printed sheet when comments are off.
- **"Grayscale":** `print.test.ts` (gray pictures; gray SVG colours) and `print.spec.ts`: the printed highlight is gray, the output is still vector, and `color: false` is sent.
- **Layers:** `print.test.ts` › "layers print as the Print toggles say, print-only layers included".
- **"Spike the most reliable cross-platform approach … and record the decision":** S74, S75 and D-040.
- **"Text prints sharp; ranges and scaling are correct":**
  - **Sharp text:** text goes to the printer as vector outlines, which stay vector through Chromium's pipeline. `print-ipc.spec.ts` and `print.spec.ts` find no images in the output, and pypdf 6.13.1 reads `m17-print.pdf`: 3 Letter pages, 0 images.
  - **Ranges and scaling:** as above.
  - **Real printers on Windows and macOS** are in the QA checklist below; they can't be automated, and macOS is untested here.
- **The pipeline:**
  - `tests/e2e/print-ipc.spec.ts`: pages in, sheets out, options passed on, Cancel prints nothing.
  - `print.spec.ts` › "a document that doesn't allow printing…" (refused; low resolution prints pictures).
- **Totals:**
  - **Unit and engine:** 116 files, 780 tests, all passing (`pnpm check`, now with the Prettier check).
  - **E2E** (`PAPERTIDY_E2E_FAKE_CLIPBOARD=1`):
    - **Built:** 296 of 296.
    - **Packaged** (`build:win`): 295 of 296. `signed-save.spec.ts` › "comments on a signed file…" failed once at its `canUndo` check right after a save. The file then passed 12 of 12 on the packaged app (`--repeat-each=3`): transient, and code M17 doesn't touch.

**Found along the way** (D-003):
- Only `toPixmap` takes a print usage.
- An OCG's own `/Usage` overrides the configuration, and the configuration is read only when a document opens.
- The SVG writer exists and can write text as outlines.
- A CSS grayscale filter rasterizes in Chromium's print output.

**Known gaps:**
- **Real printers:** tested here only through `printToPDF`, the same Chromium pipeline. Real printing on Windows and macOS is the owner's check.
- **Grayscale:** shadings (gradients) keep their colour in vector output; the printer's `color: false` usually covers them. Print as image is fully gray.
- **Not on the roadmap:** duplex, pages per sheet, booklets, tray and finishing options (use System Dialog… for printer-specific settings).
- **System Dialog…** keeps PaperTidy's sheets. Choosing a different paper there scales or crops them.
- **Speed:** very large documents take a while to lay out (about 20 s per 100 pages in Chromium) before reaching the printer.

**Manual QA checklist (owner):**
1. **Windows:** File > Print… on a text-heavy PDF to a real printer. Text is crisp, and the page count and order are right.
2. **macOS:** the same.
3. **`print-mix.pdf`:**
   - pages 2–3, 2 copies: the A4 landscape page is turned and fitted on the paper
   - Actual size: the small card prints at 4 × 2.5 in (measure it); Custom 50 %
4. **Comments off:** the highlight doesn't print. **Form fields off:** "FIELD VALUE" doesn't print. The red note never prints.
5. **Grayscale** on a colour page. **Print as image** at 600 dpi.
6. **Layers:** a layered PDF with a print-only watermark, and a layer whose Print toggle you've turned off.
7. **System Dialog…:** pick a printer there and print.
8. **A document with low-resolution printing only** (M13's `m13-restricted.pdf`): it prints, slightly soft. A document with no printing allowed: Print is refused until it's unlocked.
9. **Interop check:** open `tests/fixtures/generated/spikes/m17-print.pdf` in Acrobat, Preview and Chrome. It's three Letter sheets laid out as printed. Acrobat ☐ Preview ☐ Chrome ☐

### M16: Document structure (done on Windows, 2026-10-29)

**Built:**
- **Spikes** (`tests/spikes/structure-m16.spike.test.ts`):
  - **S71:** relinking `/Outlines` keeps a moved bookmark's colour, style and action; undo restores it.
  - **S72:** layer toggles change renders but aren't journalled, unsaved or saved. MuPDF numbers layers in reverse. View and Print usage both render as the document says.
  - **S73:** attachments can be listed, read, added and removed with undo, through hand-built filespecs.
- **Fixtures** (version 20):
  - `layers.pdf`: Base on, Notes off, a print-only layer, a locked layer.
  - `outline-styled.pdf`: colour and style, nesting, a named action, a web link.
- **Bookmarks panel** (replaces the read-only tree):
  - click to go there
  - **Add Bookmark (Ctrl+B):** from the selected text, or the top of the view, renamed in place
  - rename by double click, F2 or the context menu
  - delete with the Delete key, the toolbar or the context menu
  - drag to reorder or nest (before, after or inside)
  - Alt+Shift+arrows to move, indent and outdent
  - Each change is one undo step, and a moved bookmark keeps its styling.
- **Document > Bookmarks from Headings…:** a job with progress and Cancel; Replace or Add after; a page range; up to three levels.
- **Attachments panel** (and Document > Add Attachment…):
  - **The list:** files attached to the document, and file attachment annotations with their page.
  - **Actions:** Save…, Add… or drop files on the panel, and Remove, with undo.
  - **Open:** a PDF opens in PaperTidy. Other files open with their app after you confirm. Programs and scripts never open.
- **Layers panel:**
  - Show and Print per layer, in the document's order. These are view settings, so nothing becomes unsaved.
  - Locked layers, and layers whose visibility the document controls, can't be toggled.
- **Page labels:** in the page box's tooltip and in bookmark tooltips, as well as M5's page box, thumbnails and organizer.
- **Interop outputs** (`tests/fixtures/generated/spikes/`): `m16-bookmarks.pdf`, `m16-headings.pdf`, `m16-attachments.pdf`.

**Evidence:**
- **"Bookmarks: add (from current view or selected text), rename, drag to nest/reorder, delete":**
  - **Engine:** `tests/engine/bookmarks.test.ts` › "add, rename, move into and out of a parent, delete…". It checks undo for every step and that colour and style are kept. It also checks the saved `/Count`s, and that MuPDF reads the saved file the same way. Plus refusals, a first bookmark, drop targets and paths after a move.
  - **App:** `tests/e2e/bookmarks.spec.ts`:
    - add from the view (renamed in place) and from selected text
    - rename by double click and the context menu
    - drag inside and before
    - Alt+Shift+arrows
    - Delete and undo
    - a click navigates
- **"Auto-generate bookmarks from headings":** `bookmarks.test.ts` › "bookmarks from headings" (levels, positions, depth, page range; replace and append as one undo step) and `bookmarks.spec.ts` › "Bookmarks from Headings…".
- **"Attachments panel: list, open, save, add, remove":**
  - **Engine:** `tests/engine/attachments.test.ts`: list with sizes and dates; bytes byte for byte; annotation attachments; adding under a taken name; remove; undo; survives a page move; which types may open.
  - **App:** `tests/e2e/attachments.spec.ts`:
    - save to a file
    - add and undo; remove and undo
    - open a text file after confirming (a temporary copy, through a stubbed `shell.openPath`)
    - a program refused
    - a PDF opened as a tab
- **"Layers: list and toggle visibility for view and print":**
  - **Engine:** `tests/engine/layers.test.ts`: order, states, locks and print defaults; a toggle is a new version but not an undo step, unsaved or saved; print states rendered with `"Print"` usage and the view restored.
  - **App:** `tests/e2e/layers.spec.ts`: the page's pixels change with Show, Print leaves them, nothing becomes unsaved, and locked and usage-controlled layers are disabled.
- **"Page labels shown in navigation and the page number input":**
  - From M5: `tests/e2e/labels.spec.ts` › "the page box shows labels and goes to a page by label or number" (the box and thumbnails).
  - New: "labels in the page box's tooltip and in each bookmark's page".
- **Outside PaperTidy:** pypdf 6.13.1 reads all three outputs.
  - `m16-bookmarks.pdf`: the edited tree, with the moved bookmark's `/C` and `/F`, and each bookmark's target page.
  - `m16-headings.pdf`: the nested headings.
  - `m16-attachments.pdf`: both attachments with their sizes.
- **Totals:**
  - **Unit and engine:** 113 files, 766 tests, all passing (`pnpm check`).
  - **E2E** (`PAPERTIDY_E2E_FAKE_CLIPBOARD=1`, since this machine's clipboard is unavailable to Electron): 290 of 290, built and packaged (`build:win`).

**Found along the way** (D-003):
- `get()` on a PDF null object throws.
- `addEmbeddedFile` leaves a journal operation open.
- `getFilespecParams().size` is a pointer.
- Layers are numbered in reverse `/OCGs` order, and `setLayerVisible` isn't journalled or saved.
- The outline iterator drops styling.
- `pnpm check` doesn't run Prettier, so the M15 and M16 files went in unformatted; they were formatted in `6ab45f3`.

**Known gaps:**
- **Layers:** a document reloaded after a destructive step (OCR, Optimize, flatten…) shows its default layer visibility again. Layers whose screen visibility the document's usage settings decide can't be shown on screen. Only the default layer configuration is used.
- **Bookmarks:** colour and style can't be edited (not on the roadmap). Expand and collapse state isn't saved into the file, except that a parent you drop into opens.
- **Headings:** found by size only, so a document in one font size gets none, and the dialog says so.
- **Attachments:** their descriptions can't be edited. Associated files (PDF 2.0 `/AF`) aren't listed. An opened attachment's temporary copy stays until PaperTidy quits.
- **Untested platforms:** macOS and Linux.

**Manual QA checklist (owner):**
1. **Bookmarks:** in a real manual or report:
   - select a heading's text and press Ctrl+B; scroll somewhere and press Ctrl+B, then type a name
   - drag bookmarks to reorder and nest them; try Alt+Shift+arrows; delete one; undo
   - save, reopen, and check the tree
2. **Bookmarks from Headings…:** on a document without bookmarks, then again with Add after and Levels 1.
3. **Attachments:**
   - add a few files (also by dropping them on the panel), save one back out, remove one, undo
   - open a .txt and a .docx (PaperTidy asks first); open an attached PDF (a new tab)
   - check that an .exe attachment won't open
4. **Layers:** a map or CAD export with layers. Toggle Show and watch the page; Print checkboxes stay as set; the document doesn't become unsaved.
5. **Page labels:** a document with roman-numbered front matter. Hover the page box and the bookmarks.
6. **Interop check:**
   - save a document with edited bookmarks and attachments, and open it with `m16-*.pdf`
   - the bookmark tree and order, and the attachments in Acrobat's attachments pane
   - layers of your test file in Acrobat's layers pane, unchanged by PaperTidy
   - Acrobat ☐ Preview ☐ Chrome ☐

### M15: Compare (done on Windows, 2026-10-29)

**Built:**
- **Spike S70** (`tests/spikes/compare-m15.spike.test.ts`): rendering is deterministic (the same page from two openings matches pixel for pixel); the fixture's figure pages differ only in the figure; 100 pages cost about 0.2 s of text and 0.6 s of renders plus the cell diff.
- **Fixtures** (version 19): `compare-old.pdf` and `compare-new.pdf`, with:
  - a replaced, an inserted and a deleted word
  - a line inserted at the top of a page, pushing its last line onto the next page
  - a deleted, an inserted and a moved page
  - a recoloured figure, plus a faint grey patch
  - an unchanged scan
  - a page that changes from Letter to A4
- **Engine** (`src/engine/compare/`):
  - **Page alignment:** MinHash of 3-word runs, or a grey thumbnail for pages without text; in order; moved pages found among the leftovers.
  - **Word diff:** across the whole document (patience anchors plus Myers, capped).
  - **Visual diff:** 96 dpi renders in 4 px cells.
  - One job with progress and Cancel.
- **Document > Compare Documents…:** old and new versions, each an open tab or a file (password prompt for locked files), Swap.
- **Document > Compare with Saved Version:** the file as last saved against the document now.
- **The Compare view** (full window, Esc to leave):
  - **Rows:** one scroller of old | new page rows, with a placeholder opposite deleted and inserted pages, and labels on moved pages.
  - **Text view:** red, green and amber word highlights, and carets where a change has no words on one side.
  - **Visual view:** changed areas tinted and boxed, with a sensitivity slider.
  - **Summary and change list**, with previous and next (n / p / F8) and zoom 50–400 %.
- **Export Annotated PDF:** summary pages, then the new version with Highlight, Caret, Square, FreeText and note annotations by "PaperTidy Compare". It opens as a new unsaved tab.
- **Interop output** (`tests/fixtures/generated/spikes/`): `m15-comparison.pdf`.

**Evidence:**
- **"Fixtures with known edits produce exactly those differences":** `tests/engine/compare.test.ts` › "the comparison fixtures (M15 acceptance)".
  - **Pages:** exactly the known pairs, the deleted, inserted and moved pages, in display order.
  - **Text:** exactly four changes ("seven" → "eight", "very" inserted, "really" deleted, the inserted line), each on the right page. The line that flowed onto the next page isn't reported.
  - **Visual:** the figure differs in one region around the block. The scan and the moved page are identical, and the size change is flagged once. The faint patch appears only at high sensitivity.
  - **Controls:** a document against itself gives no changes. A 500-page document with one changed line gives exactly that change, on that page.
- **Compare two PDFs, or with the saved version:** `tests/e2e/compare.spec.ts` (five tests: two files, with the saved version, the visual view and slider, export, a locked file).
- **Text diff, side by side with one scroll and highlights:** `compare.spec.ts` › "compare a file with the open document…". It checks highlights and carets on both sides, that the old and new pages of a row sit level after scrolling, the change list, previous and next, and Esc.
- **Visual diff and sensitivity slider:** `compare.spec.ts` › "visual view…", and `compare.test.ts` (cells, regions, threshold).
- **Change summary and annotated PDF:**
  - The summary counts in the view: `compare.spec.ts`.
  - **Export:** `compare.test.ts` › "Export Annotated PDF" (summary text; every annotation's type, note and author; the highlight covers its word; a password-protected new version is written without its password), and `compare.spec.ts` › "Export Annotated PDF…".
  - **Outside PaperTidy:** pypdf 6.13.1 reads `m15-comparison.pdf`: 9 pages, not encrypted, the summary’s text, and each "PaperTidy Compare" annotation with its appearance stream (the notes’ pop-ups need none).
- **Change list:** `tests/unit/shared/compare-change-list.test.ts`.
- **Totals:**
  - **Unit and engine:** 109 files, 748 tests, all passing (`pnpm check`).
  - **E2E** (`PAPERTIDY_E2E_FAKE_CLIPBOARD=1`, since this machine's clipboard is unavailable to Electron):
    - **Built:** 281 of 282 passed; the failure was `ink.spec.ts` › "the pen draws smoothed ink…".
    - **Packaged** (`build:win`): 281 of 282 passed; the failure was `shapes.spec.ts` › "drawing on a /Rotate 90 page…".
    - Both are mouse-drawing tests M15 doesn't touch, and both files then passed 18 of 18 on the packaged app (`--repeat-each=3`): transient.

**Found along the way:**
- **MuPDF** (D-003):
  - A pixmap's pixel view can be detached by a later render (WASM memory growth).
  - Copying every render made garbage collection the slowest part of a comparison, so the cell diff reads MuPDF's buffers directly: 500 pages went from about 20 s to 7 s.
  - Embedded fonts' ToUnicode maps write non-BMP targets as 5 hex digits. pypdf warns; the problem predates M15 (M8's output has it too).
- **Fixed after M14:** arrow-key nudges were lost while a page's annotations reloaded (`e8f6120`, see M14).

**Known gaps:**
- **Reading order:** MuPDF's reading order decides the text diff, so layouts that look the same but read differently (columns, floating boxes) show text changes.
- **Rewritten pages:** a page rewritten below 30 % similarity shows as deleted plus inserted, not as a changed page.
- **Visual diff is exact by design:** content shifted by an edit higher up lights up the rest of the page. The export leaves boxes over text to the highlights.
- **Not compared:** annotation contents, form values and metadata.
- **Summary page fonts:** characters Noto Sans lacks (CJK, for example) show as "?".
- **Memory:** a comparison keeps both versions open twice while it runs (the job, and the hidden documents for the view).
- **Untested platforms:** macOS and Linux.

**Manual QA checklist (owner):**
1. **Document > Compare Documents…:**
   - two drafts of a real report or contract (old from a file, new from an open tab)
   - check the summary, then step through the changes with n/p; old and new stay level as you scroll
2. **Visual:** a pair of scans, or a document whose figure changed. Move the slider and watch faint changes come and go.
3. **Compare with Saved Version:** edit a document (add text or a stamp), compare, and press Esc. The document is still open and unsaved.
4. **A password-protected file:** the dialog asks for its password, and a wrong password says so.
5. **Export Annotated PDF:** a new tab named "…-comparison.pdf". Read the summary page, and hover the highlights and the caret for their notes. Save it.
6. **Interop check:** open the saved comparison and `tests/fixtures/generated/spikes/m15-comparison.pdf`:
   - the summary page is readable
   - highlights, the caret, the box, the labels and the notes show, and their pop-ups hold the text
   - Acrobat ☐ Preview ☐ Chrome ☐

### M14: Convert, export and create (done on Windows, 2026-10-29)

**Built:**
- **Spikes:**
  - S65: image intake, in `tests/engine/create.test.ts`.
  - S66: `printToPDF` from a locked-down window.
  - S67: WebP decoded and encoded by Chromium.
  - S68: a Word package that python-docx reads.
  - S69: the export model's headings and lists.
  - Files: `tests/spikes/convert-m14.spike.test.ts`, `tests/e2e/convert-spike.spec.ts`.
- **Fixtures** (version 18):
  - sample images: PNG, JPEG, BMP, and JPEG with each EXIF orientation 1–8
  - `export-structure.pdf`
  - committed TIFF, GIF, JPEG 2000 and WebP samples (`tests/fixtures/images/`)
- **File > New Document… (Ctrl+N):** blank pages, A4/Letter/Legal, portrait or landscape.
- **File > Create PDF:**
  - **From Images…:** thumbnails, reorder, remove, add or drop; each image's own size, or A4/Letter/Legal with margins and landscape pages for landscape images. Phone photos come out upright (EXIF), and JPEGs aren't re-encoded.
  - **From HTML File…:** laid out offline, without the file's scripts.
  - **From Web Page…:** an address you type; the page loads in a separate, isolated window that's discarded afterwards.
  - **From Office File (LibreOffice)…:** when LibreOffice is installed; otherwise a note on what to install.
- **Edit > Paste Image as New Page (Ctrl+Alt+V):** after the current page, fitted to it (undoable), or a new document.
- **File > Export:**
  - Plain text (unchanged).
  - **Markdown:** now with headings, bold and italic, and lists.
  - **HTML:** one file with images.
  - **Word (.docx), experimental.**
  - **Pages as Images…:** PNG, JPEG or WebP; resolution; quality; ranges.
  - **Embedded Images…:** original format where possible.
- **Interop outputs** (`tests/fixtures/generated/spikes/`): `m14-images.pdf`, `m14-html.pdf`, `m14-structure.docx`, `m14-structure.html`, `m14-structure.md`.

**Evidence:**
- **"Each conversion produces the expected output on fixtures":**
  - **Images → PDF:** `create.test.ts` checks every format, all eight EXIF orientations upright, JPEG and JPEG 2000 byte for byte, sizes, margins and auto-orientation, and transparency. `tests/e2e/create.spec.ts` › "Create PDF from Images…" does it with five formats, including WebP.
  - **Paste and New Document:** `create.spec.ts`.
  - **HTML / web page / Office → PDF:** `tests/e2e/html-office.spec.ts`. The local file's script doesn't run; a page served by the test runs its script and can't reach a local file; Office goes through the stand-in. Plus `tests/unit/main/office.test.ts`.
  - **PDF → images:** `tests/engine/export.test.ts` (resolutions; JPEG and JPEG 2000 extracted byte for byte; every image kind in `bloated.pdf`), and `tests/e2e/export-images.spec.ts` (WebP, PNG, the replace prompt, embedded images).
  - **PDF → Markdown / HTML / Word:** `export.test.ts` › "Markdown, HTML and Word", and `tests/e2e/export-document.spec.ts`.
  - **Outside PaperTidy:** python-docx reads `m14-structure.docx` (Title and Heading styles, bold and italic, the image at its size, the title). pypdf reads `m14-images.pdf` (five pages, the photo's JPEG as stored) and `m14-html.pdf` (text and the local image).
- **"Features that need a missing external tool are hidden or explain what to install":** `html-office.spec.ts` › "…without it, PaperTidy says what to install". Detection is in `office.test.ts`.
- **Totals:**
  - **Unit and engine:** 106 files, 730 tests, all passing (`pnpm check`).
  - **Built E2E:** 274 of 277 passed. Two of the failures were the find and OCR copy tests (this machine's clipboard); they pass with `PAPERTIDY_E2E_FAKE_CLIPBOARD=1`. The third was `move-resize.spec.ts` › "a line end is dragged by its handle; arrow keys nudge the selection", which is flaky at the M13 commit too (2 of 4 runs failed there).
  - **Packaged E2E** (`build:win`, fake clipboard): 274 of 277 passed. The three failures were hover tests in `annotations.spec.ts`; that file then passed 8 of 8 (`--repeat-each=2`), so the failures were transient.

**Found along the way:**
- **MuPDF** (D-003): reads no WebP, ignores EXIF orientation, reports 96 dpi for images without a resolution, and `asHTML` is positioned.
- **Electron 44** (D-003): the clipboard API is async (`read()` with `ClipboardItem`, no `readImage`), and `printToPDF` margins are in inches.
- **The test machine's clipboard** was unavailable to Electron again (as in M12). The paste test stubs the main-process clipboard; the existing opt-in `PAPERTIDY_E2E_FAKE_CLIPBOARD=1` covers the copy tests on such machines.

**Known gaps:**
- **Office → PDF was tested with a stand-in only:** LibreOffice isn't installed on the build machine.
- **Word export is low fidelity** (experimental): no tables, columns, exact layout, fonts or numbering definitions (lists are indented paragraphs). X2 is about fidelity.
- **Headings are guessed from font size;** a document in one size gets paragraphs only.
- **Markdown carries no images** (marks show where they were).
- **Not supported:** HEIC images (neither MuPDF nor Chromium decodes them), and extracting inline images (they're counted).
- **Web pages that depend on logins or cookies** come out as a visitor sees them (the session is new each time).
- **Untested platforms:** macOS and Linux.
- **Fixed after M14: arrow-key nudges were lost.** The flaky `move-resize.spec.ts` › "a line end is dragged by its handle; arrow keys nudge the selection" (flaky at M13 too) was a real bug from M4. After each edit, the page's annotation list reloads. A press during that gap found nothing selected and went to the viewer, which scrolled instead (only 1–19 of 20 quick presses landed). Nudges now queue and are clamped against the positions the previous one left. Delete falls back to the newest known list the same way. The test now presses in bursts, including one into the page edge; it failed 4 of 4 runs before the fix and passed 20 of 20 after.

**Manual QA checklist (owner):**
1. **Ctrl+N:** a 3-page A4 landscape document; add text or a stamp; save it.
2. **File > Create PDF > From Images…:**
   - pick a few phone photos (portrait and landscape) and a screenshot; reorder; A4 with Normal margins
   - photos come out upright and landscape pages hold landscape photos
3. **Copy a screenshot,** open a PDF, and **Edit > Paste Image as New Page:** it lands after the current page; undo works.
4. **From HTML File…:** a saved web page (.html with its _files folder) comes out laid out and readable.
5. **From Web Page…:** an article address; the PDF matches the page reasonably.
6. **File > Export:**
   - Pages as Images… (WebP, 150 dpi) and Embedded Images…: look at the folders
   - export the same again: PaperTidy asks before replacing
7. **Export as Word** of a report-like PDF, and open it in Word: headings show in the navigation pane, bold and italic are kept, images are in place. Then Markdown and HTML.
8. **From Office File…:**
   - without LibreOffice: the note appears
   - with LibreOffice installed: convert a .docx and an .xlsx
9. **Interop check:**
   - **`m14-images.pdf` and `m14-html.pdf`:** they look right in Acrobat, Preview and Chrome.
   - **`m14-structure.docx`:** opens in Word.
   - Acrobat ☐ Preview ☐ Chrome ☐ Word ☐

### M13: Security and properties (done on Windows, 2026-10-28)

**Built:**
- **Spike S63** (`tests/spikes/security-m13.spike.test.ts`): AES-256 and AES-128 with an open password, a permissions password or both; every permission bit written and read back; Unicode passwords; removing encryption; re-saving keeps it.
- **Fixtures** (version 17): `properties.pdf` (full Info and XMP, tagged, embedded/subset/not embedded fonts, a form, Letter/A4/A4 landscape) and `linearized-flag.pdf`.
- **File > Document Properties… (Ctrl+D):**
  - **Description:** title, author, subject and keywords (editable); created and modified dates; application and producer.
  - **Document:** PDF version, file size, pages and page sizes by name, tagged, fast web view, XMP.
  - **Fonts:** type, embedded or subset, and pages, read in chunks.
  - **Security:** method, open password, the permissions, how it was opened, and Change Security….
- **Editing metadata:** one undo step. Info and XMP change together; XMP is created when missing, and its other properties are kept. A restricted document's fields are read-only.
- **Document > Security…:**
  - **Choices:** no security; or an open password and/or a permissions password with what readers may do (printing high/low/none, copying, changing, comments, forms, page assembly, accessibility); AES-256 or AES-128.
  - **Checked before Apply:** confirmations, different passwords, no commas, Latin-1 only for AES-128.
  - **Runs as** an undoable step that rewrites the file; Save keeps it.
  - **Restricted documents** ask for the permissions password first (Unlock), which also lifts their restrictions for the session.
- **Interop outputs** (`tests/fixtures/generated/spikes/`):
  - `m13-open-password.pdf` (open password `papertidy-open`)
  - `m13-restricted.pdf` (no open password; permissions password `folio-owner`; low-resolution printing only, no copying, no changes, no comments)
  - `m13-metadata.pdf` (edited title, author, keywords)
  - the spike's `m13-spike-*.pdf`

**Evidence:**
- **"Encrypted output asks for the password in Acrobat, Preview and Chrome":**
  - **PaperTidy:** `tests/engine/security.test.ts` › "acceptance files…" checks that `m13-open-password.pdf` needs its password and that the empty password opens nothing. `tests/e2e/security-dialog.spec.ts` › "acceptance…" encrypts, saves, and reopening asks for the password.
  - **Outside MuPDF:** pypdf 6.13.1 (with cryptography) refuses no password and a wrong one, and opens with `papertidy-open`.
  - **Acrobat, Preview and Chrome themselves:** your interop check below.
- **"Permissions are reported correctly":**
  - **Spike S63:** every permission bit read back by MuPDF and as /P.
  - **Properties:** `properties.test.ts` › "reports security…" agrees with what opening reports. `tests/e2e/properties.spec.ts` › "a restricted file reports its permissions…".
  - **The dialog's output:** `security-dialog.spec.ts` (copying refused, printing low).
  - **Outside MuPDF:** pypdf reads /P -2364 for `m13-restricted.pdf`: printing, accessibility and assembly only.
- **Roadmap items:**
  - Encrypt (AES-256 default) with open and/or permissions passwords and flags: S63 and `security-dialog.spec.ts`.
  - Change or remove with the current password: `security.test.ts` › "changing a restricted document needs its permissions password", and `security-dialog.spec.ts` › "a restricted document: unlock…, then remove security".
  - Properties dialog: `properties.test.ts` and `properties.spec.ts`.
  - Metadata edit with Info and XMP in sync: `properties.test.ts` › "editing metadata", `properties.spec.ts` › "edit the title…". pypdf reads the same title, author and keywords from Info and XMP of `m13-metadata.pdf`.
- **Totals:** 701 unit and engine tests (101 files); 265 E2E tests, all passing on the built app and on the packaged `release\0.0.1\win-unpacked\PaperTidy.exe`.

**Fixed along the way:**
- **An open password alone left the owner password empty** (MuPDF), and pypdf opened such a file with the empty password. The open password now stands in for it; tests check the empty password opens nothing (D-003, D-036).
- **The Properties form could keep stale values** after Apply (a re-key before the new values loaded); it now restarts from each completed load.

**Known gaps:**
- **PaperTidy enforces only change restrictions** in its own UI (edits are refused without the permissions password). It shows, but doesn't enforce, copy and print restrictions; the ROADMAP asks only to report them.
- **No certificate (public-key) encryption, and no RC4.**
- **XMP is edited as text:** PaperTidy's properties are found by their usual prefixes (`dc:`, `pdf:`, `xmp:`). A packet that binds those namespaces to other prefixes keeps its old values beside the new ones.
- **Linearized status** is read from the file on disk; PaperTidy never writes linearized files (D-006).
- **Untested platforms:** macOS and Linux.

**Manual QA checklist (owner):**
1. Open a PDF of yours and press **Ctrl+D**.
   - Check each tab: page sizes, fonts (embedded or not), Security.
   - Change the title and keywords, Apply, Edit > Undo, Edit > Redo; save.
2. **Document > Security…** on a copy:
   - Require an open password, and restrict with a different permissions password: no copying, low-resolution printing. Apply, then Save.
   - Close and reopen: PaperTidy asks for the password; Properties > Security shows copying refused.
3. **Remove the security again:** Security… (it asks for the permissions password), choose No security, Apply, Save.
4. Open `tests/fixtures/generated/owner-restricted.pdf`: editing is refused. Security… > Unlock with `folio-owner`, and editing works.
5. **Interop check:**
   - **`m13-open-password.pdf`** (password `papertidy-open`): Acrobat, Preview and Chrome must ask for the password, and refuse a wrong one.
   - **`m13-restricted.pdf`:** it opens without a password. Acrobat's File > Properties > Security shows printing at low resolution, no content copying, no changes and no commenting. Preview refuses copying. Chrome prints at low quality, or not at all.
   - **`m13-metadata.pdf`:** Acrobat's File > Properties shows title "Annual Report 2026", author "Ana PaperTidy" and keywords "annual; finance", and Additional Metadata shows the same.
   - Acrobat ☐ Preview ☐ Chrome ☐

### M12: Optimize and compress (done on Windows, 2026-10-28)

**Built:**
- **Spikes S59, S60, S62** (`tests/spikes/optimize-m12.spike.test.ts`):
  - S59: write options across the corpus; renders stay pixel-identical, encryption is kept, and only `garbage=4` merges identical streams.
  - S60: an image replaced by a downsampled JPEG (RGB, soft mask, Decode). CMYK stays CMYK, because MuPDF's JPEG encoder writes RGB.
  - S62: Balanced on a realistic scan, and OCR still reads it.
  - S61 (pruning) became the corpus-wide lossless acceptance test in `tests/engine/optimize.test.ts`.
- **Fixtures** (version 16):
  - `scan-photo.pdf`: three 300 dpi colour scans saved losslessly (paper texture, noise, a photo), 9.2 MB.
  - `bloated.pdf`: duplicates, CMYK, Indexed, soft mask, Decode, 1-bit, a stencil, unused font, image and graphics state, a form image, a stamp image, XMP; 5.6 MB.
- **Document > Optimize File Size…:**
  - **Breakdown:** what the file is made of (images, fonts, page content, metadata, other).
  - **Quality:** Lossless, High quality, Balanced or Smallest, or custom resolution and JPEG quality; plus Convert to grayscale. The last choice is remembered.
  - **Running:** per-image progress, Cancel, one undo step.
  - **Never larger:** if the result isn't smaller, nothing changes and the report says so.
  - **Report:** before and after per category; images brought down, compressed or greyed; unused resources removed; what was left alone and why; Save As…
- **Lossless:** unused resources removed, identical objects and images merged, streams and fonts compressed, object streams.
- **Lossy:**
  - **Downsampling:** to the preset's resolution, measured against the largest size each image is drawn at.
  - **JPEG** only when it's smaller.
  - **Soft masks** are scaled along.
  - **Not JPEG'd:** 1-bit, stencil, colour-key, Indexed, spot-colour and CMYK images.
- **Grayscale:** images, plus the text and shape colours in pages and their forms. Shadings, patterns, spot colours and comments keep their colour; the report counts them.
- **Saving:** an optimized document saves as `name_optimized.pdf` by default, through the lossless rewrite, so the file keeps its size. Choosing the original's name overwrites it, with a `.bak`.
- **Interop outputs** (`tests/fixtures/generated/spikes/`):
  - `m12-balanced.pdf` (the acceptance run)
  - `m12-lossless.pdf`, `m12-bloated-balanced.pdf`, `m12-smallest-gray.pdf`
  - the spikes' `m12-spike-images.pdf` and `m12-spike-balanced.pdf`

**Evidence:**
- **"The scanned fixture shrinks substantially on Balanced and stays readable":**
  - **Engine:** `tests/engine/optimize.test.ts` › "acceptance: the realistic scan shrinks by at least 70 % on Balanced and OCR still reads every page". `scan-photo.pdf` goes from 9.2 MB to 231 KB (2.5 %). Tesseract reads each page's first line, above 85 % confidence.
  - **In the app:** `tests/e2e/optimize.spec.ts` › "acceptance in the app…" saves `scan-photo_optimized.pdf` at under 30 % of the original, with the original untouched and no `.bak`.
  - **The older `scanned` fixture:** it's synthetic and already small (JPEG would grow it), so its images are kept and only the lossless rewrite applies ("never larger…" engine and E2E tests). This was agreed in the plan (answer 4).
- **"Lossless mode passes a pixel-diff test against the original renders":** `optimize.test.ts` › "acceptance: unused resources removed and a lossless rewrite render every page of the corpus pixel for pixel". All 25 corpus files render identically after the lossless pass.
- **Checked outside MuPDF:** pypdf 6.13.1 with Pillow 12.2.0 parses all four interop outputs strictly, extracts their text, and decodes every image (JPEG, Flate, CMYK, soft-masked, 1-bit).
- **Roadmap items:**
  - Breakdown: `optimize.test.ts` › "size breakdown" (adds up to the file size, object streams included).
  - Lossless: `optimize.test.ts` › "lossless".
  - Downsample, JPEG, grayscale, presets: `optimize.test.ts` › "lossy images" and "grayscale colours", plus `tests/unit/shared/optimize.test.ts`.
  - Report, never larger, never overwrite: `optimize.spec.ts`.
- **Totals:**
  - **Unit and engine:** 677 tests (97 files), all passing.
  - **E2E:** 260 tests. 252 pass on the built app and on the packaged `release\0.0.1\win-unpacked\PaperTidy.exe`.
  - **The 8 that fail** are copy tests (find, selection, OCR copy) whose clipboard read comes back empty. On this machine, Electron itself can't write and then read the system clipboard right now (a direct probe, with no PaperTidy code involved, returned empty), so the clipboard is probably held by something else. The same tests passed in M11's run. They all passed again in M13's full run the same day, once the clipboard worked.

**Fixed along the way (in shipped M10 and M11 code):**
- **Sanitize Document and OCR Force redo were emptying page images.** MuPDF loses a stream's data when a stream that was `resolve()`d is saved with renumbering (D-003). Sanitize resolves every object; Force redo resolves each image a page draws. Sanitize turned `scan-photo.pdf` from 9.2 MB into 4 KB of empty pages.
- **The fix:** every job now saves through `saveOutput` (written once without renumbering, then a fresh copy garbage-collected). Regression tests: `tests/engine/output.test.ts`; `redact.test.ts` › "sanitize leaves the pages of an image document exactly as they were"; `ocr.test.ts` › "force…" now checks the scan image pixel for pixel.
- **Your files:** originals were never touched. A sanitized document always saved as a new `_redacted` file. A Force redo saved over the original kept a `.bak`. If you sanitized or force-redid a scanned file before today, check that its pages still show their images.

**Found along the way (D-003):**
- `garbage=deduplicate` doesn't merge streams; only `garbage=4` does.
- `isStream()` works only on the indirect reference.
- `resolve()` on a null object throws.
- `asJPEG` writes RGB from CMYK.
- `addImage` reuses identical images.

**Known gaps:**
- **CMYK images aren't JPEG-compressed** (MuPDF can't write CMYK JPEG). They are downsampled and Flate-compressed, or kept when they are JPEG already.
- **1-bit scans aren't re-encoded** (no JBIG2 or CCITT encoder in MuPDF); they are only Flate-compressed better.
- **Not optimized:**
  - Images inside page content (inline) and images only in comments, patterns or Type 3 text.
  - Font subsetting (not in the ROADMAP; it would break later typing in forms).
  - Page thumbnails (not removed).
- **Grayscale leaves colour** in shadings, patterns, spot colours, comments and form field appearances (counted in the report).
- **Linearize ("fast web view") is cut** (D-006).
- **Memory:** a very large image is decoded whole (an 8000 × 8000 RGB image is about 190 MB); `huge-images.pdf` works (82 MB to 0.4 MB in about 2 s).
- **Untested platforms:** macOS and Linux.

**Manual QA checklist (owner):**
1. Open a scanned PDF of yours (ideally a big one) and choose **Document > Optimize File Size…**. The breakdown shows mostly images.
2. Keep **Balanced**, Optimize.
   - Progress shows image by image; the report shows before and after.
   - Zoom to 200 %: text is still easy to read.
3. **Save As…** suggests `name_optimized.pdf`. Save, and check its size in Explorer; the original is unchanged.
4. **Edit > Undo** after Optimize brings the original back; Redo re-applies it.
5. Optimize again right away: it says "Already as small as PaperTidy can make it" and nothing changes.
6. On a document with colour photos:
   - **Smallest** with **Convert to grayscale**: photos and text turn grey, comments keep their colour.
   - **Lossless**: pages look exactly the same.
7. **Custom:** try 20 dpi (refused), then 120 dpi and quality 60.
8. **Cancel** during a long run (`tests/fixtures/generated/huge-images.pdf`): nothing changes.
9. **A signed PDF** asks first.
10. **The M10/M11 fix:** on a scanned PDF, run Document > Sanitize Document… and save. Then Recognize Text with Force redo and save. The page images are still there.
11. **Interop check:** open `tests/fixtures/generated/spikes/m12-balanced.pdf`, `m12-lossless.pdf`, `m12-bloated-balanced.pdf` and `m12-smallest-gray.pdf`. Look closely at the CMYK gradient, the soft-edged circle and the small checkerboard.
    - **Acrobat, Preview and Chrome:** every image shows, the circle has a soft edge, and the gray file is grey.
    - **Acrobat:** File > Properties shows the smaller sizes.
    - Acrobat ☐ Preview ☐ Chrome ☐

### M11: OCR (done on Windows, 2026-10-26)

**Built:**
- **Spikes S53–S58** (`tests/spikes/ocr-m11.spike.test.ts`, `tests/e2e/ocr-spike.spec.ts`):
  - S53: Tesseract in the renderer under the strict CSP, from PaperTidy's own files, two workers
  - S54: the text layer from word boxes (on the words, copyable, page unchanged, `/Rotate 90`)
  - S55: deskew
  - S56: upside-down and sideways pages
  - S57: force redo over another program's layer and PaperTidy's own
  - S58: speed (8 pages: 1.6 s with one worker, 0.5 s with four)
- **Fixtures** (version 15): `scan-300.pdf`, `scan-skewed.pdf` (3°), `scan-upside-down.pdf`, `scan-rotate-90.pdf` (stored sideways, `/Rotate 90`), `scan-faint.pdf`, `scan-with-layer.pdf` (another program's invisible text with wrong words).
- **Document > Recognize Text (OCR)…**, and a Recognize Text… button on the "No text on this page" hint:
  - **Pages:** without text, all, or ranges such as "1-3, 5".
  - **Languages:** English, German, French, Spanish, Italian, Portuguese and Dutch bundled; others added in Preferences.
  - **Options:** straighten tilted pages, detect sideways and upside-down pages, boost contrast, force redo.
- **Running:**
  - A Tesseract pool of cores − 1 workers (at most 6) reads the pages while the job worker renders them at 300 DPI.
  - Per-page progress, and Cancel stops everything with nothing changed.
  - One undo step.
- **The text layer:** invisible words placed on the scan's words, at their tilt, each scaled to its box, in one marked `/FolioOCR` layer per page. The scan itself is untouched. Force redo replaces invisible text from PaperTidy or other programs and keeps visible text.
- **Confidence report:**
  - the average confidence per page
  - pages under 70 % or with no words flagged, with Go to page
  - opens by itself when a page is flagged, otherwise from the notice
- **Preferences > Text recognition:**
  - the languages Recognize Text starts with
  - Add Language… for a Tesseract `.traineddata` file (plain or `.gz`), Remove
- **Interop outputs** (`tests/fixtures/generated/spikes/`): `m11-ocr.pdf` (the `scanned` acceptance run) and `m11-spike-ocr.pdf`.

**Evidence:**
- **"The scanned fixture becomes searchable":**
  - `tests/engine/ocr.test.ts` › "acceptance: …" finds each page's words on that page.
  - In the app: `tests/e2e/ocr.spec.ts` › "acceptance: a scanned document becomes searchable from the no-text hint…" runs it from the hint and searches.
- **"Selecting OCR'd text highlights the right words":** `ocr.test.ts` (acceptance) checks that each hit's box has the word's ink under it ("Scanned", "pixels", "quartz"). S54 does the same on `scan-300.pdf`, S55 on the tilted scan, and S56 on the upside-down one.
- **"Copy returns the recognized text":**
  - `ocr.test.ts`: each page's text equals Tesseract's words, in order.
  - E2E: Find selects "Scanned page one" and Ctrl+C puts exactly that on the clipboard.
- **Checked outside MuPDF:** pypdf 6.13.1 and Xpdf's `pdftotext` 4.00 extract the recognized lines from `m11-ocr.pdf`.
- **The original image is left untouched:** `ocr.test.ts` and S54 render each page before and after; they are identical pixel for pixel.
- **Roadmap items:**
  - Detection: `ocr.test.ts` › "finds the pages with no text".
  - Pool and languages: S53, `ocr.spec.ts` › "Preferences: add a language…", `tests/unit/main/ocr-models.test.ts`.
  - Page options and force redo: `ocr.spec.ts` › "pages that have text are left alone unless Force redo…", `ocr.test.ts` › "force…".
  - Progress and Cancel: `ocr.spec.ts` › "Cancel stops recognition and changes nothing".
  - Deskew, auto-rotate, contrast: S55, S56, `ocr.spec.ts` › "an upside-down scan…", `ocr.test.ts` › "contrast boost…".
  - Confidence report: `ocr.spec.ts` › "the confidence report…".
- **Totals:** 644 unit and engine tests (93 files); 255 E2E tests, all passing on the packaged `release\0.0.1\win-unpacked\PaperTidy.exe`. On the built app 254 passed; the Cancel test lost a race (the 2-page run finished before the click), so it now pauses each page through a test-only hook and passes.

**Dependencies:** tesseract.js 7.0.0 (Apache-2.0) and `@tesseract.js-data` eng, deu, fra, spa, ita, por and nld 1.0.0 (MIT packaging, Apache-2.0 models), added in slice 1. The renderer ships about 24 MB of Tesseract files.

**Found along the way:**
- **tesseract.js 7.0.0:**
  - A language given as `{code, data}` is named by its data in `initialize`, so in-memory models don't work. Added languages are served by PaperTidy's protocol instead (D-034).
  - The `rotateAuto` deskew turn comes back as `rotateRadians`.
- **MuPDF (D-003):** `Matrix.rotate` in a render matrix turns clockwise on screen, so a page lying top-left is upright after 90°.
- **Contrast:** a 1st–99th percentile stretch ruined faint scans whose text covers under 1 % of the page (confidence fell from 95 to 10). The boost now anchors on the paper.

**Known gaps:**
- **Recognition quality is Tesseract's:** handwriting, very small text, tables and pictures with text are read poorly. The report flags such pages.
- **Only text** is recognized: no layout, tables or reading order beyond Tesseract's lines.
- **Added languages in `pnpm dev`:** the dev server serves the bundled languages only; added ones work in the built and packaged app.
- **One OCR run at a time per document** (runs queue, like other destructive steps). Large documents hold the whole run's results in memory until it is written.
- **Right-to-left and vertical scripts** (Arabic, Hebrew, vertical CJK) may be recognized if their models are added, but their word order in copy isn't checked.
- **Untested platforms:** macOS and Linux.

**Manual QA checklist (owner):**
1. Open a scanned PDF of yours. The hint says "No text on this page"; click **Recognize Text…**.
   - Keep "Pages without text" and English; Recognize.
   - Progress shows page by page; the hint goes away.
2. **Ctrl+F** for a word you can see: it's found, and the highlight sits on the word. Select a line with the mouse: the highlight covers the words. Ctrl+C and paste into a text editor.
3. **Edit > Undo** removes the recognized text (the hint is back); **Edit > Redo** brings it back.
4. **Cancel:** start Recognize Text on all pages of a long scan and press Cancel; nothing changes.
5. **A tilted or upside-down scan** (or `tests/fixtures/generated/scan-skewed.pdf`, `scan-upside-down.pdf`): search highlights land on the words.
6. **Force redo** on `tests/fixtures/generated/scan-with-layer.pdf`, All pages:
   - without Force redo it says the page already has text
   - with it, "OLD LAYER" is no longer found, and "Quarterly report" is
7. **Confidence report:** run on a page with a photo or handwriting; the report flags it, and Go to page jumps there.
8. **Preferences > Text recognition:**
   - tick German as a default; the next Recognize Text starts with it
   - Add Language… with a `.traineddata` from tessdata_best (e.g. `chi_sim`), recognize a page in that language, then Remove it
9. **Save** and reopen: the text is still searchable; the pages look the same.
10. **Interop check:** open `tests/fixtures/generated/spikes/m11-ocr.pdf`.
    - **Acrobat, Preview and Chrome:** the pages look like the scan; search finds "Scanned page one"; selecting highlights the right words; copy gives the recognized text.
    - **Acrobat:** note what Scan & OCR > Recognize Text says about these pages (it should see that they have text).
    - Acrobat ☐ Preview ☐ Chrome ☐

### M10: Redaction and sanitize (done on Windows, 2026-10-26)

**Built:**
- **Spikes S47–S52** (`tests/spikes/redact-m10.spike.test.ts`, `tests/engine/patterns.test.ts`):
  - S47: apply with PaperTidy's own fill and label, and the annotations and fields under marks
  - S48: hidden text found by comparing renders
  - S49: hidden layers
  - S50: scripts, attachments and metadata
  - S51: verification
  - S52: search speed
- **Fixture** `sanitize.pdf` (version 14): every kind of hidden content, and visible content that must stay.
- **Marking** (View > Redact, or the toolbar button):
  - Mark text: select it.
  - Mark area: drag a box.
  - Mark pages…: the current page or ranges.
  - Marks are standard Redact annotations: one undo step each, and saved unapplied they show as marks in other apps.
- **Search & Redact** (the Redact panel beside the pages):
  - **Terms:** one per line, with match case, whole words (any script) and regular expressions.
  - **Patterns:** emails, phone numbers (7–15 digits), web addresses, card numbers (Luhn-checked), dates, US SSN and UK NI numbers. You can edit them (add, change, remove, restore defaults); they're kept in the settings.
  - **Running:** in a job worker, so Cancel always works.
  - **Results:** each hit with its context and a checkbox; mark the ticked ones as one step.
- **Review:** every mark by page with the text under it; go to it, remove one or all (undoable). Fill colour and label; **Preview** shows the pages as they'll look.
- **Apply Redactions…** (panel and Document menu): removes the text, the covered part of pictures (or whole pictures), and shapes (covered, or touched), then the comments, links and form fields under marks (fields with their values). PaperTidy draws the fill and label itself. Optionally it sanitizes too.
- **Sanitize Document…** (Document menu), each part optional:
  - metadata (Info, XMP, object metadata, PieceInfo)
  - attachments
  - scripts and unsafe actions (links to pages and web addresses stay)
  - comments
  - hidden layers (marked content, forms, resources, the layers themselves)
  - hidden text: invisible, white on white, covered, or off the page. It's found by rendering each page with and without its text, and removed by text-only redaction.
- **Verification report:** what was removed, and a check of every marked text afterwards. It looks in page text (off-page too), comments and fields, properties, bookmarks, and the decompressed bytes (Latin-1 and UTF-16, plain and hex), and says where anything remains.
- **Saving:** a redacted or sanitized document saves as a new file (`name_redacted.pdf` suggested), always rewritten in full with garbage collection, never incremental, and with no `.bak`. After an undo it saves normally again.
- **Signed documents** ask first: redaction rewrites the file (M9).
- **Interop outputs** (`tests/fixtures/generated/spikes/`): `m10-redacted.pdf` (the `secrets` acceptance run), `m10-sanitized.pdf`, `m10-spike-apply.pdf` (red fill, "REDACTED" labels), `m10-spike-sanitized.pdf`.

**Evidence:**
- **"After apply + save, the secrets are absent from extracted text":** `tests/engine/redact.test.ts` › "acceptance: after apply + save, the secrets are gone from the text and from the decompressed bytes…". In the app: `tests/e2e/redact-apply.spec.ts` › "apply: the report verifies; Save suggests name_redacted.pdf…" checks the saved file's text.
- **"…and absent from the raw bytes of a decompressed save":** the same two tests check `saveToBuffer('decompress')` for every marked secret (text, white text, the note under a mark, metadata). Sanitize: `redact.test.ts` › "sanitize everything…" and `redact-apply.spec.ts` › "Sanitize Document…" check every hidden secret of `sanitize.pdf`.
- **Checked outside MuPDF:** pypdf 6.13.1 and Poppler's `pdftotext` find none of the secrets in `m10-redacted.pdf` and `m10-sanitized.pdf` (text, annotations, metadata, attachments), and both still find the visible text.
- **"Partially redacted images have their pixels removed":** `redact.test.ts` (acceptance): the image's marked half has no dark pixels left; its other half is unchanged pixel for pixel.
- **Roadmap items:**
  - Marking: `tests/e2e/redact-mark.spec.ts`.
  - Search & Redact and presets: `tests/unit/shared/redact-patterns.test.ts`, `tests/engine/patterns.test.ts`, `tests/e2e/search-redact.spec.ts`.
  - Review and preview: `redact-mark.spec.ts` › "review…", `redact.test.ts` › "the Redact panel's list".
  - Apply options, fill and label: S47, `redact-apply.spec.ts`.
  - Verification report: S51, `redact.test.ts`, `redact-apply.spec.ts`.
  - Sanitize parts: `redact.test.ts` › "each option alone removes only its part".
  - Saving: `redact-apply.spec.ts`, `tests/unit/main/save-paths.test.ts`.
- **Totals:** 626 unit and engine tests (90 files); 248 E2E tests on the built app and on the packaged `release\0.0.1\win-unpacked\PaperTidy.exe`.

**Dependencies:** none.

**Found along the way:**
- **MuPDF (D-003):**
  - `applyRedactions` removes links under a mark but keeps notes and form fields, field values included.
  - Text in a layer that is off is in the structured text but isn't touched by redaction.
  - Invisible (`3 Tr`) text reports black whatever its fill.
  - Off-page text needs the structured-text option `clip=no` (`mediabox-clip` is deprecated).
  - Exactly overlapping duplicate text is merged in structured text.
  - `new PDFDocument()` puts an `/Info` in the catalog.
  - `Page.search` needs its second argument.
- **Fixture bug found by looking at it:** text render mode (`3 Tr`) outlasts `ET`, so everything after the invisible line went invisible. Each line is now wrapped in `q … Q`.

**Known gaps:**
- **Shapes partly under a mark** are kept ("covered") or removed whole ("touched"): MuPDF doesn't clip them.
- **Glyph outlines of removed characters** can stay in embedded font subsets (the shapes, not the text). Acrobat behaves the same.
- **Not redacted by marks:** bookmark titles, page labels, tagged-structure alternate text and file names elsewhere in the document. The verification report finds marked text in bookmarks, properties and the file's data and says where.
- **Search & Redact matches within a line:** a phone number broken across two lines isn't found.
- **Hidden text under visible text stays** (removing it would take the visible text); it's usually a duplicate of what's shown.
- **Temporary copies:** the undo snapshot and any crash-recovery copy hold the unredacted document in PaperTidy's temp folders until the tab closes. They're deleted then; documented in D-033.
- **Undoing after saving:** if you undo an apply after saving, the next save is a normal one and writes the unredacted content back. That's what you asked for, but there's no warning.
- **Untested platforms:** macOS and Linux.

**Manual QA checklist (owner):**
1. **View > Redact** on a document of yours.
   - Select a sentence (Mark text), drag a box over a picture (Mark area), and Mark pages… "2".
   - Delete one mark with Delete; Ctrl+Z.
2. **Search & Redact:**
   - Tick Email addresses and Phone numbers, type a name, Find.
   - Untick one hit, Mark.
   - Edit… a pattern of your own (e.g. `INV-\d{5}`) and find with it.
3. **Review and Preview:** pick Black and type "REDACTED"; tick Preview; the pages look as they will.
4. **Apply Redactions…:**
   - Keep "Remove only the covered part"; Apply.
   - The report says everything checked is gone. Save as New File… suggests `name_redacted.pdf`.
   - No `.bak` appears; the original file is unchanged.
5. **In the saved file:**
   - Ctrl+F for a redacted word finds nothing.
   - Copy the text around a box: the redacted text isn't there.
   - The picture's covered part is gone; its other part shows.
6. **Undo after Apply** brings the marks back; Ctrl+S then saves normally.
7. **Document > Sanitize Document…** on `tests/fixtures/generated/sanitize.pdf` with every box ticked. Save, then reopen:
   - the visible text, the dark box's white text, the visible layer and the web link are still there
   - no attachment, no layers panel entry for the hidden layer, no document properties
8. **A scanned (OCR'd) PDF:** Sanitize with Hidden text removes its searchable text (the dialog warns).
9. **Interop check:** open `tests/fixtures/generated/spikes/m10-redacted.pdf`, `m10-sanitized.pdf` and `m10-spike-apply.pdf`.
   - **Acrobat, Preview and Chrome:** the boxes and labels show, and search finds none of the secrets.
   - **Acrobat:** Tools > Redact > Sanitize/Remove Hidden Information finds nothing left in `m10-sanitized.pdf`.
   - Acrobat ☐ Preview ☐ Chrome ☐

### M9: Digital signatures (done on Windows, 2026-10-26)

**Built:**
- **Spikes S41–S46** (`tests/spikes/digital-sign-m9.spike.test.ts`): MuPDF writes the field and placeholders, PaperTidy splices the byte range and signature, `@signpdf/signer-p12` signs, pkijs verifies. Sources with xref and object streams, existing empty fields, the visible box on rotated pages, saves after signing, change detection, `.p12` variants, trust chains. D-007 accepted.
- **Fixtures** (version 12): `signed`, `signedChained` with `testRootCa`, `signedTampered`, `signedAnnotated`, `signedChanged`, `signedTwice`; OpenSSL test IDs in `tests/fixtures/identities/`.
- **Digital IDs** (Edit > Preferences > Digital IDs):
  - Create a self-signed RSA ID (name, email, organization, validity, passphrase) or import a `.p12`/`.pfx`.
  - Export its certificate (`.cer`), forget a remembered passphrase, remove an ID.
  - The passphrase is asked once per session, or remembered sealed by the OS keychain if you choose.
  - Keys and passphrases stay in the main process (`main/stores/identity-store.ts`, `main/services/signing.ts`).
- **Signing:**
  - Start from Document > Sign with Certificate… or the Signatures panel (drag a box on a page), or by clicking an empty signature field (on the page or in the panel).
  - The dialog asks for the Digital ID (create or import from there), the passphrase when needed, a reason and location, and what the box shows: your name, or a saved M7 signature, with the date, reason and location.
  - Signing saves through Save As (the current file is offered, a `.bak` is kept) and reopens the tab from the signed file. The dialog explains the incremental save.
- **Verifying** (Signatures sidebar tab, and a bar above signed documents):
  - **Integrity:** the byte range must frame exactly the signature value.
  - **Signer:** the signer certificate's details, and the other certificates in the signature.
  - **Trust:** self-signed, issuer not trusted (named), or chained to a root in Node's copy of the Mozilla list (offline).
  - **Signing time and certificate validity:** whether the certificate was valid when it signed.
  - **Changes since signing:** what later updates changed, object by object (`engine/signing/revisions.ts`): comments, form fields and more signatures are allowed; page content, pages and anything else are flagged.
- **Keeping signatures valid** (D-032):
  - Signed documents always save incrementally (Save, Save As, Save a Copy) and reopen from what was written.
  - Page and page-content changes ask first ("will report that the pages changed"); watermarks, flattening, deleting pages and other rewrites ask first ("will no longer verify").
  - Reset Form leaves signatures alone; a signed field can't be deleted; placed M7 signatures aren't flattened in a signed document.
- **Interop outputs** (`tests/fixtures/generated/spikes/`): `m9-signed.pdf`, `m9-signed-then-annotated.pdf`, `m9-tampered.pdf`, `m9-signer.cer` (`tests/engine/m9-interop.test.ts`), and from the spikes `m9-signed-field.pdf`, `m9-signed-rotated.pdf`, `m9-signed-twice.pdf`, `m9-signed-then-changed.pdf`, `m9-spike-signed.pdf`.

**Evidence:**
- **"A PaperTidy-signed PDF shows as intact in Acrobat":**
  - PaperTidy writes a standard `adbe.pkcs7.detached` signature (SHA-256 with RSA, signed attributes contentType, signingTime and messageDigest) in an incremental update; the byte range covers the whole file except the signature value.
  - OpenSSL, independently of PaperTidy's code, verifies `m9-signed.pdf` (`openssl cms -verify -binary -noverify` over the byte range: "CMS Verification successful") and rejects `m9-tampered.pdf` ("content verify error").
  - PaperTidy's own verifier: `tests/engine/m9-interop.test.ts`, `tests/engine/verify-signatures.test.ts`.
  - Opening it in Acrobat is the owner's check below (expected: "validity unknown" but "not modified" until `m9-signer.cer` is trusted, then valid).
- **"PaperTidy detects edits made after signing":**
  - `tests/engine/verify-signatures.test.ts`:
    - a changed byte: broken
    - a note added later: intact, comments changed (allowed)
    - page content replaced: flagged
    - a second signature: allowed
  - `tests/engine/sign-document.test.ts`: a filled and reset form shows only form changes.
  - In the app: `tests/e2e/signatures-panel.spec.ts` and `tests/e2e/signed-save.spec.ts`.
- **Roadmap items:**
  - Spike and decision: S41–S46, D-007.
  - Identities: `tests/unit/main/identity-store.test.ts`, `tests/e2e/digital-ids.spec.ts`.
  - Signing into an existing field or a new one with a visible appearance: `tests/engine/sign-document.test.ts`, `tests/e2e/cert-sign.spec.ts`.
  - Always incremental: `tests/e2e/signed-save.spec.ts`.
  - Signatures panel: `tests/e2e/signatures-panel.spec.ts`.
- **Totals:** 599 unit and engine tests (86 files); 237 E2E tests on the built app and on the packaged `release\0.0.1\win-unpacked\PaperTidy.exe`.

**Dependencies:**
- `@signpdf/signer-p12` 3.3.0 (MIT).
- `node-forge` 1.4.0 (BSD-3-Clause OR GPL-2.0, used under BSD-3).
- `pkijs` 3.4.3 and `asn1js` 3.1.0 (BSD-3-Clause).
- `@types/node-forge` 1.3.14 (dev).

**Found along the way:**
- **MuPDF (D-003):**
  - No sign or verify API; `validateChangeHistory()` returns 0 even after the page content was replaced.
  - `resetForm` clears signature fields (removes the signature).
  - `resetForm(list, true)` resets nothing even with a non-empty list.
  - A widget's `update()` writes MuPDF's own appearance with an embedded font (33 KB) that a signed file would carry unused.
- **`@signpdf/signpdf`** can't find MuPDF's placeholder (it expects `/ByteRange [` with a space), so PaperTidy splices the byte range itself.
- **Chromium:** `Intl.DateTimeFormat` throws when `dateStyle` is combined with `timeZoneName`. A module-level formatter doing that stopped the whole renderer from loading; the E2E run caught it.
- **Fixed in PaperTidy:** change detection threw on a page that had no `/Annots` before signing (`PDFObject.Null` can't resolve).
- **Packaging:** main's first runtime dependencies (`@signpdf/signer-p12`, `node-forge`) were left external by electron-vite, and the package has no `node_modules` (`electron-builder.yml`), so the packaged app couldn't start. Main's dependencies are now bundled (`build.externalizeDeps: false`); its output needs only Node built-ins and Electron.
- **Test fixed:** the Digital IDs E2E polled for the exported certificate before it existed (flaky when run with other specs).

**Known gaps:**
- **No timestamps (RFC 3161), no revocation checks (OCSP/CRL), no LTV:** they need the network. The signing time is the signer's computer clock.
- **Trust** is Node's Mozilla list only: no OS certificate store, no Adobe trust list, and no way yet to trust a certificate of your own (such as a company CA) in PaperTidy.
- **RSA keys only:** elliptic-curve IDs are refused with a message. Smart cards and the OS certificate store aren't supported.
- **No certification (DocMDP) signatures.** PaperTidy reports what changed after someone else's certification signature but doesn't enforce its restrictions.
- **Password-protected documents can't be signed** (Save a copy without the password first).
- **The signature box** uses Helvetica: characters outside Latin-1 print as "?" (the dialog warns; the signature itself keeps the name). The certificate chain must fit the 16 KiB placeholder.
- **Undo starts over** after signing and after each save of a signed document (approved: it reopens from the written file).
- **Verification is of the file as opened:** unsaved edits show after the next save. A crash-recovery copy of a signed document is a full rewrite, so its signatures don't verify (save from the original instead).
- **Untested platforms:** macOS and Linux (the keychain behind "Remember" differs).

**Manual QA checklist (owner):**
1. **Edit > Preferences > Digital IDs > Create…**
   - Your name and email, 5 years, a passphrase, Remember on.
   - Export certificate… to a `.cer`.
   - Quit and reopen PaperTidy: the ID is there, still unlocked.
   - Forget passphrase.
2. **Import…** a real `.p12`/`.pfx` if you have one: a wrong passphrase says so; the right one imports. (An elliptic-curve ID is refused with a message.)
3. **Sign a new box.**
   - Open a PDF of yours; Document > Sign with Certificate…; drag a box.
   - Choose the ID, a reason, and your saved M7 signature; Sign and Save…; keep the current file.
   - A `.bak` appears next to it, and the bar says "Signed by … · valid, signer not confirmed".
4. **Sign an existing field:** open `tests/fixtures/generated/forms-all-fields.pdf`, click the empty signature field, sign, and Save As a new file.
5. **Signatures panel:** the verdict, reason and location, Certificate details, and Show on page.
6. **Edit a signed document:**
   - Add a comment and save, then another and save. The signature stays valid, and the panel says comments changed (allowed).
   - Rotate a page: PaperTidy asks first; Cancel.
   - Add a watermark: PaperTidy says it rewrites the file; Cancel.
7. **The fixtures** in `tests/fixtures/generated/`:
   - `signed-tampered.pdf`: invalid
   - `signed-changed.pdf`: changed after signing
   - `signed-twice.pdf`: two signatures
   - `signed-chained.pdf`: issuer "Folio Test Root CA" not trusted
8. **Interop check** (`tests/fixtures/generated/spikes/`):
   - **Acrobat, `m9-signed.pdf`:** the Signature panel says the document has not been modified since it was signed; validity is unknown because the signer isn't trusted.
   - **Acrobat, after trusting the certificate:** import `m9-signer.cer` under Preferences > Signatures > Identities & Trusted Certificates and trust it for signatures; the signature is now valid.
   - **Acrobat, `m9-signed-then-annotated.pdf`:** valid, with the note listed as a permitted change.
   - **Acrobat, `m9-tampered.pdf`:** invalid.
   - **Preview and Chrome:** the signature box shows, with the drawn signature, name, date, reason and location.
   - **Your own file:** a document you signed in step 3 behaves the same in Acrobat.
   - Acrobat ☐ Preview ☐ Chrome ☐

### M8: Add and edit content (done on Windows, 2026-10-23)

**Built:**
- **The content-stream toolkit (D-008)**, `src/engine/content/`:
  - tokenizer and parser with byte ranges, exact writer and splicing
  - CTM and marked-content tracking, page content across streams written copy-on-write
  - image placements, marked sections
- **Spikes S35–S40** (`tests/spikes/content-m8.spike.test.ts`, `tests/unit/main/font-catalog.test.ts`, `tests/e2e/fonts.spec.ts`), and the fixture `content-edit.pdf` (fixture version 10).
- **Fonts:** the standard 14, bundled Noto Sans, Serif and Mono, and this computer's fonts (licence respected). Embedded fonts are subset to the text; missing characters are refused with a message.
- **View > Edit Content:**
  - **Text:** add text as part of the page in any of those fonts, with size, bold and italic, colour and alignment; double-click to change it, drag to move, widen, Delete.
  - **Images:** add PNG or JPEG; move, resize (proportions kept unless Shift), replace and delete pictures, the page's own included. Pictures inside groups are shown locked.
  - **Links:** draw a link to a page or a web or mail address; move, resize, retarget, delete.
- **Document > Watermark:** add (text or picture, opacity, angle, position, page range, behind or over, preview) and remove PaperTidy's.
- **Document > Header & Footer:** add a header and footer (six slots, tokens, margins, range, first number, preview), add page numbers (preset), remove PaperTidy's.
- **Document > Background:** add a colour or picture, remove PaperTidy's.
- **Document > Bates Numbering:** this document in place, or a set of files into numbered copies in a folder, counting on; remove PaperTidy's.
- **Interop outputs:** `m8-content.pdf` (everything on one document), `m8-watermark.pdf`, `m8-header-footer.pdf`, `m8-background.pdf`, `m8-bates-2.pdf`, `m8-links.pdf`, `m8-images-edited.pdf`, and the spike files `m8-spike-*.pdf`.

**Evidence:**
- **"Added content passes the interop check":** `tests/engine/m8-interop.test.ts` writes `m8-content.pdf` and reopens it.
  - Text in a standard and an embedded font, a picture, links, a background, a watermark, headers and footers, and Bates numbers.
  - The embedded font is a subset with ToUnicode; links are real link annotations.
  - Opening it in Acrobat, Preview and Chrome is the owner's check below.
- **"Added text is selectable and searchable":**
  - Engine: `tests/engine/text-boxes.test.ts` › "added text is page content: selectable, searchable…" (search and page text), and `m8-interop.test.ts` (after saving and reopening).
  - In the app: `tests/e2e/edit-content.spec.ts` › "added text is part of the page: searchable…" and "a font that can't show the text is refused, and Noto Sans can" (Cyrillic, found by search). Page numbers: `tests/e2e/header-footer.spec.ts`.
- **"PaperTidy watermarks are removable":** `tests/engine/watermarks.test.ts` › "PaperTidy watermarks are removable: the pages come back pixel-identical, even after their streams were merged", and `tests/e2e/watermark.spec.ts` (add, save, remove, save, the file has none).
- **Roadmap items:**
  - Text boxes with fonts: `text-boxes.test.ts`, `fonts.test.ts`, `edit-content.spec.ts`, `fonts.spec.ts`.
  - Images: `images.test.ts`, `edit-images.spec.ts`.
  - Links: `links-edit.test.ts`, `edit-links.spec.ts`.
  - Watermark: `watermarks.test.ts`, `watermark.spec.ts`.
  - Header and footer, page numbers: `header-footer.test.ts`, `header-footer.spec.ts`.
  - Bates across files: `bates.test.ts`, `bates.spec.ts`.
  - Background: `backgrounds.test.ts`, `background.spec.ts`.
- **Totals:** 560 unit and engine tests (80 files); 222 E2E tests on the built app and on the packaged `release\0.0.1\win-unpacked\PaperTidy.exe`.

**Dependencies:** `@expo-google-fonts/noto-sans`, `noto-serif`, `noto-sans-mono` 0.4.2 (fonts OFL-1.1, packaging MIT).

**Found along the way:**
- **MuPDF (D-003):** no `page.process()`; `subsetFonts()` subsets every font in the document; only the standard 14 are built in and woff2 doesn't load; direct `/Annots` changes don't reach cached pages (undo + redo re-syncs).
- **Fixed in PaperTidy:**
  - Adding to a page whose `/Resources` is shared (indirect) used to add to every page sharing it.
  - A watermark behind the content could end up under a background.
- **Tests adjusted:**
  - The M6 Tab test now checks the next field is on screen instead of the page number.
  - The M6 designer test waits for a replaced page slot (M7).

**Known gaps:**
- **Complex scripts** (Arabic, Hebrew, Indic) aren't shaped: letters would show unjoined or in the wrong order (deferred, owner's choice). Latin, Greek, Cyrillic and CJK (with a font that has it) work.
- **Text PaperTidy didn't add** can't be edited (X1).
- **Pictures inside groups** (form XObjects) can't be moved or replaced; they are shown locked.
- **Text boxes:** no rotation, line spacing, underline or lists. While typing, the preview uses the browser's version of the font (the standard 14 look like Arial, Times New Roman and Courier New), so the written text may sit a fraction of a line lower.
- **Fonts whose licence forbids embedding** aren't offered.
- **Decorations** are destructive steps: only the latest one can be undone (D-023).
- **Backgrounds** are hidden on pages that paint their own white background.
- **Bates numbering** of a set refuses password-protected files (it doesn't ask for their passwords).
- **Links** to named destinations or other files can be replaced, not edited.
- **Untested platforms:** macOS and Linux (font folders are configured but not tried).

**Manual QA checklist (owner):**
1. **View > Edit Content > Add text.**
   - Click and type; drag a box and type a long paragraph.
   - Try Noto Serif, a font installed on your computer, bold, 18 pt, blue, centred and justified.
   - Type Cyrillic in Helvetica: PaperTidy says the font can't show it; switch to Noto Sans.
2. **Select a text box.**
   - Double-click and change the text; drag it; widen it by the right handle; Delete. Ctrl+Z through each.
   - Ctrl+F finds the added text.
3. **Add image.** Place a photo by click and by drag; resize by the corner (Shift for free); Replace…; Delete.
4. **Pictures already in a document.** Open a PDF with pictures (a scanned page, a brochure): move one, delete one, undo.
5. **Links.** Drag out a link to page 3, then double-click it and change it to a web address; leave Edit Content and click it.
6. **Document > Watermark > Add.**
   - Text at 45° and 30 %, behind; then a picture over the content on pages 2–3. Save.
   - Document > Watermark > Remove PaperTidy Watermarks; save.
7. **Header & Footer.** Add Page Numbers, then Add Header & Footer with the file name left and the date right, from page 2 numbered from 1. Remove them.
8. **Background.** A light colour on all pages, then a picture fitted on page 1.
9. **Bates Numbering.** On this document alone (undo it), then with two more files into a new folder: the numbers carry on across the three copies, and the originals are unchanged.
10. **Rotated pages.** Open a document with landscape or rotated pages (or rotate one), then add text, a watermark and page numbers: all upright where expected.
11. **Interop check:** open `tests/fixtures/generated/spikes/m8-content.pdf`, `m8-watermark.pdf`, `m8-header-footer.pdf`, `m8-background.pdf`, `m8-bates-2.pdf` and `m8-links.pdf` in Acrobat, Preview and Chrome.
    - The added text selects and searches (both fonts); the links work.
    - The watermark is see-through and turned; headers, footers and Bates numbers are in place.
    - Acrobat: Document > Watermark > Remove recognises `m8-watermark.pdf`'s watermark; the Layers panel shows "Watermark".
    - Acrobat ☐ Preview ☐ Chrome ☐

