# Folio Decisions

Architecture and library decisions, with reasons. Newest entries at the bottom of each section.

**Statuses:**

- **Accepted:** in force.
- **Proposed:** waiting for owner approval. Do not build on it yet.
- **Provisional:** in force until a named spike confirms or overturns it.
- **Superseded by D-xxx:** kept for history.

Entry template:

```
### D-xxx: <title>
- Status / Date / Module:
- Context: why a decision was needed
- Decision: what we chose
- Alternatives: what we rejected and why
- Consequences: what this commits us to; how to revisit
```

---

## Decisions

### D-001: Core stack

- **Status:** Accepted · 2026-10-18 · M0
- **Context:** A personal, offline, cross-platform Acrobat replacement.
- **Decision:** The stack is as written in the project guide: Electron, electron-vite, electron-builder, React, TS strict, Tailwind, shadcn/ui, Zustand, MuPDF.js, tesseract.js, Vitest and Playwright.
- **Consequences:** Any change to the stack needs a new D-entry and owner approval.

### D-002: Pin `mupdf` to an exact version

- **Status:** Accepted · 2026-10-18 · M0
- **Context:** The MuPDF.js API changes between releases. Rule 3 says to verify against the installed types.
- **Decision:** Pin an exact version (`"mupdf": "1.28.1"`, no caret). Upgrading is a deliberate step: read the changelog, diff `dist/mupdf.d.ts`, rerun the engine tests.
- **Consequences:** The capability audit (D-003) is tied to 1.28.1. Re-check it on every upgrade.

### D-003: MuPDF.js capability audit

- **Status:** Provisional · 2026-10-18 · M0. Confirmed or amended by the M0 spikes.
- **Method:** Read `mupdf@1.28.1` `dist/mupdf.d.ts` and `dist/mupdf.js`, scanned strings in `mupdf-wasm.wasm`, and checked the docs at mupdf.readthedocs.io (pages titled 1.28.5).
- **Key finding:** the npm WASM build is a **subset** of the MuPDF JavaScript API. Everything the docs mark "only mutool run" is absent:
  - signatures: `PDFWidget.sign/verify/isSigned/checkDigest/...` and `PDFPage.createSignature`
  - the content-stream processor: `PDFPage.process`
  - `PDFPage.clip`, `PDFWidget.layoutTextWidget`
  - `PDFDocument.wasPureXFA`, `saveJournal`
  - associated files and ZUGFeRD
  - The WASM also reports "DOCX/ODT writer not enabled" and contains no embedded JS engine (mujs). The second point is good for rule 8.
- **Removed upstream:** the `linearize` write option ("no longer supported!").

Classification legend: **N** = MuPDF.js native · **W** = MuPDF.js + workaround · **L** = needs another library/tool.

