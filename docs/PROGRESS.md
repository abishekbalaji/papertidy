# Folio Progress

Update this file at the end of every module, and before any break in the middle of a module.

## Now

- **Current module:** M0 is done on Windows, waiting for the owner's manual QA and interop check.
- **Next action:** owner runs the M0 QA checklist below, then module 1.
- **Open questions for the owner:**
  1. Manual fixtures: supply or approve sources for a real scan, a real corrupted file, CJK/RTL text and an XFA form (`tests/fixtures/README.md`).
  2. Decisions still proposed: D-005 (journal undo; S9 passed), D-006 (cut linearize), D-008 (content-stream toolkit before M8).
  3. Roadmap changes from the pre-M0 review (move Print to Phase 2, split M4, add view history, etc.) are not applied to ROADMAP.md yet.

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
| M1 Viewer | todo | Must implement D-011 (progressive render, stuck-render recovery) |
| M2 Text, search, copy | todo | Builds on `Engine.searchPages` (D-010) |
| M3 Editing core | todo | Decide D-005 |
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
