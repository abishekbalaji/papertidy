# Folio Progress

Update this file at the end of every module, and before any break in the middle of a module.

## Now

- **Current module:** M3 is done on Windows, waiting for the owner's manual QA and interop check.
- **Next action:** owner runs the M3 QA checklist (in the M3 log below), then module 4.
- **Open questions for the owner** (carried over):
  1. Manual fixtures (real scan, real corrupted file, CJK/RTL, XFA).
  2. Proposed decisions D-006, D-008.
  3. The remaining roadmap changes from the pre-M0 review.
  4. M0/M1/M2 QA.

## Environment

| Item | Value | Checked |
|---|---|---|
| OS (dev) | Windows 11, devicePixelRatio 1 | 2026-10-19 |
| Node | 24.8.0 | 2026-10-18 |
| pnpm | 11.5.2 | 2026-10-18 |
| mupdf | 1.28.1 (pinned) | 2026-10-18 |
| Electron | 44.9.0 | 2026-10-18 |
| TypeScript | 6.0.3 (pinned below 7, see DECISIONS dependencies) | 2026-10-18 |

## Module status

Statuses: `todo` · `planning` · `in progress` · `done` · `deferred` · `cut`

| Module | Status | Notes |
|---|---|---|
| M0 Foundation | done (Windows) | Manual fixtures outstanding; macOS/Linux builds not run |
| M1 Viewer | done (Windows) | Includes view history; trackpad pinch and HiDPI crispness are manual QA |
| M2 Text, search, copy | done (Windows) | Own matcher over the copy text model (D-018) |
| M3 Editing core | done (Windows) | Journal undo (D-005), save, close prompts, snapshots, crash recovery, external changes |
| M4 Annotations | todo | |
| M5 Page organizer | todo | |
| M6 Forms | todo | |
| M7 Fill & Sign | todo | |
| M8 Add/edit content | todo | D-008 first |
| M9 Digital signatures | todo | D-007 |
| M10 Redaction & sanitize | todo | S4 proved the engine path |
| M11 OCR | todo | |
| M12 Optimize | todo | D-006 |
| M13 Security & properties | todo | S6 proved the engine path |
| M14 Convert | todo | |
| M15 Compare | todo | |
| M16 Document structure | todo | |
| M17 Print | todo | |
| M18 Batch & CLI | todo | |
| M19 UX polish | todo | |
| M20 Packaging | todo | Revisit D-012 (test hooks in release builds) |
| X1 Edit text in place | todo | |
| X2 PDF to DOCX | todo | |

## Spike results (M0)

Details and numbers are in DECISIONS.md D-009.

| ID | Spike | Result | Evidence |
|---|---|---|---|
| S1 | WASM in a Worker, dev and packaged | Pass (Windows) | `tests/e2e/engine.spec.ts`; full E2E suite on packaged `Folio.exe` (`pnpm test:e2e:packaged`) |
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
  - Renderer served from `folio://app` with a strict CSP (`src/main/app-protocol.ts`, `security*.ts`)
  - Sandboxed, context-isolated renderer
  - Navigation, popups, permissions and remote network blocked
- **IPC:**
  - Typed contract (`src/shared/ipc.ts`) and a minimal preload bridge
  - File access only through main-issued grants (D-013)
  - Atomic save with `.bak` (`src/main/atomic-write.ts`)
  - Settings and recent files in `userData`
- **Engine:**
  - `src/engine/engine.ts` (pure TS, runs in workers and Node): open with password gating, page sizes, RGBA render, chunked search
  - `EngineHost` gives each document its own view worker, sharing one compiled WASM (D-004)
  - Job worker skeleton
- **Opening:**
  - File menu, recent files, drag-and-drop, command line, second instance and macOS `open-file` (`src/main/file-intake.ts`, `menu.ts`, `open-requests.ts`)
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
- **`pnpm build:win` produces an app that still opens PDFs:** `pnpm test:e2e:packaged` passes 33/33 against `release/0.0.1/win-unpacked/Folio.exe`.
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
  - Last page/zoom/layout remembered per file (`src/main/view-state-store.ts`, D-016)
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
- **Totals:** 186 unit/engine/spike tests; 58 E2E tests pass on both the built app and the packaged `Folio.exe`.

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
  - `pageText`: lines in reading order, one quad per UTF-16 unit, a 200-page LRU (`src/engine/text.ts`)
  - `searchText` and `plainText`
- **Shared text logic** (`src/shared/text.ts`):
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
- **Totals:** 223 unit/engine/spike tests; 75 E2E tests pass on both the built app and the packaged `Folio.exe`.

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
- **Unsaved changes** (`state/unsaved.ts`, `main/close-guard.ts`):
  - a dot in the tab, "•" in the window title
  - Save / Don't Save / Cancel on closing a tab, closing the window and quitting; one "Save All" prompt for several documents
- **Destructive operations** (D-023):
  - snapshots in a per-process temp folder
  - jobs on their own job worker, with progress and Cancel
  - undo/redo across the snapshot boundary; cleanup on close, at quit and after a crash
- **Crash recovery** (D-024):
  - every `recoveryIntervalSec` (default 30) unsaved documents go to `userData/recovery`; files over 200 MB are skipped
  - the next start offers Restore / Discard
- **External changes** (D-025): checked every 3 s and on focus; Reload offer; asks first if there are unsaved changes; Folio's own saves are ignored.
- **Stuck renders on unsaved documents** no longer restart the worker ("Still rendering…"). Restarts and crash reopenings keep versions increasing.

**Evidence:**
- **"A test command (rotate page) undoes and redoes correctly":**
  - engine: `tests/engine/edit.test.ts` › "rotate page changes /Rotate and page size; undo and redo restore them", plus labels, versions and dirty tracking
  - app: `tests/e2e/edit.spec.ts` › "Rotate Page Right/Left re-renders the page at its new size", "Undo/Redo: Edit menu labels, Ctrl+Z / Ctrl+Y / Ctrl+Shift+Z and menu clicks", "text and search follow the rotated page", "a focused text field keeps its own undo"
- **"Saved output reopens in Folio and passes the interop check":**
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
  - Packaged `Folio.exe`: 96 tests passed in the full run. The 7 copy tests ran separately once the clipboard was free (all pass, also with the real clipboard).
  - For most of the session another program held the Windows clipboard, so those 7 couldn't read it. `FOLIO_E2E_FAKE_CLIPBOARD=1` gives main an in-memory clipboard for such machines. The copy path through renderer and IPC is the same.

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
6. Open the file in Acrobat (which locks it), then save in Folio: a clear "in use by another program" message, and the document stays unsaved.
7. Close a tab, close the window and quit (Ctrl+Q / File > Exit) with unsaved changes: Save / Don't Save / Cancel each work. Two unsaved documents get one "Save All" prompt.
8. Rotate a page, wait 30 s, then end Folio in Task Manager. Start it again: "Recover unsaved changes?" lists the file. Restore shows the rotated page as unsaved; Save writes it.
9. With a file open in Folio, change it in another program (e.g. save it from Acrobat). Within ~3 s, or on switching back to Folio, a Reload notice appears. With unsaved changes in Folio you're asked first.
10. Interop check: the four `m3-*.pdf` files listed above.