| Module                | Class | MuPDF.js APIs used                                                                                                                                                                                                                                              | Workaround / other library                                                                                                                                                                                                                                                                                           |
| --------------------- | ----- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| M0 Foundation         | W     | `Document.openDocument`, `needsPassword`, `authenticatePassword`, `wasRepaired`, `Page.toPixmap`, `Pixmap.getPixels`                                                                                                                                            | WASM loading: set `globalThis.$libmupdf_wasm_Module = { locateFile \| instantiateWasm }` before import. CSP needs `'wasm-unsafe-eval'`. Serve from a privileged custom protocol or local file.                                                                                                                       |
| M1 Viewer             | N     | `toPixmap`, `getBounds(box)`, `loadOutline`/`outlineIterator`, `getLinks`, `Link.isExternal`, `resolveLinkDestination`, `getLabel`                                                                                                                              | ImageBitmap creation is a browser API (`createImageBitmap(ImageData)`)                                                                                                                                                                                                                                               |
| M2 Text/search        | N     | `toStructuredText(opts)`, `StructuredText.walk` (`onChar` with quad), `snap`, `highlight`, `copy`, `search(needle, opts)`. Option strings present: `ignore-case`, `ignore-diacritics`, `regexp`, `dehyphenate`, `preserve-ligatures`, `preserve-whitespace`     | Whole-word matching is a post-filter on our side                                                                                                                                                                                                                                                                     |
| M3 Save/undo          | N     | `saveToBuffer("incremental")`, `canBeSavedIncrementally`, `countVersions`, `hasUnsavedChanges`, journal: `enableJournal`, `beginOperation`, `endOperation`, `undo`, `redo`                                                                                      | Atomic write happens in main. Incremental save from a buffer-opened doc needs spike S5.                                                                                                                                                                                                                              |
| M4 Annotations        | W     | `createAnnotation` (every listed type), `setQuadPoints`, `setInkList`, `setVertices`, `setLine`, `setLineEndingStyles`, `setIcon` (standard stamp names), `setStampImage`, `setPopup`, `setDefaultAppearance`, `update()` (builds appearance streams), `bake()` | No XFDF support, so we write our own XFDF reader/writer. `IRT` reply threads are set through `getObject().put`. `bake()` flattens everything, so flattening only selected annotations needs a workaround: temporarily detach the others from `/Annots`.                                                              |
| M5 Organizer          | W     | `rearrangePages`, `graftPage`/`newGraftMap`, `insertPage`, `deletePage`, `addPage`, `setPageBox`, `setPageLabels`, `OutlineIterator.insert/update/delete`                                                                                                       | N-up and resize-to-size: wrap the page as a Form XObject through PDFObject. Auto-crop: a custom JS `Device` collects the content bbox. Split by max size is iterative. Removed pages stay in the file until a `garbage` save.                                                                                        |
| M6 Forms              | W     | `getWidgets`, `getFieldType`, `setTextValue`, `setChoiceValue`, `toggle`, `getOptions`, `getMaxLen`, `isComb`, `resetForm`, `bake(false, true)`                                                                                                                 | FDF/XFDF/JSON import and export are ours. XFA detection reads `/AcroForm/XFA` through PDFObject (`wasPureXFA` is unavailable). Form designer (Part B): no widget-creation API, so we build the field and widget dicts through PDFObject, then call `update()`.                                                       |
| M7 Fill & Sign        | N     | `createAnnotation("Stamp")`, `setStampImage`, `Image(pixmap, mask)`, `bake`                                                                                                                                                                                     | White-background removal is our own pixel loop                                                                                                                                                                                                                                                                       |
| M8 Add content        | W     | `addFont`, `addSimpleFont`, `addCJKFont`, `addImage`, `addStream`, `createLink`, `deleteLink`, `Font.encodeCharacter`                                                                                                                                           | No insert-text or insert-image helpers, so we write content-stream operators ourselves. Deleting or replacing existing images needs our own content-stream tokenizer, because `page.process` is unavailable. The watermark OCG is written through PDFObject.                                                         |
| M9 Digital signatures | L     | `validateChangeHistory`, `countVersions`, PDFObject (signature field and placeholder dict), incremental save                                                                                                                                                    | No sign/verify APIs in the WASM build. `@signpdf/signpdf` and `@signpdf/signer-p12` (MIT, 3.3.0) sign. `pkijs` (BSD-3, 3.4.1) verifies CMS.                                                                                                                                                                          |
| M10 Redaction         | W     | `createAnnotation("Redact")`, `applyRedactions(blackBoxes, REDACT_IMAGE_PIXELS, REDACT_LINE_ART_*, REDACT_TEXT_REMOVE)`, `search`, `saveToBuffer("garbage=…")`                                                                                                  | Regex presets run over structured text. Sanitize (hidden text, layers) needs our content-stream filter. Metadata, JS, actions and embedded files are removed through PDFObject and `deleteEmbeddedFile`. Line art is removed only when fully covered or merely touched; MuPDF does not clip partially covered paths. |
| M11 OCR               | L     | `toPixmap` at 300 DPI, `Pixmap.warp` (deskew), `addFont`                                                                                                                                                                                                        | tesseract.js (Apache-2.0, 7.0.0) does recognition. The invisible text layer (`3 Tr`) is our own content-stream writer.                                                                                                                                                                                               |
| M12 Optimize          | W + L | Write options `garbage=deduplicate`, `compress`, `compress-images`, `compress-fonts`, `compress-effort=N`, `objstms`; `loadImage`, `Image.toPixmap`, `Pixmap.asJPEG`, `convertToColorSpace`, `PDFObject.writeRawStream`                                         | Lossy image recompression: our own walk over image XObjects (extract, scale, encode, replace). The size breakdown comes from walking objects. **Linearize needs qpdf or should be cut** (see the gaps list). Ghostscript is optional.                                                                                |
| M13 Security          | N     | Write options `encrypt=aes-256`, `user-password=`, `owner-password=`, `permissions=`, `encrypt=none`; `hasPermission`, `getMetaData`, `setMetaData`, `getVersion`                                                                                               | XMP sync and the font list are our own PDFObject work. Changing encryption forces a full save.                                                                                                                                                                                                                       |
| M14 Convert           | W + L | `openDocument(imageBytes, mime)`, `Image`, `addImage`, `addPage`, `asPNG`/`asJPEG`, `readRawStream` (original-format image extraction), `StructuredText.asText/asHTML/walk`                                                                                     | WebP export goes through OffscreenCanvas. HTML to PDF uses Electron `printToPDF`. Office to PDF uses `soffice` (optional). **PDF to DOCX needs another tool**, because the WASM docx writer is disabled.                                                                                                             |
| M15 Compare           | W     | `toStructuredText`, `toPixmap`                                                                                                                                                                                                                                  | Text diff (`diff`/jsdiff, BSD-3, optional) and the pixel diff are ours                                                                                                                                                                                                                                               |
| M16 Structure         | N     | `OutlineIterator`, `getEmbeddedFiles`, `addEmbeddedFile`, `deleteEmbeddedFile`, layers (`countLayers`, `setLayerVisible`), `toPixmap(…, usage "View"\|"Print")`, `getLabel`                                                                                     |                                                                                                                                                                                                                                                                                                                      |
| M17 Print             | L     | `toPixmap` at print DPI                                                                                                                                                                                                                                         | Electron `webContents.print` from a hidden window. Mixed page sizes are a known Chromium print weakness, so this needs a spike.                                                                                                                                                                                      |
| M18 Batch/CLI         | N     | All of the above, run in plain Node (`mupdf` runs in Node)                                                                                                                                                                                                      | The engine must avoid Worker-only APIs (OffscreenCanvas, `createImageBitmap`), or put them behind an adapter                                                                                                                                                                                                         |
| M19 UX polish         | N/A   |                                                                                                                                                                                                                                                                 |                                                                                                                                                                                                                                                                                                                      |
| M20 Packaging         | W     |                                                                                                                                                                                                                                                                 | Ship WASM, the tesseract core and traineddata, and fonts as resources. Verify the paths in packaged builds.                                                                                                                                                                                                          |
| X1 Edit text          | W     | `Font.encodeCharacter` (glyph availability), Redact plus new text (fallback)                                                                                                                                                                                    | Needs our content-stream tokenizer and rewriter                                                                                                                                                                                                                                                                      |
| X2 PDF to DOCX        | L     |                                                                                                                                                                                                                                                                 | Options to evaluate: a custom MuPDF WASM build with `extract` enabled, a native `mutool convert -F docx` sidecar, LibreOffice, or a hand-built simple DOCX                                                                                                                                                           |

**Known quirks in `mupdf@1.28.1`:**

- `Document.PERMISSION_EDIT` is `"eedit"` at runtime, a typo. Use the string literal `"edit"`, which the `DocumentPermission` type allows.
- `PDFAnnotation.INTENT` contains `"PloyLine"`, a typo.
- `DisplayList.toStructuredText`, `Page.search` and others type their options as `any`, so wrap them in our own typed option builders.
- The default WASM heap ceiling is 2 GiB per instance.
- Single-threaded: one long synchronous call blocks every other request queued on that worker.

### D-004: One view worker per open document

- **Status:** Accepted (owner, 2026-10-18) · M0. The project guide's architecture section is updated during M0.
- **Context:** One MuPDF instance has a single-threaded, 2 GiB heap. If one `viewWorker` owns every document, a huge-image file can exhaust the heap or block every tab. That breaks rule 6 (other tabs stay alive) and rule 5.
- **Decision:** Compile `mupdf-wasm.wasm` once. Pass the `WebAssembly.Module` to each worker, which uses it through `instantiateWasm`, so a new worker costs little. Each document gets its own view worker, up to a cap; past the cap, documents share. A supervisor restarts a crashed worker and shows an error on that tab only. `jobWorker` stays as designed.
- **Alternatives:** A single `viewWorker`, as in the project guide today: simpler, but one bad file affects every tab.
- **Consequences:** Each worker costs roughly 10–40 MB of baseline memory. The project guide's architecture section changes if this is accepted.

### D-005: Use the MuPDF journal for in-document undo

- **Status:** Proposed · 2026-10-18 · M3 (decide in M0, spike S9)
- **Context:** A hand-written inverse for every command (annotations, page ops, form values, content) is a lot of code and a frequent source of bugs. MuPDF.js ships a journal: `enableJournal`, `beginOperation(label)`, `endOperation`, `undo` and `redo`.
- **Decision:** Keep the command bus and its labels, but implement each command's `do` as a journal operation, and `undo`/`redo` as journal undo/redo. Destructive ops that replace the document bytes keep the snapshot approach.
- **Consequences:** Reloading bytes from `jobWorker` resets the journal, so the command stack must handle a document-replaced boundary.

### D-006: Cut linearize ("fast web view")

- **Status:** Proposed · 2026-10-18 · M12
- **Context:** MuPDF removed linearized output. Folio is offline-only, so fast web view has no benefit.
- **Decision:** Remove the linearize item from M12. Keep reporting "linearized: yes/no" in M13 properties.
- **Alternatives:** Optional qpdf (Apache-2.0) `--linearize`, detected at runtime.

### D-007: Signature approach

- **Status:** Provisional · 2026-10-18 · M9 (final decision in M9)
- **Context:** The npm WASM build has no sign or verify APIs (see D-003).
- **Decision:**
  - MuPDF.js creates the signature field, the widget and its appearance, and a `/Sig` dictionary with a fixed-size `/Contents` placeholder and a `/ByteRange` placeholder, then saves incrementally.
  - `@signpdf/signpdf` with `@signpdf/signer-p12` fills in the CMS.
  - `pkijs` verifies the CMS and the certificate chain.
  - MuPDF `validateChangeHistory` and `countVersions` detect changes after signing.
- **Alternatives:** A native `mutool` sidecar, which has the full signing API, at the cost of per-OS binaries. `@signpdf/placeholder-plain`, which is weak on files with xref streams.

### D-008: Shared content-stream toolkit

- **Status:** Proposed · 2026-10-18 · before M8
- **Context:** `PDFPage.process` is unavailable in WASM. M8 (image delete/replace, added text), M10 sanitize (hidden text, layers), M11 (OCR text layer), M5 (N-up/resize) and X1 all need to read or write content streams.
- **Decision:** Build one `engine/content/` module before M8: a tokenizer, an operator model with a graphics-state tracker, a writer and a filter. Each feature reuses it.

---

## Coordinate spaces

To be filled in by M0 spike S7.

Documented: **MuPDF page space** has a top-left origin, y increasing downward, at 72 dpi. **PDF user space** has an arbitrary origin, y increasing upward, in UserUnit. `PDFPage.getTransform()` maps between them.

| API                                         | Space          | Rotation applied? | CropBox offset applied? | Verified by |
| ------------------------------------------- | -------------- | ----------------- | ----------------------- | ----------- |
| `Page.getBounds`                            |                |                   |                         |             |
| `toPixmap` matrix                           |                |                   |                         |             |
| `StructuredText` quads                      |                |                   |                         |             |
| `PDFAnnotation.getRect/setRect`, quads, ink |                |                   |                         |             |
| `Link.getBounds`                            |                |                   |                         |             |
| raw PDFObject `/Rect`, content streams      | PDF user space | no                | no                      |             |

---

## Dependencies

| Package                                                                                                 | Version                                         | License           | Why                                                             | Module | Added   |
| ------------------------------------------------------------------------------------------------------- | ----------------------------------------------- | ----------------- | --------------------------------------------------------------- | ------ | ------- |
| mupdf                                                                                                   | 1.28.1 (exact)                                  | AGPL-3.0-or-later | The only PDF engine                                             | M0     | planned |
| react, react-dom                                                                                        | 19.3.1                                          | MIT               | UI                                                              | M0     | slice 1 |
| zustand                                                                                                 | 5.0.15                                          | MIT               | UI state                                                        | M0     | slice 1 |
| lucide-react                                                                                            | 1.59.0                                          | ISC               | Icons                                                           | M0     | slice 1 |
| radix-ui                                                                                                | 1.8.1                                           | MIT               | Accessible primitives behind shadcn/ui                          | M0     | slice 1 |
| class-variance-authority                                                                                | 0.7.1                                           | Apache-2.0        | shadcn/ui component variants                                    | M0     | slice 1 |
| clsx, tailwind-merge                                                                                    | 2.1.1, 3.7.0                                    | MIT               | `cn()` class helper for shadcn/ui                               | M0     | slice 1 |
| electron (dev)                                                                                          | 44.9.0                                          | MIT               | Desktop shell                                                   | M0     | slice 1 |
| electron-vite (dev)                                                                                     | 6.0.0                                           | MIT               | Build/dev server for main, preload and renderer                 | M0     | slice 1 |
| electron-builder (dev)                                                                                  | 26.15.3                                         | MIT               | Packaging                                                       | M0     | slice 1 |
| vite, @vitejs/plugin-react (dev)                                                                        | 8.3.4, 6.1.2                                    | MIT               | Bundler                                                         | M0     | slice 1 |
| tailwindcss, @tailwindcss/vite (dev)                                                                    | 4.3.3                                           | MIT               | Styling                                                         | M0     | slice 1 |
| typescript (dev)                                                                                        | 6.0.3                                           | Apache-2.0        | Pinned below 7.x: typescript-eslint 8.71 supports `<6.1.0` only | M0     | slice 1 |
| eslint, @eslint/js, typescript-eslint, eslint-plugin-react-hooks, eslint-config-prettier, globals (dev) | 10.13.0, 10.0.1, 8.71.2, 7.1.1, 10.1.8, 17.13.0 | MIT               | Linting                                                         | M0     | slice 1 |
| prettier (dev)                                                                                          | 3.9.10                                          | MIT               | Formatting                                                      | M0     | slice 1 |
| vitest (dev)                                                                                            | 5.0.5                                           | MIT               | Unit and engine tests                                           | M0     | slice 1 |
| @playwright/test (dev)                                                                                  | 1.64.1                                          | Apache-2.0        | E2E via `_electron`                                             | M0     | slice 1 |
| @types/node, @types/react, @types/react-dom (dev)                                                       | 24.19.2, 19.3.0, 19.3.0                         | MIT               | Types                                                           | M0     | slice 1 |
