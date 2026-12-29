# PaperTidy Decisions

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

- **Status:** Accepted · 2026-10-19 · M0. Confirmed by spikes S1–S10, with the amendments listed after the table.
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
| M3 Save/undo          | N     | `saveToBuffer("incremental")`, `canBeSavedIncrementally`, `countVersions`, `hasUnsavedChanges`, journal: `enableJournal`, `beginOperation`, `endOperation`, `undo`, `redo`                                                                                      | Atomic write happens in main. Incremental save from a buffer-opened doc works (S5).                                                                                                                                                                                                                                     |
| M4 Annotations        | W     | `createAnnotation` (every listed type), `setQuadPoints`, `setInkList`, `setVertices`, `setLine`, `setLineEndingStyles`, `setIcon` (standard stamp names), `setStampImage`, `setPopup`, `setDefaultAppearance`, `update()` (builds appearance streams), `bake()` | No XFDF support, so we write our own XFDF reader/writer. `IRT` reply threads are set through `getObject().put`. `bake()` flattens everything, so flattening only selected annotations needs a workaround: temporarily detach the others from `/Annots`.                                                              |
| M5 Organizer          | W     | `rearrangePages`, `graftPage`/`newGraftMap`, `insertPage`, `deletePage`, `addPage`, `setPageBox`, `setPageLabels`, `OutlineIterator.insert/update/delete`. `rearrangePages` rebuilds the catalog and `graftPage` drops annotations; both need our own fix-ups (S17–S18)                                                                                                       | N-up and resize-to-size: wrap the page as a Form XObject through PDFObject. Auto-crop: the non-white pixels of a low-resolution render (S21; a custom `Device` counts white backgrounds). Split by max size is iterative. Removed pages stay in the file until a `garbage` save.                                                                                        |
| M6 Forms              | W     | `getWidgets`, `getFieldType`, `setTextValue`, `setChoiceValue`, `toggle`, `getOptions`, `getMaxLen`, `isComb`, `resetForm`, `bake(false, true)`                                                                                                                 | FDF/XFDF/JSON import and export are ours. XFA detection reads `/AcroForm/XFA` through PDFObject (`wasPureXFA` is unavailable). Form designer (Part B): `createAnnotation('Widget')` works; field keys go through PDFObject, then `update()` (proven by the forms fixture).                                                       |
| M7 Fill & Sign        | N     | `createAnnotation("Stamp")`, `setStampImage`, `Image(pixmap, mask)`, `bake`                                                                                                                                                                                     | White-background removal is our own pixel loop                                                                                                                                                                                                                                                                       |
| M8 Add content        | W     | `addFont`, `addSimpleFont`, `addCJKFont`, `addImage`, `addStream`, `createLink`, `deleteLink`, `Font.encodeCharacter`                                                                                                                                           | No insert-text or insert-image helpers, so we write content-stream operators ourselves. Deleting or replacing existing images needs our own content-stream tokenizer, because `page.process` is unavailable. The watermark OCG is written through PDFObject.                                                         |
| M9 Digital signatures | L     | `validateChangeHistory`, `countVersions`, PDFObject (signature field and placeholder dict), incremental save                                                                                                                                                    | No sign/verify APIs in the WASM build. `@signpdf/signpdf` and `@signpdf/signer-p12` (MIT, 3.3.0) sign. `pkijs` (BSD-3, 3.4.1) verifies CMS.                                                                                                                                                                          |
| M10 Redaction         | W     | `createAnnotation("Redact")`, `applyRedactions(blackBoxes, REDACT_IMAGE_PIXELS, REDACT_LINE_ART_*, REDACT_TEXT_REMOVE)`, `search`, `saveToBuffer("garbage=…")`                                                                                                  | Regex presets run over structured text. Sanitize (hidden text, layers) needs our content-stream filter. Metadata, JS, actions and embedded files are removed through PDFObject and `deleteEmbeddedFile`. Line art is removed only when fully covered or merely touched; MuPDF does not clip partially covered paths. |
| M11 OCR               | L     | `toPixmap` at 300 DPI, `Pixmap.warp` (deskew), `addFont`                                                                                                                                                                                                        | tesseract.js (Apache-2.0, 7.0.0) does recognition. The invisible text layer (`3 Tr`) is our own content-stream writer.                                                                                                                                                                                               |
| M12 Optimize          | W + L | Write options `garbage=4` (D-003: `deduplicate` doesn't merge streams), `compress`, `compress-images`, `compress-fonts`, `objstms`; `loadImage`, `Image.toPixmap`, `DrawDevice.fillImage` (downsampling), `Pixmap.asJPEG`, `writeRawStream`/`writeStream` | Lossy image recompression is PaperTidy's own walk over image XObjects (decode, scale, encode, replace; D-035). The size breakdown comes from walking objects. Linearize is cut (D-006). Ghostscript isn't needed. |
| M13 Security          | N     | Write options `encrypt=aes-256`/`aes-128`/`none`, `user-password=`, `owner-password=`, `permissions=`; `authenticatePassword`, `hasPermission`, `getMetaData`, `setMetaData`, the trailer's `/Encrypt /P` | XMP sync and the font list are PaperTidy's own PDFObject and text work (D-036). Changing encryption is a full rewrite (a destructive step). `hasPermission('form')` reads bit 9 only, so permissions come from /P. |
| M14 Convert           | W + L | `Image` (PNG, JPEG, JPEG 2000, TIFF, BMP, GIF), `addImage`, `addPage`, `toPixmap`/`asPNG`/`asJPEG`, `readRawStream` (original-format extraction), `StructuredText.walk` (sizes, bold, italic, images) | WebP in and out through Chromium (OffscreenCanvas); EXIF orientation by PaperTidy's placement matrix; HTML to PDF with Electron `printToPDF`; Office to PDF with `soffice` (optional); PDF to DOCX by PaperTidy's own writer and zip (experimental; the WASM docx writer is disabled), fidelity is X2 (D-037). |
| M15 Compare           | W     | `toStructuredText` (word quads), `toPixmap` (96 dpi, annotations shown), `createAnnotation` (Highlight, Caret, Square, FreeText, Text)                                                                                                                          | Page alignment, the word diff (patience + Myers) and the 4 px cell diff are PaperTidy's own, with no dependency (jsdiff stalls on large, very different documents); the summary page uses M8's text writing (D-038)                                                                                                      |
| M16 Structure         | W     | `loadOutline`, PDFObject (/Outlines edited directly), `getEmbeddedFiles`, `insertEmbeddedFile`, `deleteEmbeddedFile`, `countLayers`/`getLayerName`/`isLayerVisible`/`setLayerVisible`, `toPixmap(…, usage)`, `getLabel` | Bookmark moves relink /Outlines objects (the iterator drops colour, style and actions); filespecs built by hand; layer names, order and print settings read from /OCProperties (D-039) |
| M17 Print             | W     | `DocumentWriter(buf, "svg", "text=path")`, `runPageContents`, `PDFAnnotation.run`/`getFlags`, a JS `Device` (gray), `toPixmap`/`DrawDevice` for pictures                                                                                                        | Pages as vector SVG laid out on paper-sized sheets and printed from a hidden window with `webContents.print`; print flags, layers and grayscale by PaperTidy (D-040)                                                                                                                                                     |
| M18 Batch/CLI         | N     | All of the above, run in plain Node (`mupdf` runs in Node)                                                                                                                                                                                                      | The engine must avoid Worker-only APIs (OffscreenCanvas, `createImageBitmap`), or put them behind an adapter                                                                                                                                                                                                         |
| M19 UX polish         | N/A   |                                                                                                                                                                                                                                                                 |                                                                                                                                                                                                                                                                                                                      |
| M20 Packaging         | W     |                                                                                                                                                                                                                                                                 | Ship WASM, the tesseract core and traineddata, and fonts as resources. Verify the paths in packaged builds.                                                                                                                                                                                                          |
| X1 Edit text          | W     | `Font.encodeCharacter` (glyph availability), Redact plus new text (fallback)                                                                                                                                                                                    | Needs our content-stream tokenizer and rewriter                                                                                                                                                                                                                                                                      |
| X2 PDF to DOCX        | L     |                                                                                                                                                                                                                                                                 | Options to evaluate: a custom MuPDF WASM build with `extract` enabled, a native `mutool convert -F docx` sidecar, LibreOffice, or a hand-built simple DOCX                                                                                                                                                           |

**Amendments from the M0 spikes:**

- **Widgets:** `createAnnotation('Widget')` is supported, which makes M6 Part B easier than first assessed.
- **Search:** case-sensitive by default. The `ignore-case`, `regexp` and `ignore-diacritics` options work (S10). PaperTidy's `Engine.searchPages` defaults to case-insensitive.
- **`setPageBox(box, rect)`:** takes the rect in MuPDF page space (rotated, y down), not PDF user space (S7). To set raw boxes, write `/CropBox` through PDFObject.
- **Redaction:** `REDACT_IMAGE_PIXELS` removes only the covered pixels of a partially covered image; the rest of the image is untouched. `REDACT_LINE_ART_REMOVE_IF_COVERED` removes fully covered paths. Text and hidden text are gone from both extraction and the decompressed bytes (S4).
- **Appearance streams:** all 13 annotation types MuPDF creates get `/AP /N` from `update()` and render (S3).
- **Rendering cost:** dominated by anti-aliased rasterization, not parsing. Display lists don't speed up re-renders of vector-heavy pages (S2, D-011).

**Known quirks in `mupdf@1.28.1`:**

- `Document.PERMISSION_EDIT` is `"eedit"` at runtime, a typo. Use the string literal `"edit"`, which the `DocumentPermission` type allows.
- `PDFAnnotation.INTENT` contains `"PloyLine"`, a typo.
- `DisplayList.toStructuredText`, `Page.search` and others type their options as `any`, so wrap them in our own typed option builders.
- The default WASM heap ceiling is 2 GiB per instance.
- Single-threaded: one long synchronous call blocks every other request queued on that worker.
- **`PDFObject.put(key, "text")` writes a PDF *Name* (`/text`), not a String.** Use `doc.newString()` for strings: field names and values, `/DA`, `/Opt`, `/CA`. See `toPdfValue` in `scripts/fixtures/builders.ts`.
- **`needsPassword()` is false for owner-restricted files** (empty user password). Detect encryption with `getMetaData('encryption')`, which returns `"None"` or e.g. `"Standard V5 R6 256-bit AES"`.
- **A locked document still lets `loadPage()` through** (with garbage content), so the engine gates on authentication itself.
- **`Pixmap.getPixels()` is a view into the WASM heap,** valid only until the pixmap is freed. Copy it first.
- **`abandonOperation()` rolls back the PDF objects but leaves MuPDF's cached page stale** (its annotation list still shows the abandoned annotation). Cancel with `endOperation()` + `undo()`, which re-syncs.
- **Markup annotations (Highlight etc.) have no Rect:** `getRect()` throws. Use `getBounds()`.
- **`OutlineIterator.insert()` adds the item *before* the iterator's position** and leaves the iterator where it was.
- **`PDFAnnotation.setRect()` discards a hand-made appearance** (it marks the annotation for a new MuPDF appearance). To move an annotation and keep its look, edit `/Rect` and the point arrays in PDF user space instead (S12).
- **Free text has no interior colour:** `setInteriorColor` throws; `/C` is its background, and MuPDF strokes the border in the text colour (S11).
- **`Pixmap.clear(value)` sets alpha to opaque** as well as the colour.
- **Deleting annotations while looping over one `getAnnotations()` result skips some** (deleting changes the page's list, and pop-ups go with their parent). Delete one at a time, re-reading the list.
- **After an `'incremental'` `saveToBuffer`, a second incremental save is corrupt:** it appends to the original bytes, but its trailer `/Prev` points at the earlier output's xref, so readers have to repair it. The engine saves incrementally only until the first incremental save after opening, then uses full saves (`EditTrack.savedIncrementally`, M3 spike). Full saves (`garbage=1`) leave later incremental saves correct.
- **`garbage=compact` (and `deduplicate`) renumber objects in the open document,** so journal undo past that save silently does nothing. Full saves use `garbage=1,compress`. Compaction is a destructive job (M12).
- **A rotation matrix by 90° from MuPDF carries float noise**, so a computed bbox is 792.0000001 wide. `shared/geometry.ts` uses exact matrices plus an epsilon in `renderBox`.
- **MuPDF reports repair warnings through `setLog`.** Workers route warnings to nowhere and errors to `console.warn`.
- **Links whose action is JavaScript are not returned by `Page.getLinks()` at all** (M1, links fixture). There's nothing to click, so nothing can run.
- **`loadOutline()` reports `open: false` for entries written with `open: true`** through `OutlineIterator.insert`, so the outline starts collapsed.
- **Tiles rendered with a clipped pixmap differ slightly from the same region of a full render** (~1 % of pixels by a few levels, from anti-aliasing); alignment is exact (M1 engine test). Faint seams are possible but weren't visible at 800 %.
- **`rearrangePages()` rebuilds the catalog** (M5, S22b). It keeps only `/Type`, `/Pages`, `/Outlines` and a new direct `/Names` that has only `/Dests`. It drops `/AcroForm`, `/PageLabels`, `/Lang` and every other entry, plus other name trees such as `/EmbeddedFiles`. Copy the catalog entries and name trees before the call and put back whatever is missing, in the same journal operation.
- **Undoing a `rearrangePages()` loses `/Root/Names`** (it comes back null, so named destinations stop resolving), even after a plain reorder. Touching the catalog first in the same operation (`root.put('Names', root.get('Names'))`) makes the journal keep it (S17d).
- **Reading the outline after a deleting `rearrangePages()` adds a journal step of MuPDF's own,** "Repair outline nodes", so the next Undo undoes the repair instead. Call `loadOutline()` inside the same operation, before `endOperation()` (S17d).
- **`rearrangePages()` with a repeated index puts the same page object in the tree twice;** a duplicate needs its own page dictionary and annotation copies (S17).
- **`deletePage()` leaves links and bookmarks to the deleted page pointing at whatever page now has its number.** Delete through `rearrangePages()`: it removes links to deleted pages, removes bookmarks without children that point there, and keeps parent bookmarks with no destination (S17).
- **`graftPage()` copies only the page's content keys:** no `/Annots`, so annotations, links and form fields are lost. Copy them separately with the same graft map, after removing `/P` in the private source copy, so the source page isn't pulled in too (S18).
- **Named destinations:** while an old-style `/Root/Dests` dictionary exists, MuPDF looks names up only there, not in the `/Names` tree. It finds a Name-typed `/Dest` (`/sec6`) only in `/Dests`, and a string `/Dest` only in the tree. `rearrangePages` drops links and bookmarks whose names it can't resolve, so the engine moves `/Dests` into the tree first and turns Name destinations into strings (M5).
- **`insertEmbeddedFile()` rewrites `/Names`,** dropping a `/Dests` tree added before it (found building the organizer fixture).
- **`PDFObject.Null.get(...)` throws** (it has no document). Check `isDictionary()` before reading a key of something that may be missing.
- **Form values (M6):** `setTextValue` ignores `/MaxLen` and read-only fields, so the engine enforces both. `getValue()` returns "" for a multi-select list (its `/V` is an array): read `/V` directly.
- **List box appearances never show the selection** (MuPDF draws the options with no highlight), and writing `/V` through PDFObject doesn't make `update()` rebuild anything (it returns false). PaperTidy draws the selection itself (S25).
- **`resetForm(emptyArray, true)` resets nothing;** pass all fields with `exclude = false`, or null with `true` (S26b). Fields without `/DV` are cleared.
- **After `bake()`, a page loaded before still lists its widgets** (the stale page cache again).
- **No JavaScript in the WASM build:** `isJSSupported()` is false, so form scripts can't run (S27).
- **`setPageBox()` takes MuPDF page space** (as `getBounds` reports it: rotated, y down, origin at the crop box) and writes user space (S20).
- **Structured text expands ligatures by default, and splits the ligature glyph's box between the letters** ("ﬁ" becomes "f" + "i", side by side). `dehyphenate` joins every line-end hyphen and drops the line break, too blunt for copy, so PaperTidy applies its own rule (D-019).
- **Electron 44: `clipboard.writeText` returns a Promise.**
- **Chromium: `PointerEvent.detail` is always 0**, so double/triple-click counting is done by the viewer.
- **Free text layout (M7):** MuPDF draws free text from the box's top-left with no inset: the first baseline is 0.8 × size down, each line 1.2 × size, and the text is clipped to the box. Typewriter boxes are sized from this.
- **Setters such as `setColor`, `setOpacity` and `setRect` mark the appearance for rebuilding** (S12), so a later `update()` would redraw a hand-made stamp appearance as a plain stamp. Signatures are only ever changed by writing `/Rect`, `/AP` and `/FolioSig` directly.
- **Annotation text isn't in a page's structured text** (typewriter text included) until it is flattened.
- **Chromium reports `FontFace.family` with quotes** (`"PaperTidy Caveat"`).
- **`PDFPage.process()` doesn't exist in the WASM build:** content streams are parsed by PaperTidy (D-008).
- **`PDFDocument.subsetFonts()` subsets every embedded font in the document**, form fonts included, which later typing may need. Subset PaperTidy's fonts in a scratch document and graft them (S36). There is no `subset-fonts` save option.
- **Only the standard 14 fonts are built in** (with Latin, Greek and Cyrillic glyphs); no Noto, no CJK fallback. `Font` can't load woff2.
- **`PDFObject.get` on a missing (null) object throws** (seen again in M8 with links that have `/Dest` and no `/A`): check `isDictionary()` first.
- **Changes made directly to `/Annots` (or with `deleteLink` on a cached page) don't reach a page MuPDF has cached:** its link list stays stale, even through a new `loadPage`, while any page object is alive. An undo + redo right after the operation re-syncs (S37).
- **Signatures (M9):** MuPDF.js has no sign or verify API, and `validateChangeHistory()` returned 0 even after the page content was replaced (D-007).
- **`resetForm` clears signature fields** (removes the signature). PaperTidy never passes them to it.
- **`resetForm(list, true)` resets nothing with a non-empty list too** (S26b found it for an empty one). PaperTidy always lists the fields to reset, with `exclude = false`.
- **`applyRedactions` applies every Redact annotation on the page,** not just ones you made for the call. Code that redacts for its own purposes (X1's text replacement) must refuse while the page has the user's marks.
- **A font made with `new Font(name, bytes)` keeps `name` as its PostScript name** when embedded: PaperTidy's bundled fonts are written as `ABCDEF+noto-sans` (X1 found it in extracted text).
- **Redaction (M10):** `applyRedactions` removes link annotations under a mark but keeps notes and form fields, values included: PaperTidy removes those itself.
- **Text in a layer that is off** is in the structured text, but redaction leaves it alone: the hidden-layers option removes it.
- **Invisible text (`3 Tr`) is reported black** in the structured text, whatever its fill.
- **Off-page text needs `clip=no`** in the structured-text options (`mediabox-clip` is deprecated).
- **Exactly overlapping duplicate text is merged** in the structured text (fake-bold detection).
- **`new PDFDocument()` puts an `/Info` dictionary in the catalog** (not only the trailer): metadata removal deletes both.
- **`Page.search(needle, max)`** needs its second argument (`null` for no limit).
- **Text render mode (`Tr`) is graphics state: it outlasts `ET`** (found when a fixture went invisible after one `3 Tr` line).
- **`Matrix.rotate(q)` in a render matrix turns the image clockwise on screen** (device space is y down). A page lying on its side with its top to the left is upright after `rotate(90)`; one lying top-right needs `rotate(270)` (S56).
- **Images (M14):** MuPDF reads PNG, JPEG, JPEG 2000, TIFF, BMP and GIF, but not WebP ("unknown image file format"). It embeds JPEG and JPEG 2000 unchanged. It ignores EXIF orientation. It reports 96 dpi for an image that states no resolution.
- **`StructuredText.asHTML` writes positioned HTML** (absolute `top`/`left` per line), not reflowed text (M14).
- **Electron 44's clipboard is the W3C-style async API:** `read()` gives `ClipboardItem`s (`image/png` among their types), and there is no `readImage`/`writeImage`. `printToPDF` margins are in inches (no `marginType`) (M14).
- **`Pixmap.getPixels()` views and WASM growth** (M15): besides freeing (above), rendering another page can grow WASM memory and detach an earlier view, so take views after the last render. Using views rather than copies matters for many renders: copying each one made garbage collection the slowest part of a comparison (4× slower on 500 pages).
- **ToUnicode maps for embedded fonts write non-BMP targets as 5 hex digits** (`<10780>`), not UTF-16 surrogate pairs (M15, also in M8's output). pypdf skips those lines with a warning; text in the Basic Multilingual Plane, which is all PaperTidy writes, extracts normally.
- **`PDFObject.get()` on a PDF null object throws** (`Cannot read properties of null (reading '_fromPDFObjectKeep')`) (M16). Check `isNull()`/`isDictionary()` before going a level deeper (`engine/structure/layers.ts` `at()`).
- **Attachments** (M16, S73): `addEmbeddedFile` leaves a journal operation open (the next `getJournal()` or `undo()` throws "Can't undo/redo during an operation"), so PaperTidy builds the filespec and its `/EmbeddedFile` stream itself and calls `insertEmbeddedFile`. `getFilespecParams().size` is a pointer, not the size; read `/Params /Size`. `insertEmbeddedFile` and `deleteEmbeddedFile` are fine in an operation.
- **Layers** (M16, S72): MuPDF numbers layers in **reverse** `/OCGs` order. `setLayerVisible` changes renders but isn't journalled, doesn't make the document unsaved and isn't written by a save. `toPixmap(…, usage)` applies the configuration's `/AS` usage events (`View`, `Print`); `getLayerConfigUIInfo().text` is a pointer.
- **`OutlineIterator` delete-and-insert loses a bookmark's `/C`, `/F` and non-link actions** (M16, S71); moving `/Outlines` objects by relinking keeps them, and `loadOutline` reads the result.
- **Printing** (M17, S74):
  - **SVG:** the WASM has an SVG `DocumentWriter` (one page per output). `"text=path"` writes glyphs as outlines; images go in as base64 data URLs with line breaks. Widths are unitless (`width="612"`).
  - **Usage:** only `toPixmap` takes a usage (`"Print"`). `run`, `runPageContents`, `runPageAnnots` and `PDFAnnotation.run` always render as "View", so PaperTidy applies annotation print flags (`getFlags()`: Print 4, Hidden 2) itself.
  - **Layers:** an OCG's own `/Usage /View /ViewState OFF` hides it under View usage even when the configuration's `/AS` is gone; remove `/Usage` too. MuPDF reads the layer configuration when a document opens, so reopen after rewriting it.
  - **Colours:** gray rendered to RGB comes out a step off (`#4c4d4c`), from colour management.
- **Chromium printing** (Electron 44, S75): SVG images print as vector, and a sheet per CSS `@page` gives each sheet the paper's size. A CSS `filter: grayscale()` rasterizes the page in print output. `PrinterInfo` has no `isDefault` in the typings.
- **Electron 44 fetches its binary lazily** (M20 review): the first `require('electron')` downloads it, and there's no install script. A fresh install has no `dist/` until then, so anything that runs Electron goes through `require('electron')`. pnpm 11 asks about its build anyway: `allowBuilds: electron: false`.
- **Radix menus** (M21): a modal `ContextMenu` hides the rest of the page with `aria-hidden` while it stays focusable, which is serious for axe. PaperTidy's context menus are `modal={false}`.
- **SVG:** MuPDF's WASM build can't open SVG (`cannot find document handler for file type: 'image/svg+xml'`) (M20, S83).
- **Electron and Playwright** (M19):
  - **Synthetic key presses** (Playwright, which uses the DevTools protocol) reach the page but neither Electron's menu accelerators nor `before-input-event`. E2E tests run menu items with `MenuItem.click()` and check accelerators on the menu itself.
  - **`MenuItem.click`** is typed only as `Function`. Called with a window, it runs role items (Quit, Full Screen) as a real click does. A menu's `popup` callback can come before a click handler, so the recent-file menu waits briefly for a choice.
  - **AxeBuilder's default mode opens a new page,** which Electron doesn't support (`Target.createTarget: Not supported`). Use `setLegacyMode(true)`.
- **Node and tesseract.js** (M18, S76–S78):
  - **tesseract.js in Node** starts its worker with worker_threads from `workerPath`, a file, and loads the core named by SIMD support. Bundled, its non-LSTM cores have to be aliased to the LSTM ones, and each core's `.wasm` has to sit beside the worker.
  - **Models:** it reads `langPath` as a folder (`<lang>.traineddata.gz`). With `cacheMethod: 'none'` nothing is written.
  - **`@types/node` doesn't declare `WebAssembly`:** reach it through `globalThis` with a cast.
  - **tsx runs a `.ts` entry as CommonJS** when the package isn't `"type": "module"`, so top-level await fails there; wrap it in an async `main`.
- **`hasPermission('form')` reads only bit 9** of /P, although bit 6 (comments) allows filling forms too (ISO 32000-2, table 22). PaperTidy reports permissions from /P itself, and sets bit 9 whenever comments are allowed (M13).
- **With no `owner-password`, MuPDF writes an empty owner password,** and the empty password then opens the file as owner in readers that try it (pypdf did, M13). PaperTidy always writes one: the open password stands in when there is no permissions password.
- **`authenticatePassword` returns 2 for the user password and 4 for the owner password** (not 6), and 0 for a wrong one; a restricted file with no open password opens without one (`needsPassword()` false).
- **Garbage levels by name (M12):** `garbage=compact` is level 2 (renumbering only) and `garbage=deduplicate` is level 3 (merges duplicate objects, but not streams). Only `garbage=4` also merges identical streams such as duplicate images.
- **A stream `resolve()`d earlier loses its data when its document is saved with renumbering** (`garbage=2` and up), even after the object is destroyed: the object is written without its stream. `get()` through the indirect reference, `loadImage` and `readRawStream` are safe, and so is `garbage=1`. Found in M12, where it meant Sanitize (M10) and OCR Force redo (M11) had been emptying page images. Every renumbering job save now goes through `engine/core/output.ts › saveOutput`, which writes once without renumbering and garbage-collects that untouched copy.
- **`isStream()` and `readRawStream()` work only on the indirect reference;** the dictionary `resolve()` returns says `isStream()` false.
- **`resolve()` on a missing (null) object throws,** like `get()` (check `isNull()` first).
- **`Pixmap.asJPEG` writes RGB from a CMYK pixmap** (three components, whatever `invert_cmyk` says), so CMYK can't stay CMYK as a JPEG.
- **`PDFDocument.addImage` reuses the object for an image it has already added** (identical pixels): write a duplicate as a raw stream when you need two objects.
- **A widget's `update()` writes MuPDF's own appearance,** for a signature field with an embedded font (about 33 KB) that stays in the file even after PaperTidy replaces the appearance. New signature fields are made without it.

### D-004: One view worker per open document

- **Status:** Accepted (owner, 2026-10-18) · M0. The project guide's architecture section is updated during M0.
- **Context:** One MuPDF instance has a single-threaded, 2 GiB heap. If one `viewWorker` owns every document, a huge-image file can exhaust the heap or block every tab. That breaks rule 6 (other tabs stay alive) and rule 5.
- **Decision:** Compile `mupdf-wasm.wasm` once. Pass the `WebAssembly.Module` to each worker, which uses it through `instantiateWasm`, so a new worker costs little. Each document gets its own view worker, up to a cap; past the cap, documents share. A supervisor restarts a crashed worker and shows an error on that tab only. `jobWorker` stays as designed.
- **Alternatives:** A single `viewWorker`, as in the project guide today: simpler, but one bad file affects every tab.
- **Consequences:** Each worker costs roughly 10–40 MB of baseline memory. The project guide's architecture section changes if this is accepted.

### D-005: Use the MuPDF journal for in-document undo

- **Status:** Accepted · 2026-10-19 · M3 (owner approved at M3 planning; spike S9 passed, D-009).
- **Context:** A hand-written inverse for every command (annotations, page ops, form values, content) is a lot of code and a frequent source of bugs. MuPDF.js ships a journal: `enableJournal`, `beginOperation(label)`, `endOperation`, `undo` and `redo`.
- **Decision:** Keep the command bus and its labels, but implement each command's `do` as a journal operation, and `undo`/`redo` as journal undo/redo. Destructive ops that replace the document bytes keep the snapshot approach.
- **Consequences:** Reloading bytes from `jobWorker` resets the journal, so the command stack must handle a document-replaced boundary. Dirty is "journal position ≠ position at the last save" (or forced dirty), so undoing back to the saved state makes the document clean. Undo history survives saves, which is why full saves avoid object-renumbering options (D-003 quirks). Engine core: `src/engine/edit.ts`; tests: `tests/engine/edit.test.ts`.

### D-006: Cut linearize ("fast web view")

- **Status:** Accepted · 2026-10-28 · M12 (owner's answer 1 to the M12 plan)
- **Context:** MuPDF removed linearized output. PaperTidy is offline-only, so fast web view has no benefit.
- **Decision:** Remove the linearize item from M12. Keep reporting "linearized: yes/no" in M13 properties.
- **Alternatives:** Optional qpdf (Apache-2.0) `--linearize`, detected at runtime.

### D-007: Signature approach

- **Status:** Accepted · 2026-10-23 · M9 slice 1 (owner's approval of the M9 plan; spikes S41–S46)
- **Context:** MuPDF.js 1.28.1 has no sign or verify API. It has only `countVersions()` and `validateChangeHistory()`, and the latter returned 0 for every file in the M9 probe, including one whose page content was replaced after signing, so it can't detect changes. `@signpdf/signpdf` 3.3.0 can't find MuPDF's placeholder: it expects `/ByteRange [` with a space, and MuPDF writes `/ByteRange[0/**********…]`.
- **Decision:**
  - **Prepare (engine, `engine/signing/sign-fields.ts`):**
    - Runs on a document opened from the bytes to sign. MuPDF creates the field (or fills an existing empty one), the widget, PaperTidy's own appearance and the `/Sig` dictionary.
    - `/ByteRange` is `[0` and three names of ten asterisks; `/Contents` is 16 KiB of zeros as a hex string. `/SigFlags 3` is set.
    - The document is saved incrementally: the first incremental save after opening, the one D-003 says MuPDF gets right.
  - **Splice (`shared/signing/digital-signatures.ts`, pure):**
    - Finds the last placeholder and writes the byte range in place, padded with spaces inside the brackets.
    - The CMS goes into `/Contents` as zero-padded hex. Nothing moves, so the xref stays right.
  - **CMS (main, `main/services/signing.ts`):** `@signpdf/signer-p12` with `node-forge` makes a detached CMS (SHA-256, signed attributes contentType, signingTime and messageDigest), with every certificate of the `.p12`. Private keys and passphrases stay in main.
  - **Verify (engine worker):**
    - `pkijs` with WebCrypto checks integrity and the chain.
    - This changes the plan's `main/verify.ts`: the worker already holds the file, so the bytes aren't copied to main.
    - The trust roots (Node's `tls.rootCertificates`, the Mozilla list, offline) come from main.
  - **Changes after signing (PaperTidy's own):**
    - Finds the objects that later updates write: `N G obj` in the bytes after the signed revision, plus the contents of any object streams there.
    - Compares each with the same object in the signed revision, which MuPDF opens from the prefix.
    - Classifies the changed ones by role: page content, annotations, form fields, signatures, pages, other (S44).
  - **Keys:** RSA only, since forge can't read EC keys; EC IDs are refused with a message (S45). New IDs are RSA-2048 from Node's `crypto.generateKeyPair`, with a self-signed certificate (document-signing EKU) in an AES-256 `.p12`.
- **Proven:**
  - S41: signing and verifying, a changed byte fails, no repair on reopen.
  - S41b: a source with an xref stream and object streams.
  - S42: the visible box (text, M7 strokes, a `/Rotate 90` page) and signing an existing empty field.
  - S43: an incremental save after signing keeps the signature, but a second save in the same session is a full rewrite and breaks it. Slice 5 reloads from the written bytes. Two signatures both verify.
  - S44: object-level change detection.
  - S45: PaperTidy, OpenSSL 3 default and `-legacy` `.p12` files sign. EC, certificate-only, wrong passphrase and junk are refused.
  - S46: a chain to a given root verifies. Node has 146 roots, and self-signed certificates don't chain to them.
- **Alternatives:**
  - A native `mutool` sidecar (per-OS binaries).
  - `@signpdf/placeholder-plain`, which is weak on xref streams.
  - `pkijs` for signing too (needed only for EC keys; deferred).
- **Consequences:** Every save of a signed document must be incremental, and destructive steps break signatures (D-032). The 16 KiB placeholder adds about 33 KB per signature; a signed one-page document is about 36 KB. New signature fields are made without MuPDF's own appearance (D-003). Verified independently: OpenSSL accepts PaperTidy's signatures over the byte range (M9 evidence).

### D-008: Shared content-stream toolkit

- **Status:** Accepted · 2026-10-22 · M8 slice 1 (owner's approval of the M8 plan)
- **Context:** `PDFPage.process` is unavailable in WASM. M8 (image delete/replace, added text), M10 sanitize (hidden text, layers), M11 (OCR text layer), M5 (N-up/resize) and X1 all need to read or write content streams.
- **Decision:** Build one `engine/content/` module before M8: a tokenizer, an operator model with a graphics-state tracker, a writer and a filter. Each feature reuses it.
- **Built** (`src/engine/content/`):
  - **`parse.ts`:** a tokenizer and parser into operations, each with its operands and byte range. It handles strings with escapes, hex strings, names with `#xx`, arrays, dictionaries and comments. Inline images end at their known length when unfiltered, since their data may contain "EI", and at the first whitespace-delimited EI when filtered. It throws `ContentSyntaxError` rather than guessing.
  - **`write.ts`:** exact operand text, and `spliceOperations`, so untouched operations keep their original bytes.
  - **`gstate.ts`:** the CTM through q, Q and cm, plus marked content; matrix helpers, including `retarget` (the `cm` that redraws an operation with another CTM).
  - **`page-content.ts`:** a page's /Contents read as one buffer, so an operation may straddle streams. Changes go into new stream objects, never edited in place, since pages may share streams; a straddling change merges the streams. Resources are read inherited, and copied to the page before adding (`addResource`). `imagePlacements` lists top-level images (editable) and those inside forms (not).
  - **`filter.ts`:** marked-content sections, for removing PaperTidy's watermarks and other decorations.

### D-009: M0 spike results

- **Status:** Accepted · 2026-10-19 · M0
- **Evidence:** `tests/spikes/*.spike.test.ts` (Node) and `tests/e2e/spikes.spec.ts` (built and packaged app). Numbers are in `tests/fixtures/generated/spikes/spike-results-*.json`. Measured on the Windows 11 dev machine, `devicePixelRatio` 1, so 2× is simulated with scale 2.

| Spike | Result | Numbers / notes |
|---|---|---|
| S1 WASM in a Worker, dev + packaged | **Pass** (Windows) | Packaged `PaperTidy.exe` passes all 33 E2E tests. WASM is served from `papertidy://app` inside app.asar, compiled once and instantiated per worker. CSP is `script-src 'self' 'wasm-unsafe-eval'`. macOS and Linux are configured but not built yet. |
| S2 HiDPI render speed | **Partial** | Text page at 2×: median 9–10 ms (target ≤ 60). First page of the 1500-page file visible about 150 ms after choosing it (target < 1 s). Dense vector page at 2×: median **~300 ms (target ≤ 250: missed)**, ~135 ms at 0.5×. See D-011. |
| S3 Annotation appearance streams | **Pass** | 13 types: Highlight, Underline, StrikeOut, Squiggly, Ink, Square, Circle, Line, PolyLine, Polygon, FreeText, Text, Stamp. Output `spikes/s3-annotations.pdf` is waiting for the owner's interop check. |
| S4 Redaction apply | **Pass** | Text and hidden text gone from extraction and the decompressed bytes. Covered vector box removed. Half-covered image: covered pixels gone, the other half byte-identical. |
| S5 Incremental save | **Pass** | Output starts with the original bytes unchanged; `countVersions` +1; stacks a second revision. Repaired files report `canBeSavedIncrementally() = false`. `incremental` + `garbage` throws. |
| S6 Encryption | **Pass** | AES-256 with user/owner passwords. Permission bits honoured for the user and all granted for the owner. `encrypt=none` removes it. Changing encryption can't be incremental. Output `spikes/s6-encrypted-user-open-me.pdf` is for the interop check. |
| S7 Coordinate spaces | **Pass** | See "Coordinate spaces" below. |
| S8 Memory / crash containment | **Pass** | 8000×8000 image page renders in ~450 ms. Exhausting one worker's heap returns `OUT_OF_MEMORY`; that worker is recycled and only its tab errors; it reopens on a fresh worker. |
| S9 Journal undo/redo | **Pass, with a quirk** | Undo/redo of add-annotation, page `/Rotate` and `rearrangePages`. Saving mid-history is valid. Use end + undo instead of `abandonOperation` (stale page cache). Supports D-005. |
| S10 Responsive search | **Pass** | 1500-page search ≈ 1.9 ms/page. With 25-page chunks (~60 ms each), render latency during a search: p95 ~40 ms; cancel takes effect in ~10–30 ms. |
| S11 Free-text appearance (M4) | **Pass, with a limit** | MuPDF draws font (Helv/TiRo/Cour), size, text colour, `/C` as the background and the border at `/BS` width, but the border is always in the text colour. On a `/Rotate 90` page the text stays upright. Free text has no `/IC` (MuPDF throws). |
| S12 Moving foreign annotations (M4) | **Pass** | Editing `/Rect` (and the point arrays) directly, in PDF user space and without `update()`, keeps a foreign appearance through rendering, save and undo. `setRect` marks the appearance stale and MuPDF redraws its own. |
| S13 Flatten selected (M4) | **Pass** | Detach the other annotations from `/Annots`, `bake(true, false)`, reattach: only the chosen one ends up in the page contents. |
| S14 Notes, pop-ups, replies (M4) | **Pass** | `setPopup` adds a `/Popup` annotation (`getAnnotations` skips pop-ups). A reply with `/IRT` (and `/RT /R`, the same rect) survives save and reopen. |
| S15 Stamps (M4) | **Pass** | All 14 standard stamp names render. A PNG image stamp keeps its transparency (note: `Pixmap.clear()` makes pixels opaque, so build test images pixel by pixel). |
| S16 Annotation listing and ids (M4) | **Pass** | 1500 pages with 300 annotations: 6 ms via `/Annots` objects, 88 ms loading every page. Object numbers are stable through undo, redo, incremental and full (`garbage=1`) saves. |
| S17 Reorder, delete, duplicate (M5) | **Pass, with workarounds** | `rearrangePages` keeps links and bookmarks right after a reorder (they point at page objects). Deleting through it removes links (including named-destination links) to deleted pages and bookmark leaves pointing there; parents stay without a target. A repeated index shares one page object, so duplicate copies the page. `deletePage` leaves dangling links. Undo needs the catalog touched first, and `loadOutline` inside the operation (D-003). |
| S18 Insert pages from another PDF (M5) | **Pass, with our own annotation copy** | `newGraftMap().graftPage` works in a journal operation and undoes cleanly; inherited `/Rotate` and boxes come along. It copies no annotations. Copying `/Annots` ourselves through the same graft map (after removing `/P` in the private source) keeps every annotation type and form widgets (top-level fields go into `/AcroForm /Fields`). Links into copied pages are re-pointed; others are dropped. The saved file has only the inserted pages. |
| S19 Form XObject wrapping (M5) | **Pass** | A page's joined content streams become a Form XObject (`/BBox` = crop box, the page's resources), drawn with `q s 0 0 s tx ty cm /PaperTidyPage Do Q`. Resize Letter to A4: text lands within 1 pt of the computed spot, survives save, and undoes. A 2-up sheet from baked pages renders with the annotations; the output is written for the interop check (`m5-spike-resized.pdf`, `m5-spike-2up.pdf`). |
| S20 Crop box (M5) | **Pass** | `setPageBox('CropBox')` takes page space (as `getBounds` reports it) on rotated pages, existing crop boxes and an offset MediaBox; it writes user space and undoes. |
| S21 Auto-crop bounds (M5) | **Pixels chosen** | A device collecting path, text and image bounds counts a full-page white background as content (gives the whole page); scanning a 0.5× grey render for non-white pixels finds the visible ink. Both take ~3–4 ms per page and agree within 2 pt on normal pages. |
| S22 Page labels (M5) | **Pass, with a quirk** | `setPageLabels`/`deletePageLabels` write `/PageLabels` (roman, decimal with a prefix, prefix only) and `Page.getLabel` reads them; undo works. `rearrangePages` drops them (S22b), so page operations put the catalog back. |
| S23 Organizer speed (M5) | **Pass on 500 pages** | Reorder or delete through the full recipe (touch catalog, `rearrangePages`, `loadOutline`): 30–40 ms on 500 pages, 235–310 ms on 1500. Undo and redo: 0.1 ms. Page sizes for all pages: 1–4 ms. |
| S24 Filling fields (M6) | **Pass, with checks of our own** | `setTextValue`, `setChoiceValue` and `toggle` in journal operations; `update()` rebuilds the appearance (the page shows the value), undo restores value and appearance, and values survive save and reopen. Radio groups set the parent's `/V` and each kid's `/AS`; custom on-values (`/Subscribed`) and editable combos with free text work. MuPDF enforces neither `/MaxLen` nor read-only (D-003). |
| S25 Multi-select list box (M6) | **Fallback: our own appearance** | Writing `/V` (array) and `/I` works for the value, but MuPDF's list box appearance never highlights selected options, single or multiple. PaperTidy draws the selection into the appearance itself. |
| S26 Reset and flatten (M6) | **Pass** | `resetForm(allFields, false)` clears fields without `/DV` (S26b); undo works. `bake(false, true)` flattens fields only: no widgets left, `/AcroForm` removed, the page looks the same within anti-aliasing. |
| S27 Form JavaScript (M6) | **Pass** | `isJSSupported()` is false in the WASM build: scripts (keystroke, format, validate, calculate, document-level, OpenAction) never run, so values are stored as typed. |
| S28 XFA (M6) | **Pass** | Detection: `/AcroForm /XFA`; pure XFA has no `/Fields` (and `/NeedsRendering`). Removing `/XFA` from a hybrid in the same journal step as a value change undoes cleanly. |
| S29 Creating fields (M6) | **Pass** | `createAnnotation('Widget')`, field keys through PDFObject, `/AcroForm /Fields` and `/DR`, then `update()`: text, check box (with `/Yes` and `/Off` appearances, toggles), combo and signature fields render and survive saving. |
| S30 Signature stamps with our own appearance (M7) | **Pass** | A Stamp with `/AP /N` set to our form XObject (vector strokes, or an image XObject from `doc.addImage` with its alpha kept) renders, survives incremental and full saves, and keeps that exact stream after `moveAnnotations` and `resizeAnnotation` (which change `/Rect` only). Rotation through the form's `/Matrix` with `/Rect` set to the rotated box renders rotated. MuPDF never rebuilt the appearance. |
| S31 Flatten only signature stamps (M7) | **Pass** | In one journal operation: on every page, leave only the annotations marked `/FolioSig` in `/Annots`, `bake(true, false)`, then put the others back. The other annotations (including other stamps) stay live; the signature is page content; one `undo()` restores it. |
| S32 `safeStorage` (M7) | **Pass** (Windows, built and packaged app) | `isEncryptionAvailable()` is true, `encryptString`/`decryptString` round-trip, and the sealed bytes don't contain the text. Linux may report it unavailable; the library then stores plain files and says so in Preferences (owner's choice). |
| S33 Bundled handwriting fonts (M7) | **Pass** (Windows, built and packaged app) | `@fontsource` woff2 files imported with `?url` are emitted to `out/renderer/assets`, load through `FontFace` under `font-src 'self'` with no CSP errors, and draw a name to a 4× PNG on a canvas; each font gives a different width (no fallback). |
| S34 White-background removal (M7) | **Pass** | `shared/signing/remove-white.ts`: the paper colour and noise are measured from the border (median and MAD); paper within max(threshold, 3× noise) becomes transparent, with a linear feather; the soft edge takes the solid ink's colour (no white fringe). Synthetic noisy, shaded off-white photo: under 0.2 % of paper left, the stroke fully opaque. The feathered alpha isn't the true coverage, so taking the paper out of edge colours with it left a pale fringe; the ink colour is used instead. |
| S35 Content round trip (M8) | **Pass** | Every page of 25 fixtures (up to 6 pages each; 2 of the 500- and 1500-page files), parsed and written back from the model alone: pixel-identical renders. |
| S36 Fonts (M8) | **Pass** | `addSimpleFont` with a standard-14 font: a Type1 WinAnsi font with nothing embedded; "Café crème" extracts. Noto Sans (629 KB TTF) embedded with `addFont` (Type0, Identity-H, ToUnicode) in a scratch document, `subsetFonts()` there, then `graftObject` into the real one: 26 KB file, "Grüße Ж Ωμέγα" extracts and searches. Built-in fonts are only the standard 14; woff2 doesn't load. |
| S37 Links (M8) | **Pass, with a quirk** | `createLink`/`deleteLink` misbehave on a cached page (a delete left `/Annots` unchanged, so the step was empty and undo undid the one before). Links are written to `/Annots` directly (`/GoTo` with `/XYZ`, `/URI`, `/BS /W 0`, `/F 4`), each change one journal step followed by undo + redo, which makes MuPDF's cached pages pick it up. Add, edit, delete and undo all verified. |
| S38 Watermark layer (M8) | **Pass** | A Form XObject with `/OC` → an OCG with `/Usage /PageElement /Watermark`, drawn inside `/Artifact <</Type /Pagination /Subtype /Watermark>>` marked content: renders, hides with `setLayerVisible`, and removing its marked section (after merging the page's streams into one, as another program might) leaves the page pixel-identical. `m8-spike-watermark.pdf` is for the owner: does Acrobat list it as a watermark? |
| S39 System fonts (M8) | **Pass** (Windows: unit test, built and packaged app) | `main/services/font-catalog.ts` reads names, weight, italic and the embedding licence (OS/2 fsType) from TrueType, OpenType/CFF and collections with partial reads: 372 faces in about 0.1–0.4 s on the dev machine, 23 in collections, 1 not embeddable. Main lists them over IPC and reads only files from its own scan. |
| S40 Editing existing images (M8) | **Pass** | On `content-edit.pdf`: move and resize by wrapping the `Do` in `q X cm … Q` (X = `retarget`), delete by dropping it, replace an inline image with a new XObject, all in one journal step that undoes to a pixel-identical page. The image inside a form and the shared resources are untouched. |

### D-010: Search runs in 25-page chunks driven by the renderer

- **Status:** Accepted · 2026-10-19 · M0 (used by M2)
- **Context:** A MuPDF call can't be interrupted, and a worker serves one call at a time.
- **Decision:** `Engine.searchPages(docId, needle, from, to)` searches a page range. The renderer asks for 25 pages at a time, interleaves renders, and cancels by not asking for the next chunk. Results stream to the UI per chunk.
- **Consequences:** A worst-case page (huge text) can still make one chunk slow; M2 can adapt the chunk size to the measured per-page time.

### D-011: Progressive rendering and stuck-render handling (for M1)

- **Status:** Implemented in M1 (2026-10-19): `viewer/core/jobs.ts`, `viewer/core/scheduler.ts`; 4 s deadline. M3 must revisit the worker restart once documents can have unsaved edits.
- **Context:** S2 missed its 250 ms target on a dense vector page (~300 ms at 2×). The `vectorPathological` fixture (30k page-spanning curves) takes ~33 s. Neither a render nor its cookie can be aborted from MuPDF.js.
- **Decision (for M1):**
  - Render a low-res pass (≤ 0.5×) first, then the sharp pass.
  - Cache rendered pages (LRU) and prefetch neighbours.
  - Tile at high zoom so each render is bounded.
  - If a render exceeds a deadline (e.g. 3 s), terminate that document's worker and reopen it from the bytes the renderer holds, skipping the slow page, so the tab stays usable.
- **Alternatives:** A custom MuPDF WASM build that exposes `fz_cookie` abort. That's possible later, but means maintaining our own build.

### D-012: Test hooks behind a command-line flag

- **Status:** Accepted · 2026-10-19 · M0
- **Decision:** `--papertidy-test-hooks` (main → `additionalArguments` → preload → `window.papertidy.testHooks`) installs `window.__papertidyTest`: engine probes, worker stats and an out-of-memory trigger. E2E tests always pass the flag; normal launches never do.
- **Consequences:** The hooks are compiled into the packaged app, so E2E tests the real artifact. Revisit in M20: strip them from release builds, or keep them (they're local-only and opt-in).
- **M20:** kept in release builds (D-043). The packaged E2E and smoke tests need them, and they need the command-line flag, which only a local launch can pass.

### D-013: Renderer reads files only through main-issued grants

- **Status:** Accepted · 2026-10-19 · M0
- **Decision:** The renderer never sends arbitrary paths. Main hands out `FileHandle` ids from:
  - dialogs
  - the command line, a second instance, `open-file`
  - the recent list (path must be in it)
  - drag-drop (absolute `.pdf` file paths only)

  `files:read`/`files:save` take an id. IPC senders must be the app origin.
- **Consequences:** A compromised renderer could still read any `.pdf` by forging a drop, which is accepted. Arbitrary non-PDF files are unreachable.
- **M21:** Merge accepts images and Office documents through its file dialog (main grants them), but dropped files still have to be PDFs. Widening drops would let a forged drop read any document.

### D-014: Viewer architecture

- **Status:** Accepted · 2026-10-19 · M1
- **Decision:**
  - **One canvas:** a viewport-sized canvas is repainted each frame from cached `ImageBitmap`s, snapped to whole device pixels so text stays crisp at any devicePixelRatio. A transparent scroller above it provides scrollbars and hosts per-page DOM overlays (links now; text selection in M2).
  - **Layout:** pure math in `viewer/core/layout.ts` (no DOM, unit-tested). 100 % zoom = physical size (1 pt = 4/3 CSS px), as in Acrobat.
  - **Rendering:** only visible pages (plus one screen of prefetch) are requested. Order: low-res pass for pages with nothing cached, then sharp; tiles of 1024 px above 16 MP.
  - **One shared scheduler and cache** for all tabs (global memory budget). Clients (page view, thumbnails, presentation) post their wants separately; the scheduler merges them by priority.
  - **Zoom anchoring** starts from the last scroll position recorded by scroll events and programmatic scrolls. The browser clamps `scrollLeft/Top` when content shrinks, before React effects run.
  - **Pinch / Ctrl+wheel:** each event zooms immediately (stretched bitmaps); sharp renders wait until the gesture is idle for 150 ms.
- **Alternatives:** a canvas per page: simpler overlays, but page-sized canvases at high zoom cost GPU memory and make tiling awkward.
- **Evidence:**
  - 1500-page fling: p95 frame ~18 ms, no long tasks; ~810 MB for the whole app (built and packaged).
  - Zoom anchoring tests.
  - Tiles at 1600 %.

### D-015: External links

- **Status:** Accepted · 2026-10-19 · M1
- **Decision:**
  - Only `http:`, `https:` and `mailto:` URLs open, and only after an "Open this link?" confirmation.
  - The check (`openableExternalUrl`, `src/shared/constants.ts`) runs in the renderer and again in main before `shell.openExternal`.
  - It also rejects control characters, empty hosts and over-long URLs.
  - Internal targets jump with view history; broken targets show a message.

### D-016: Remembered view per file

- **Status:** Accepted · 2026-10-19 · M1
- **Decision:**
  - Page, zoom, zoom mode, layout mode and cover option are stored per file path in `userData/view-state.json`: newest 500 files, written atomically, validated in main.
  - Saved 800 ms after the reader stops moving, when a tab closes, and on window unload (best effort).
  - View rotation is not remembered: it's a temporary reading aid.

### D-017: Keyboard and menu shortcuts (M1)

- **Status:** Accepted · 2026-10-19 · M1
- **Decision:** Acrobat-style:
  - **Zoom:** Ctrl+= / Ctrl+- zoom in and out; Ctrl+0 fit page; Ctrl+1 actual size; Ctrl+2 fit width.
  - **View:** F4 sidebar; Ctrl+L presentation; Ctrl+Shift+N night reading; Alt+Left / Alt+Right previous / next view.
  - **In the page area:** Home/End, Page Up/Down, Space, and Left/Right turn pages when there's nothing to scroll sideways.
  - M19 makes shortcuts customizable.

### D-018: Search uses PaperTidy's matcher over the page text model

- **Status:** Accepted · 2026-10-19 · M2
- **Decision:**
  - Search, selection, copy and export share one character model: `Engine.pageText`, with lines in MuPDF reading order and one quad per UTF-16 unit.
  - Matching (`src/shared/text/text.ts`, `findMatches`) runs over the copy-joined text. It's case-insensitive by default with a whole-word option; query whitespace matches any whitespace (including line breaks); words split by an end-of-line hyphen are found.
  - Hits carry per-line quads, a start/end selection range and a context snippet.
- **Alternatives:** MuPDF `page.search` is ~1.9 ms/page vs ~2.5 ms/page here, but gives no whole-word matching, no snippets, and a different text model from copy.
- **Measured:**
  - Full 1500-page search ~3.8 s, run in adaptive chunks: start at 3 pages, aim for ~40 ms (D-010).
  - Render p95 during a ~100k-hit search: ~45–64 ms.
  - Hit counts match MuPDF's own search on the fixture.

### D-019: Copy text rules

- **Status:** Accepted · 2026-10-19 · M2
- **Decision** (`joinLines` / `selectionText` in `src/shared/text/text.ts`):
  - Lines are joined with `
`, trailing spaces trimmed; pages are separated by a blank line.
  - A line ending in a hyphen, followed by a line starting with a lowercase letter, is rejoined without the hyphen. Otherwise the hyphen and the line break stay. A soft hyphen at a line end is always dropped.
  - Leftover ligature characters (ﬀ ﬁ ﬂ ﬃ ﬄ ﬅ ﬆ) are decomposed.
  - Select All selects the current page (as the roadmap says).
- **Trade-off:** a real compound split across lines before a lowercase word ("well-" / "known") loses its hyphen. Acrobat makes the same trade.

### D-020: Copy goes through main

- **Status:** Accepted · 2026-10-19 · M2
- **Decision:**
  - Edit > Copy and Ctrl+C fire a DOM `copy` event. Unless focus is in a text field, the viewer cancels it and writes its own selection through `clipboard:writeText`.
  - The channel is async, so a multi-page selection can load page text first. It's capped at 50 M characters.
  - Edit > Select All selects the PDF page unless a text field is focused.
- **Alternatives:** DOM text spans (pdf.js style) were rejected: our hit-testing on MuPDF quads handles rotation exactly, and the copy rules stay in one place.

### D-021: Export Text writes only to user-chosen paths

- **Status:** Accepted · 2026-10-19 · M2
- **Decision:** `files:chooseTextPath` shows the save dialog and returns an opaque id; `files:writeTextTo(id, text)` writes there once, atomically. The renderer never names a path (consistent with D-013).

### D-022: Saving (M3)

- **Status:** Accepted · 2026-10-19 · M3
- **Decision:**
  - **Save (Ctrl+S)** asks the engine for bytes (incremental when MuPDF can, D-003), main writes them atomically with `.bak` per the setting (rule 1), and only then is the document marked clean (`markSaved`). It does nothing when nothing changed.
  - **Save As** and **Save a Copy** first pick a path (`files:chooseSavePath`, granted like D-013), then write a full rewrite. Save As switches the tab to the new file; Save a Copy leaves the tab, still unsaved. A target open in another tab is refused.
  - Saves run in the document's command queue, so no edit lands between serializing and writing.
- **Progress, no cancel:** saves taking over 200 ms show "Saving…", but a save can't be cancelled. Serializing is one MuPDF call, and the atomic write either completes or leaves the file untouched. A cancel button would suggest that stopping halfway is possible. This is a deliberate exception to rule 5's "cancellable"; revisit if saves of very large files turn out slow.
- **Restarting a worker** (D-011) only happens for documents with no unsaved changes, so it reopens the bytes on disk at the same version and cached renders stay valid. It loses undo history.

### D-023: Snapshots for destructive operations (M3)

- **Status:** Accepted · 2026-10-19 · M3
- **Context:** Redaction apply, OCR, compress and flatten (later modules) run in the job worker on the document's bytes. Their output replaces the document, so the MuPDF journal starts over.
- **Decision:**
  - `CommandBus.runDestructive` serializes the current state, stores it as a snapshot (main's `SnapshotStore`), runs the job (progress after 200 ms, Cancel terminates the job worker and changes nothing), stores the output as a second snapshot and reloads the document from it as a new version. The document is unsaved.
  - **Undo** past the journal's start restores the "before" snapshot. **Redo** restores the "after" one. Only the latest operation is undoable; history before it is gone (the user sees "Undo" disabled once it is undone). A new change after undoing drops the redo.
  - Restoring "before" is clean only if the file on disk still holds that content (the document was clean when the operation ran, with no save since).
  - Snapshots are files in `<temp>/papertidy-snapshots/<pid>/` (mode 600), readable only by ids main handed out. They are deleted when the document closes or a newer operation replaces them, all at quit, and folders of dead processes at the next start.
  - Each job gets its own job worker (`EngineHost.runJob`), so a crashing or out-of-memory job harms no open document.
- **Consequences:** A destructive operation costs two full copies on disk while its document is open. Tested with a test-only job (`testClearPage`, reachable only through the E2E hooks).

### D-024: Crash recovery (M3)

- **Status:** Accepted · 2026-10-19 · M3
- **Decision:**
  - Every `recoveryIntervalSec` (setting, default 30, valid 5–600), each document with unsaved changes that changed since the last tick is serialized (a full save, through its command queue) and written to `userData/recovery/<sha1(path)>.pdf` + `.json`. The JSON is written last and marks the entry complete. Encrypted documents stay encrypted.
  - Files over 200 MB are skipped, with a one-time notice ("Save often").
  - The entry goes when the document is clean again (saved, or undone back) or closed. A clean quit removes this run's entries. If a renderer died during the run, entries are kept even on a normal quit.
  - At the next start, entries from a run that didn't quit cleanly are offered in a dialog that requires a choice. **Restore** opens each one as an unsaved tab of its original file (Save writes back there); **Discard** deletes them.
- **Why full saves:** a full save leaves later incremental saves correct (M3 spike, D-003), so autosaving costs Ctrl+S nothing.

### D-025: External changes to open files (M3)

- **Status:** Accepted · 2026-10-19 · M3
- **Decision:**
  - Main's `FileWatcher` stats the files open in tabs every 3 s and when the window gains focus, and compares modification time and size. Each change is reported once. PaperTidy's own saves run inside `watcher.writing()`, so they're never reported. Polling rather than `fs.watch`: it behaves the same on every OS and on network drives, and atomic replaces by other apps don't confuse it.
  - **No unsaved changes:** a lasting notice with a **Reload** button.
  - **Unsaved changes:** a native dialog, Reload (lose them) or Keep PaperTidy's Version. Keeping means the next Save replaces the other program's changes (with `.bak` per the setting).
  - **Deleted or moved:** a notice; Save writes the file back.
  - Reloading replaces the document, clears undo history and snapshots, and leaves it clean.

### D-026: Per-page content versions (M4)

- **Status:** Accepted · 2026-10-21 · M4
- **Context:** With one version per document, every pen stroke would re-render every visible page and thumbnail, and the pages would flash blank in between.
- **Decision:**
  - The engine records what each journal step changed (`PageChange`: pages, and whether text moved) and reports it for edits, undo and redo.
  - The renderer keeps a content version per page (`pageVersions` over a `baseVersion`); render keys use the page's version.
  - Only the changed pages re-render. Their previous bitmap is drawn meanwhile if it still has the same shape (`RenderCache.staleFor`), and a newer render of a page evicts its older ones.
  - Text, links and search reload only when the change moves text (rotation, not annotations).
  - Document-wide changes (reload, snapshot restore, recovery) still refresh everything.
- **Consequences:** Commands must declare what they touch (`touches` in `edit.ts`). A step the engine has no record of counts as "everything".

### D-027: Annotations (M4)

- **Status:** Accepted · 2026-10-21 · M4
- **Model:** the engine reads annotations into `AnnotInfo`: geometry in page space, colours rounded from MuPDF's float32s, ids = PDF object numbers (stable through undo, redo and saves, S16). Links, form fields and pop-ups are not part of it. `editable` = a type PaperTidy creates and not locked; `deletable` = not locked (any type, owner's call); `movable` excludes text markup; `resizable` covers boxes, ink, polylines and stamps.
- **Commands** (all journal operations, D-005): `addAnnotations` (one or more, e.g. a highlight across a page break), `deleteAnnotations` (with replies and pop-ups), `moveAnnotations`, `resizeAnnotation`, `setLineEnds`, `eraseInk`, `addReply`, `setAnnotationContents`, `setAnnotationProps`, `importXfdf`. Each declares the pages it touches (D-026); none moves text.
- **Appearances (rule 2):** MuPDF builds them for new and changed annotations. Three changes keep an annotation's own appearance instead, by editing the PDF objects directly (S12): moving it, changing only its author, and changing a non-free-text annotation's text. Resizing or restyling another app's annotation rebuilds its appearance (accepted by the owner at planning). Stamps scale on resize.
- **Free text:** base-14 fonts only (Helvetica, Times, Courier). `/C` is the background, and the border is drawn in the text colour (MuPDF's appearance, S11).
- **Notes:** 16 pt icons (MuPDF's size), a standard `/Popup`, replies as notes with `/IRT` and `/RT /R` at the parent's spot (S14). PaperTidy shows its own pop-up panel.
- **Pointer routing:** capture-phase handlers on the page scroller run before text selection: the select tool (hit-testing per type, `shared/annot-geometry`), drawing tools, then text selection. Floating editors (pop-up, free-text editor) are marked `data-popup` and are not page clicks.
- **Properties panel:** opens with the Comment toolbar (so selecting never changes the layout or the fitted zoom). Sliders commit on release (one undo step), with no live preview of the pixels.
- **Tool defaults** (colour, width, fill, text font and size per tool) persist in settings, validated in main.
- **Custom stamps:** copies of PNG/JPEG files (checked by signature, at most 20 MB) in `userData/stamps`, referred to by id.
- **Flatten:** a destructive job (D-023). Selected flattening detaches everything else from `/Annots` on every page around `bake()` (S13). Form fields and links stay.
- **XFDF:** export and import in the engine on the raw dictionaries (user space). PaperTidy's own XML reader in `shared/util/xml.ts`, which allows no DTDs, no entity expansion, and limits size and depth. This avoided a dependency (owner's choice at planning). Not exchanged: file attachments, sounds, and the image of an image stamp (it arrives as a plain stamp).
- **Dependencies:** none added.

### D-028: Page organizer (M5)

- **Status:** Accepted · 2026-10-22 · M5
- **In-document operations are journal commands** (D-005), one undo step each:
  - `movePages`, `deletePages`, `duplicatePages`, `rotatePages`, `insertBlankPages`
  - `insertPagesFrom` (the source PDF's bytes ride in the command)
  - `cropPages`, `resizePages`, `setPageLabels`
- **`rearrangePages` is wrapped** (`engine/pages/pages.ts` `rearrange`), because of S17 and S22b:
  - touch the catalog first, so undo keeps `/Names`
  - move old-style `/Root/Dests` into the `/Names` tree, with Name destinations turned into strings
  - rearrange, then put back the catalog entries and name trees it dropped (`/AcroForm`, `/PageLabels`, `/Lang`, `/EmbeddedFiles`…)
  - when pages go:
    - prune form fields whose widgets left
    - drop the structure tree (as MuPDF does) and `/MarkInfo`
    - trim page-label ranges past the end
  - read the outline inside the operation, so MuPDF's "Repair outline nodes" step joins it
- **Deleting:**
  - Links to deleted pages are removed (MuPDF), and so are bookmarks without children that pointed there.
  - Parent bookmarks stay, without a target.
  - The next save after removing pages is a full one (`EditTrack.removedPages`), so the removed pages don't stay in the file's earlier revision.
- **Duplicate:**
  - The copy gets its own page dictionary; contents and resources are shared.
  - Annotations are copied, with `/Popup`, `/IRT` and `/Parent` re-pointed to the copies.
  - Copied widgets join the same field and show the same value; a merged field and widget is split into a field with two widgets.
- **Insert, extract, merge** (`insertFrom`): `graftPage`, plus our own copy of `/Annots`, because graftPage copies none (S18).
  - Each source annotation's `/P` is removed in the private source first.
  - Links into copied pages are re-pointed; other internal links are dropped.
  - Top-level fields join `/AcroForm`; a field whose name is taken becomes `name_2`.
  - A source page used twice gets its own annotation objects.
- **Viewer** (`PageChange.order`):
  - For each page after an operation, the order gives its old index (or -1 for a new page).
  - The render cache re-keys current bitmaps to their new page numbers, so a reorder shows at once without re-rendering. In-flight renders are dropped.
  - Text, links, search and the annotation lists reload. The organizer selection and the reader's page follow their pages.
  - Undo and redo use the inverse order. `structure` bumps reload the outline and labels.
- **New documents without a file** (extract, merge, interleave, N-up):
  - The tab has a stand-in handle (`new:<uuid>`), is unsaved from the start, and Save means Save As.
  - Crash recovery keeps it by its key and name, and restores it as a new document.
- **Jobs** (job worker, progress, Cancel): extract, split, merge, interleave, N-up, content bounds for auto-crop.
  - They read the document as it is now through `Engine.currentBytes`, a full save without garbage collection that changes nothing about how the document saves next.
- **Split output:** a folder chosen by the user (granted by id, like files). Main checks the names (plain `.pdf` names, distinct), asks once before replacing files, and writes each file atomically.
- **Geometry** (S19, S20):
  - **Crop** sets `/CropBox` in page space; Remove Crop deletes it, or sets it to the MediaBox if one is inherited.
  - **Auto-crop** uses the non-white pixels of a 0.5× grey render (S21).
  - **Resize** wraps the page as a Form XObject (clipped to its visible box, with its `/Group`), then scales it to fit and centres it. `/Rotate` stays. Annotation `/Rect` and point arrays get the same matrix, so their own appearances are kept (S12).
  - **N-up** bakes annotations into a private copy, wraps every page before grafting (a graft map sizes itself to the source's object count on first use), and places pages as shown: rotation applied with an explicit matrix.
- **Page labels:** read from `/PageLabels` directly (Kids too), checked against `Page.getLabel`; written flat through `setPageLabels`. Labels are positional: page operations keep the ranges where they are.
- **Dependencies:** none added.

### D-029: Forms (M6)

- **Status:** Accepted · 2026-10-22 · M6
- **Model** (`engine/forms/forms.ts`): `FieldInfo` per widget.
  - Ids are widget object numbers; names are full names.
  - Each widget carries its kind, value(s), default, options (label and export value), on-value, flags, font size, alignment, and the rect in page space.
  - Tab order: `/Tabs R` by rows, `C` by columns, otherwise `/Annots` order.
  - `formInfo` reports fields, scripts and XFA.
- **Filling:** journal commands (D-005), one undo step per committed field: `setFieldValue` and `toggleField`.
  - The engine enforces read-only fields, `/MaxLen` (counted in visible characters) and the field's choices (MuPDF enforces neither, D-003).
  - Every widget of the field gets `update()`, on every page it's on.
  - A radio button that is already on stays on.
- **Appearances (rule 2):** MuPDF builds them. List boxes get the selection highlight MuPDF doesn't draw, added to its appearance (S25). Filled files need no `NeedAppearances`.
- **JavaScript (rule 8):** never runs. The WASM build has no JavaScript engine (S27), and `disableJS()` is called anyway where available. The form bar says when a document has scripts; values are stored as typed (no formatting or calculations).
- **XFA:**
  - Pure XFA: a notice that PaperTidy can't show or fill it.
  - Hybrid: the AcroForm part is filled, and the first change removes `/XFA` in the same undo step (owner's choice at planning). Otherwise Acrobat would show the old XFA data (S28).
- **Push buttons:** only a ResetForm action runs. SubmitForm (rule 7), scripts and other actions never run; the button says so.
- **Reset:** `resetForm` with all fields (an empty list resets nothing, D-003); fields without `/DV` are cleared.
- **Flatten:** a destructive job (D-023), `bake(false, true)`. Annotations stay; the page is pixel-identical.
- **Form data:** JSON (PaperTidy's), FDF and XFDF, by full name, in `shared/document/form-data.ts`.
  - **FDF:** PaperTidy's own reader for PDF syntax (escapes, UTF-16, `#xx` names, Kids, references); the writer is ASCII only. Imports read bytes.
  - **XFDF:** reuses `shared/util/xml.ts`.
  - **Import:** one undo step, filling read-only fields too (it is the document's data). Names the form doesn't have are listed. A check box with one on-state takes "Yes" or "On".
- **Viewer:**
  - **Form layer:** in its own per-page slot, keyed by page only. The page slots are keyed by content version (D-026), and re-creating fields with them dropped the focus and keys typed meanwhile.
  - **Focus and drafts:** the focused field and the editor's draft live in the form store.
  - **Tab:** the tab order is loaded ahead, and the next editor is rendered within the key event (`flushSync`), so typing straight on lands in it.
  - **Field elements:** native controls (an editor over text fields, a select for dropdowns, button roles for check boxes and radio buttons). Text selection and annotation tools leave them alone; drawing tools draw over them.
- **Designer (Part B, owner's choice: now):** `addField`, `setFieldProps`, `deleteFields`, one undo step each (permission `edit`).
  - New fields get a grey border, Helvetica and ZapfDingbats in `/DR`, and MuPDF's appearances (S29).
  - Radio buttons are kids of a group field, with "Choice n" on-values.
  - Names are unique; full stops aren't allowed.
- **Dependencies:** none added.

### D-030: Fill & Sign (M7)

- **Status:** Accepted · 2026-10-22 · M7
- **Fill tools** (View > Fill & Sign; exclusive with the Comment toolbar). Each places with a click, and the tool stays for the next one.
  - **Text:** typewriter FreeText (`/IT /FreeTextTypeWriter`, no border, no background, Helvetica). The engine fits the box to the text on create, on edit and on size change (MuPDF's layout, D-003). The editor grows as you type, and a new text left empty is removed again.
  - **Date:** the same, holding today's date in the system's short format.
  - **Check and cross:** Ink, centred on the click.
  - **Dot:** a filled Circle, half the text size.
  - **Size and colour:** one size (A−/A+) and colour (black, blue, red) for all of them; they apply to the selection too.
  - **Placed items:** with any Fill & Sign tool, a click on one selects it, so it can be dragged and resized; elsewhere a click places.
- **The signature library** (`main/stores/signature-store.ts`, `userData/signatures`):
  - **Files:** `index.sig` lists the entries (signature or initials, how it was made, the date, the aspect); `<id>.sig` holds each one.
  - **Payloads:** drawn signatures are vector strokes in points; typed and imported ones are PNGs.
  - **Encryption:** every file is plain JSON, or JSON sealed by Electron `safeStorage` (DPAPI, Keychain, libsecret). Preferences > "Encrypt my saved signatures" is on by default (owner's choice), and turning it off or on rewrites every file. Where the OS has no keychain (some Linux), files are stored plain and Preferences says so (owner's choice). A library sealed with a keychain the system can't open shows as locked, and can be deleted from Preferences.
  - **Validation:** main checks every payload field by field (`shared/signing/signatures.ts` `validatePayload`: shape, ranges, points inside the box, PNG magic, 8 MB). Kinds and ids are checked too. There are at most 40 entries, and calls run one at a time.
- **Making one** (the Sign menu's "Add a signature…" / "Add initials…"):
  - **Draw:** a 480 × 160 pad at 0.5 pt per pixel, coalesced pointer samples, each stroke smoothed (`shared/annotations/ink.ts`), cropped to the ink.
  - **Type:** Dancing Script, Great Vibes or Caveat at 36 pt, drawn at 4× to a PNG (S33).
  - **Image:** a PNG or JPEG chosen in main (checked by content, 20 MB at most), scaled to 1600 px at most. The paper is made transparent (S34, `shared/signing/remove-white.ts`), with a background-removal slider, and the picture is cropped to the ink.
  - **Colour:** black or blue ink for drawn and typed ones; pictures keep their own.
- **Placing** (`engine/annotations/signatures.ts`, commands `addSignature` and `rotateSignature`):
  - **The annotation:** a Stamp whose appearance PaperTidy writes (S30): the strokes as paths, or the picture as an image XObject with its alpha. It is marked `/FolioSig << /Rot deg /Kind /signature >>`, with `/Name /FolioSignature` and `/Contents` "Signature" or "Initials".
  - **Upright on any page:** the appearance `/Matrix` cancels the page's `/Rotate` and applies the user's turn. `/Rect` is written directly in user space, so MuPDF never rebuilds the look (D-003).
  - **First size:** within 150 × 50 pt (initials 60 × 30), centred on the click and kept on the page. A ghost follows the pointer until then.
  - **Changes:** moving and resizing go through M4 (proportions kept). A rotation handle turns a signature about its centre, with Shift for 15° steps.
  - **No restyling:** colour, opacity and border changes are refused (they would make MuPDF redraw it). The author can still change.
  - **Why a stamp:** a stamp annotation, not a signature field, keeps it a real, portable PDF structure that every viewer draws (rule 2), and leaves `/Sig` fields to M9's cryptographic signing.
- **Flatten on save** (Preferences > "Flatten signatures when saving", on by default; owner's choice):
  - **Save and Save As:** first "Flatten Signatures", a destructive step (D-023: snapshot, progress, Cancel, Ctrl+Z restores). It bakes only `/FolioSig` stamps; every other annotation is detached around `bake()` and stays live (S31, as S13). Cancelling it saves nothing.
  - **Save a Copy:** flattens the copy's bytes only.
  - **Flatten now:** Document > Flatten Signatures and the toolbar's Flatten button.
- **Dependencies:** `@fontsource/dancing-script`, `@fontsource/great-vibes`, `@fontsource/caveat` 5.3.0 (OFL-1.1); only the Latin 400 woff2 files are bundled.

### D-031: Adding and editing content (M8)

- **Status:** Accepted · 2026-10-23 · M8
- **PaperTidy's content objects:** everything M8 adds is a Form XObject marked `/FolioContent << /Kind /Data (json) >>` (text, image, watermark, header and footer, Bates, background). Each is drawn by `q cm /Name Do Q` in the page content.
  - **Finding them:** PaperTidy lists, moves, edits and removes its own content by that marker, through the content tokenizer (D-008). This still works after another program merges the page's streams.
  - **Placement:** in the page's displayed orientation, with the page transform inverted (as for M7 signatures), so content is upright on pages with `/Rotate` and crop boxes.
  - **Appending:** appended content first closes off page content that leaves `q` open or the CTM changed (the page is wrapped in `q … Q`).
  - **Resources:** a page's indirect (possibly shared) `/Resources` is copied before adding to it, so other pages don't gain entries.
- **Fonts** (`engine/content/fonts.ts`, `shared/text/fonts.ts`):
  - **Standard 14:** Helvetica, Times and Courier families, not embedded, WinAnsi encoding (text outside it is refused with a message).
  - **Bundled:** Noto Sans, Serif and Mono (TTF from `@expo-google-fonts`, OFL), because MuPDF has only the standard 14 built in and can't load woff2.
  - **System fonts:** listed by main from the OS font folders (`main/services/font-catalog.ts`). The owner chose a main-process scan over the browser's local-font permission. Fonts whose licence forbids embedding (OS/2 fsType restricted or bitmap-only) are left out; main reads only files from its own scan.
  - **Embedding:** Type0 / Identity-H with ToUnicode, subset to the characters used in a scratch document and grafted in. `subsetFonts()` would subset every font of the real document, form fonts included.
  - **Before writing:** missing glyphs are checked and refused with a message (`MISSING_GLYPHS`).
  - **Complex scripts** (Arabic, Hebrew, Indic) aren't shaped: deferred (owner's choice).
- **Text boxes** (Edit Content):
  - **Layout:** lines laid out with the font's own widths (`shared/text/text-layout.ts`: wrap, paragraphs, long words broken, left, centre, right, justify through TJ). Line height 1.2 em, first baseline 0.9 em below the top.
  - **The text is real page text,** so it selects and searches.
  - **Changes:** commands `addTextBox`, `editTextBox` (text, look or width; top-left kept), `moveContent`, `deleteContent`; journal steps (D-005).
- **Images:** added PNG or JPEG (checked by content, 50 MB at most) as PaperTidy content.
  - **The page's own images** (top-level and inline) can be moved, resized, deleted and replaced by rewriting only their operation (S40). Replace fits the new picture in the same box.
  - **Images inside forms** are shown, locked, often shared between pages.
  - **Commands:** `addImage`, `resizeContent`, `replaceImage`.
- **Links:**
  - **Writing:** `/Link` annotations written to `/Annots` directly (`/GoTo` with `/XYZ`, or `/URI`), only http, https or mailto (D-021). Commands `addLink`, `editLink`, `deleteLinks`.
  - **Re-sync:** each change is followed by undo + redo (the command table's `resync` flag), because MuPDF's cached pages don't see direct `/Annots` changes (S37).
  - **Other targets:** named or remote destinations show as "somewhere PaperTidy can't show" and can be replaced.
- **Decorations** (`engine/content/decorations.ts`; destructive jobs, D-023, since they run over page ranges):
  - **Watermark:** one form shared by the pages, in PaperTidy's Watermark layer (OCG with `/Usage /PageElement /Watermark`), drawn inside `/Artifact <</Type /Pagination /Subtype /Watermark>>`, behind or over the content.
  - **Headers, footers, page numbers and Bates numbers:** text in six slots with `{page}` `{total}` `{date}` `{filename}` `{bates}`, over the content in `/Artifact` marked content, one subset font for all pages.
  - **Background:** a colour or picture, always lowest: other decorations placed behind go just above PaperTidy's backgrounds.
  - **Replacing and removing:** each kind can replace PaperTidy's earlier ones and be removed by its marker, leaving the pages pixel-identical.
  - **Bates on a set of files:** numbered copies `name-bates.pdf` in a chosen folder, counting on from file to file. The open document and the originals aren't written (rule 1).
- **Edit Content UI:** View > Edit Content (exclusive with the Comment and Fill & Sign toolbars). Text, image and link tools; outlines of what can be changed; drag to move, handles to resize; Delete.
- **Dependencies:** `@expo-google-fonts/noto-sans`, `noto-serif`, `noto-sans-mono` 0.4.2 (fonts OFL-1.1, packaging MIT).

### D-032: Signed documents (M9)

- **Status:** Accepted · 2026-10-26 · M9 (owner's answers to the plan's questions 1–5)
- **Signing writes the file at once,** through Save As with the current file offered (overwriting keeps a `.bak`). The tab reopens from the signed file, clean.
- **What is signed:** the document as it is, unsaved edits included, saved as Save would (incrementally when MuPDF can), plus the signature update made on a scratch copy (`Engine.prepareSignature`).
- **Saving a signed document** (`DocInfo.signatures > 0`):
  - Save, Save As and Save a Copy write incrementally (the file's bytes, then the update).
  - After each save, the document reopens from what was written, because MuPDF gets only the first incremental save after opening right (D-003). Undo starts over (owner's answer 3); a copy keeps the tab's unsaved state.
- **Changes that invalidate signatures ask first,** once per opening (`SIGNATURE_BREAKING`, `CommandBus`):
  - **Page and page-content edits** (rotate, move, insert, crop, resize, labels, added text and pictures, content edits): the signatures still verify, but the pages changed after signing.
  - **Rewrites** (destructive jobs such as watermarks, headers and footers, backgrounds, flattening, Clear Page; and deleting pages, which makes the next save a full one): the signatures stop verifying.
- **Allowed without asking:** comments and markup, form filling, more signatures, as for an approval signature.
- **Protected in the engine:** Reset Form never resets signature fields or rebuilds their appearance; a signed field can't be deleted; flatten-on-save (M7) keeps placed signatures as annotations in a signed document.
- **Passphrases:** held in main for the session, or sealed by the OS keychain per ID if chosen (owner's answer 2).
- **Trust:** a chain to a root in Node's `tls.rootCertificates` (Mozilla's list, offline) is trusted; otherwise self-signed or untrusted (owner's answer 4). No revocation checks.
- **Keys:** RSA only (owner's answer 5).
- **Alternatives:** refusing edits to signed documents, or keeping undo by saving a scratch copy each time. Rejected: the first blocks comments and form filling; the second still needs a reload to save correctly.

### D-033: Redaction and sanitize (M10)

- **Status:** Accepted · 2026-10-26 · M10 (owner's answers to the plan's questions 1–5)
- **Marks are standard Redact annotations** (`addRedactions`: text quads or an area; `removeRedactions`; owner's answer 1). Unapplied marks save as marks; nothing is removed until Apply.
- **Applying** (`engine/redaction/redact.ts`, in a job, a destructive step, D-023):
  - MuPDF's `applyRedactions` with black boxes off removes text, image pixels (or whole images) and vector art (covered, or touched).
  - PaperTidy then removes the annotations and form fields under each mark (owner's answer 5): links are already gone, while notes and fields MuPDF keeps (S47). A field goes when its last widget does.
  - PaperTidy draws the fill and an optional label itself, as `/Artifact` content over the page.
- **Sanitize** (`engine/redaction/sanitize.ts`), each part optional:
  - **Metadata:** trailer and catalog `/Info`, every `/Metadata` and `/PieceInfo`.
  - **Attachments:** the EmbeddedFiles tree, `/Collection`, `/AF`, FileAttachment annotations.
  - **Scripts and actions:** the JavaScript name tree, unsafe OpenAction, every `/AA`, XFA and `/CO`. Unsafe actions (JavaScript, Launch, SubmitForm, ImportData, GoToR, GoToE, Rendition, Movie, Sound, RichMediaExecute, and chains to them) are removed; a link with one goes. Links to pages and web addresses stay (owner's answer 3).
  - **Comments:** every annotation except links, widgets and marks.
  - **Hidden layers:** layers off by default (base state, ON/OFF, simple membership dictionaries; `/VE` expressions are kept). Their `/OC` marked content, the `Do` of their XObjects, their annotations, the resource entries naming them, and the layers themselves are removed.
  - **Hidden text:**
    - Each page is rendered with and without its text (all text stripped from a scratch copy, forms included). A character whose box doesn't change, or that lies off the page, is hidden.
    - Hidden characters are removed by text-only redaction over each glyph's centre (owner's answer 2).
    - Refused while marks wait, since redaction applies every mark on a page.
    - A link over hidden text stays (review after X2): MuPDF deletes the links under its marks, so each one it drops goes back into /Annots (`keepingLinks`).
- **Every output is a full rewrite with `garbage=compact`:** old revisions, and objects nothing refers to, are gone.
- **Verification** (`engine/redaction/verify-redaction.ts`): the marked texts, and the contents of what was removed under marks, are looked for in the result:
  - page text (off-page too), annotation and field strings, Info, bookmarks
  - the decompressed bytes as Latin-1 and UTF-16BE, plain and hex
  The report lists what remains, and where.
- **Search & Redact** (`engine/redaction/patterns.ts`, `shared/redaction/redact-patterns.ts`):
  - JavaScript regular expressions over the page text model (D-018), line by line, in a job worker so Cancel ends it.
  - Presets are editable and stored in the settings; card numbers pass Luhn, phone numbers have 7 to 15 digits.
  - At most 5000 hits per search.
- **Saving a redacted document** (`SaveController`, owner's answer 4): while the latest destructive step is an applied redaction or sanitize, Save is Save As with `name_redacted.pdf` suggested. Saves are always full and never incremental, and no `.bak` is written (it would be the unredacted file). After an undo, saves are normal again.
- **Temporary copies:** the undo snapshots (D-023) and crash-recovery entries (D-024) hold the unredacted document until the tab closes, in PaperTidy's temp and userData folders. Accepted; listed as a known gap.
- **Dependencies:** none.

### D-034: OCR (M11)

- **Status:** Accepted · 2026-10-26 · M11 (owner's answers to the plan's questions 1–5)
- **Recognition:** tesseract.js 7.0.0 in Web Workers in the renderer, LSTM only (`OEM.LSTM_ONLY`), loaded from PaperTidy's own files (`out/renderer/tesseract/`: the worker, three core builds picked by SIMD support, the language models; rule 7). `cacheMethod: 'none'`, so nothing is stored in IndexedDB.
  - **Pool** (`renderer/src/ocr/ocr-pool.ts`): cores − 1 workers, at most 6, never more than the pages to do (owner's answer 2). Each holds its languages' models.
  - **Languages** (owner's answer 1): English, German, French, Spanish, Italian, Portuguese and Dutch (`4.0.0_best_int`) are bundled. Preferences > Text recognition chooses the defaults (at most 6) and adds others from a Tesseract `.traineddata` file (plain or gzipped; the header is checked).
  - **Added languages** are kept gzipped in `userData/tessdata/` and served by the app protocol at `tesseract/lang/<code>.traineddata.gz`, beside the bundled ones, so workers load every language by its code. This replaces the planned `{code, data}` hand-over: tesseract.js 7.0.0 names such a language by its data in `initialize` (it tried to open a file named after the model's bytes). The protocol serves only names `OcrModelStore.fileFor` accepts (a code, not bundled), from that folder.
- **The run** (`renderer/src/ocr/run-ocr.ts`) is a destructive step (D-023: snapshot, job, reload; undo restores):
  - The job worker opens the document once (`ocrOpen`: page count, pages without text) and renders each page on request (`ocrRender`). The pool recognizes; as many pages are in flight as there are workers.
  - **Pages:** without text (the default), all, or ranges. Without Force redo, pages that already have text are skipped; with it, their invisible text is replaced (owner's answer 4).
  - **Progress** per page in the progress notice; **Cancel** terminates the job worker and the pool, and nothing changes.
- **Images** (`engine/text/ocr.ts › renderForOcr`): 300 DPI grey, the page's own orientation (`/Rotate` applied).
  - **Contrast boost** (optional) anchors on the paper: the median grey goes to white, the darkest 0.1 % to black. A 1st–99th-percentile stretch was tried first and blew paper noise up to full range when text covers under 1 % of a page (confidence fell from 95 to 10 on `scan-faint.pdf`).
  - **Deskew** (default on): Tesseract's `rotateAuto`; the turn it reports (`rotateRadians`) is undone when placing words (S55).
  - **Auto-rotate** (default on; owner's answer 3): a page with no words or under 70 % confidence is recognized again turned 90°, 180° and 270°, keeping the best (S56: upside down went from 29 % to 95 %).
- **The text layer** (`engine/text/ocr.ts › writeOcrResults`), owner's answer 5:
  - One Form XObject per page, marked `/FolioOCR <</Words n /Confidence c>>`, drawn over the page with `q … Q`. The page's own content isn't touched, so it renders pixel for pixel as before (S54).
  - Each word is `BT 3 Tr /FOcr size Tf scale Tz [matrix] Tm <hex> Tj ET`: invisible text on the word's baseline, at its tilt, scaled horizontally to fill the word's box.
  - **Font:** the glyphless Type0 font from Tesseract's own text-only PDF, grafted once per run: Identity-H, one CID per UTF-16 code unit, `/ToUnicode` included, so copy and search give Unicode.
  - **Placement:** recognized-image pixels → render pixels (undo the small turn about the centre, then the quarter turn) → page space (÷ dpi × 72) → PDF user space (inverse page transform). It works with `/Rotate` and crop boxes (S54, `scan-rotate-90.pdf`).
  - **Force redo** removes, per page, text shown with render mode 3 or 7 (tracked through `q`/`Q`, since `Tr` outlasts `ET`) and the `Do` of earlier `/FolioOCR` forms, with their resource entries. Visible text stays (S57).
- **Confidence report:** the mean word confidence per page; pages under 70 % or with no words are flagged. It opens by itself when a page is flagged; otherwise it is a click away from the success notice.
- **The no-text hint** (M2) has a Recognize Text… button.
- **Dependencies:** tesseract.js and the language data (slice 1, in the table below); nothing new since.

### D-035: Optimize and compress (M12)

- **Status:** Accepted · 2026-10-28 · M12 (owner's answers to the plan's questions 1–5)
- **No native image recompression** in mupdf 1.28.1: the write options are `garbage`, `compress`, `compress-images`, `compress-fonts`, `compression-effort`, `objstms` and `sanitize`. Lossy work is PaperTidy's own: decode, scale, encode, replace. Ghostscript isn't needed; linearize is cut (D-006, answer 1).
- **Size breakdown** (`engine/optimize/analyze.ts`): every object is sorted into images (with their ICC profiles), fonts (font dictionaries and what they point to), page content (page streams, forms, patterns), metadata (XMP, Info) and other. Stream data counts at its stored size. Dictionaries can sit in compressed object streams, so the file's remaining bytes are shared out in proportion to each dictionary's text, and the categories add up to the file size.
- **Lossless** (`engine/optimize/lossless.ts`):
  - **Unused resources:** each resource dictionary keeps only the names its content uses (`Do`, `Tf`, `gs`, `cs`/`CS`, `scn`/`SCN`, `sh`, `BDC`/`DP`, inline images).
    - Usage is gathered over pages, forms, annotation appearances, Type 3 glyphs, tiling patterns and soft-mask groups.
    - A category dictionary shared between resource dictionaries keeps what any of them uses.
    - Content that doesn't parse keeps everything.
  - **Writing:** `garbage=4,compress,compress-fonts,compress-images,objstms`.
  - **Pixel-identical:** S59 and the engine acceptance render all 25 corpus files pixel for pixel. `compression-effort` saved only a few bytes, so it's not used. The `sanitize` option is not used either.
- **Images** (`engine/optimize/images.ts`):
  - **Resolution:** an image's pixels over the largest size it is drawn at, from `imagePlacements` (pages and forms). Identical images are merged first, so a duplicate counts once, at its larger size. An image also drawn where its size can't be seen (comment appearances, patterns, Type 3 glyphs, soft-mask groups) is left alone.
  - **Downsampling:** MuPDF decodes the image (Decode arrays and 16-bit applied) and draws it into a smaller pixmap with its smooth scaler. A soft mask is scaled to the same size. A soft mask shared with an image of another size is left alone.
  - **Encoding:**
    - **JPEG** when it is smaller than the image's stored data. An image that is already JPEG and isn't scaled is re-encoded only for at least a 20 % gain (generation loss).
    - **Otherwise** the scaled pixels, Flate-compressed when written.
    - **CMYK** is never JPEG'd (`asJPEG` writes RGB, answer to S60): it stays CMYK.
  - **Left alone:** 1-bit images and stencil masks (kept sharp), colour-key masks, Indexed images (JPEG would blur few colours), spot colours and Lab, and inline images.
  - **Presets** (answer 5):
    - High quality: above 450 dpi to 300 dpi, quality 85.
    - Balanced: above 225 dpi to 150 dpi, quality 75.
    - Smallest: above 150 dpi to 100 dpi, quality 55.
    - Lossless: no image changes. Custom: 50–1200 dpi, quality 10–95.
- **Grayscale** (answer 3):
  - Images become grey; Indexed and spot-colour images too, losslessly.
  - In pages and the forms they draw, `rg`/`RG`, `k`/`K`, and `sc`/`scn` in RGB or CMYK spaces (device, ICC, CalRGB) become grey by luminance (0.3 R + 0.59 G + 0.11 B).
  - Shadings, patterns, spot colours, inline images and comments keep their colour; the report counts them.
- **Pipeline** (`engine/optimize/optimize.ts`):
  1. Breakdown on a copy.
  2. `garbage=4` to merge duplicates.
  3. Images, grey, unused resources, written without renumbering.
  4. The lossless rewrite of that, freshly opened.
  5. Breakdown of the result.
  Each garbage-collecting save is of a copy nothing has touched (D-003). Encryption is kept.
- **Never larger:** when the result isn't smaller, nothing changes (`NO_CHANGE`, shown as a notice) and the report says "Already as small as PaperTidy can make it".
  - **What it's compared against:** the file itself while the document is clean, or the last Optimize output while nothing has changed since. The viewer's own full save (`garbage=1`, no object streams) would show a gain on every rerun.
- **In the app:** Document > Optimize File Size… shows the breakdown, then runs as an undoable destructive step (D-023) with per-image progress and Cancel. The report compares before and after per category and lists what was left and why. The last choice is kept in settings (`optimize`).
- **Saving** (answer 2): an optimized document saves as Save As with `name_optimized.pdf` suggested, through the lossless rewrite, so the saved file keeps the size Optimize reached. The original is replaced only if chosen, and then keeps its `.bak` (rule 1). A signed document asks first, since Optimize rewrites the file (M9).
- **Acceptance fixture** (answer 4): `scan-photo.pdf`, three 300 dpi colour scans saved losslessly. The older `scanned` fixture is clean, synthetic and already small: JPEG would grow it, so its images are kept and only the lossless rewrite applies.
- **Dependencies:** none.

### D-036: Security and properties (M13)

- **Status:** Accepted · 2026-10-28 · M13 (owner's answers to the plan's questions 1–5)
- **Properties** (File > Document Properties…, Ctrl+D):
  - **Description:** title, author, subject, keywords (editable); created and modified dates (PDF dates parsed with their offsets); application; producer.
  - **Document:** PDF version (`getMetaData('format')`), file size on disk, pages and their sizes (grouped, named: Letter, A4…), tagged (`/MarkInfo /Marked` or a structure tree), fast web view (a `/Linearized` first object in the file on disk), XMP present.
  - **Fonts:** read 50 pages at a time as search does (D-010): name without the subset prefix, type, embedded or subset, and the pages each font is used on, including forms the pages draw.
  - **Security:** method, open password, what readers without the permissions password may do (from /P), and how the document was opened.
- **Editing metadata:** the `setMetadata` edit command, one undo step, needing the edit permission.
  - **Info:** fields are set or removed, and ModDate is set.
  - **XMP** (`engine/document/xmp.ts`, answer 3): the packet is created when missing. Otherwise PaperTidy's properties are replaced as text:
    - **Replaced:** `dc:title`, `dc:creator`, `dc:description`, `dc:subject`, `pdf:Keywords`, `pdf:Producer`, `xmp:CreatorTool`, `xmp:CreateDate`, `xmp:ModifyDate` and `xmp:MetadataDate`, in element or attribute form.
    - **Why text:** workers have no XML parser.
    - **Everything else** in the packet stays.
    - **Unreadable packets:** a packet without `rdf:RDF` is replaced by a new one, and the dialog says so first.
- **Security** (Document > Security…, or Change Security… in Properties):
  - **Choices:** no security, or password security: an open password and/or a permissions password with permissions. Encryption is AES-256 (default) or AES-128 (answer 2); RC4 isn't offered.
  - **Permissions:** printing (high quality, low resolution, none), copying, changing, comments (which include filling forms, as bit 6 does), filling forms, page assembly, accessibility. Reserved /P bits are set as the standard requires (`shared/document/security.ts`).
  - **Rules** (answer 4):
    - Restricting needs a permissions password, different from the open password.
    - AES-128 passwords are Latin-1 only; AES-256 takes Unicode up to 127 bytes.
    - Commas are refused, because MuPDF's option strings end a value at one.
  - **Owner password:** with no permissions password, the open password is written as the owner password too (an empty owner password would open the file, D-003).
- **Applying security** is an undoable destructive step (D-023, answer 1). The job (`engine/document/security.ts`) rewrites the file through `saveOutput` with the encryption write options. It refuses without owner rights when the document restricts anything.
  - **Passwords:** the tab keeps every password it has used, newest first, in memory only. The new permissions password, or else the open password, becomes current, so reload and undo reopen either version of the document. Saves keep the new encryption.
  - **Signed documents** ask first (the file is rewritten).
- **Unlocking:** a restricted document asks for its permissions password before its security can change. `Engine.authenticate` then lifts the restrictions for the session; edits that were refused work.
- **Passwords never leave memory:** not in settings, recovery entries, logs or the file system.
- **Outside checks** (answer 5): pypdf 6.13.1 with cryptography 50.0.2, installed in a throwaway virtual environment outside the project, not a PaperTidy dependency.
- **Dependencies:** none.

### D-037: Convert, export and create (M14)

- **Status:** Accepted · 2026-10-29 · M14 (owner's answers to the plan's questions 1–5)
- **Where results go** (answer 1): every PDF created (New Document, from images, HTML, a web page, an Office file, a pasted image with nothing open) opens as a new, unsaved tab. Exports write where the user chooses: a file, or a folder for images.
- **New Document** (Ctrl+N): A4, Letter or Legal, portrait or landscape, 1–500 blank pages.
- **Images into PDF** (`engine/pages/create.ts`):
  - **Formats:** sniffed from their bytes. MuPDF reads PNG, JPEG, JPEG 2000, TIFF, BMP and GIF directly; JPEG and JPEG 2000 are embedded unchanged. Chromium decodes WebP to RGBA, which becomes a lossless image with its alpha (premultiplied for MuPDF). HEIC isn't readable by either and is refused.
  - **EXIF orientation:** read from the JPEG (`shared/convert/exif.ts`) and applied by the placement matrix, so the JPEG itself stays untouched (MuPDF ignores the tag).
  - **Page size:** the image's own size at its stated resolution, or 150 dpi when it states 96 dpi or less (MuPDF's default, and screenshots' meaningless 72). Or A4/Letter/Legal with margins, fitted and centred, turned to landscape for landscape images.
- **Paste Image as New Page** (Ctrl+Alt+V, answer 2): the clipboard's PNG becomes a page after the current one, fitted to that page's size with ½ in margins (the `insertImagePage` edit command, one undo step). With nothing open, it becomes a new document.
- **Pages as Images:** PNG or JPEG from MuPDF, WebP from OffscreenCanvas in the job worker. 72–600 dpi, a quality setting, all pages or ranges. Written into a chosen folder through M5's folder output (now also `png`, `jpg`, `webp`, `jp2`, `j2k` names), which asks before replacing files.
- **Embedded images:** each image the pages draw (pages and their forms), once, in page order.
  - **Unchanged:** a JPEG with no Decode array and a device or ICC colour space, unmasked, is written byte for byte as `.jpg`; JPEG 2000 as `.jp2` or `.j2k`.
  - **As PNG:** everything else. A soft mask of the same size becomes transparency; a stencil mask becomes black on transparent.
  - **Not extracted:** inline images (counted).
- **Text out** (answer 4): one export model (`engine/export/model.ts`) from MuPDF's structured text, in its reading order:
  - **Headings:** sizes 15 % or more above the most common (body) size rank as levels 1–3; a size used once, in the first block, is the title.
  - **Paragraphs:** lines joined, with D-019's hyphen rule.
  - **Lists:** bullet and numbered markers; unmarked lines continue an item.
  - **Bold and italic:** from the font's flags or name.
  - **Images:** PNG, or JPEG for large opaque photos.
  - **Writers:**
    - **Markdown** (replaces M2's page-by-page export): no images, which leave a mark.
    - **HTML:** one file, images as data URLs.
    - **Word (.docx), experimental:** Word's Title and Heading styles, bold and italic, lists as indented paragraphs with their markers, inline images (at most 6.5 in wide), page breaks. It uses PaperTidy's own zip writer (`engine/export/zip.ts`, CRC-32, `CompressionStream('deflate-raw')`); there are no tables or columns, and X2 covers fidelity (since X2: tables and page columns, D-046). Plain text is unchanged.
- **HTML into PDF** (answer 3): a hidden, sandboxed window in a throwaway in-memory session, laid out and printed with `printToPDF` (A4/Letter/Legal, orientation, margins, background).
  - **A local file:** scripts off, and only files from its own folder load (rule 7).
  - **A web page:** only when the user types the address (http or https). Network and scripts are allowed there, local files aren't. Pop-ups, downloads and permission requests are refused, with a 60 s load timeout. The session is cleared afterwards.
    - **Since the security check (2026-11):**
      - permission checks are refused too
      - a page on the internet can't reach this computer or the local network (`main/security/net-address.ts`: localhost, `.localhost`, `.local`, loopback, 0/8, 10/8, 100.64/10, 169.254/16, 172.16/12, 192.168/16, `::1`, fc00::/7, fe80::/10 and IPv4-mapped forms)
      - a page typed on a private address (your own server) still loads normally
      - **Not caught:** a public name that resolves to a private address (DNS rebinding).
- **Office into PDF:**
  - **Finding LibreOffice:** `soffice` on PATH, then the standard install folders. `PAPERTIDY_SOFFICE` names a program instead (a `.js` stand-in runs with Electron's Node, which the tests use).
  - **Running it:** headless with a throwaway profile (so an open LibreOffice doesn't take the request), into a temporary folder (owner-only, `mkdtemp`, since the security check), with a 3-minute timeout and Cancel.
  - **Without LibreOffice:** the menu item stays and explains what to install. PaperTidy never downloads it.
- **Outside checks** (answer 5): python-docx 1.2.0, pypdf 6.13.1 and Pillow, in a throwaway virtual environment outside the project.
- **Dependencies:** none.

### D-038: Compare (M15)

- **Status:** Accepted · 2026-10-29 · M15 (owner's answers to the plan's questions 1–4)
- **Inputs:** Document > Compare Documents… takes an old and a new version: an open tab (its bytes as they are now) or a file (unlocked with its password in the dialog). Document > Compare with Saved Version compares the file as opened or last saved with the document now; it needs a saved document with unsaved changes. Both sides are captured as bytes when the comparison starts.
- **The job** (`engine/compare/`, one job worker, progress and Cancel):
  - **Reading:** each page's words in MuPDF's reading order, joined as search and copy join lines (D-018: hyphen rule, ligatures), NFKC, each with one quad per line it spans.
  - **Page alignment** (`align.ts`): a fingerprint per page: a MinHash (64 hashes) of its 3-word runs, or a 16 × 16 grey thumbnail for pages with fewer than 3 words (and for every page when either side has one). An in-order dynamic programme pairs pages to maximise total similarity; pairs need at least 0.3 (answer 4: a page rewritten below that is deleted and inserted). Leftovers are deleted or inserted; a deleted and an inserted page with at least 0.8 are one moved page. Rows follow the new document's order, deleted pages where they were. Above 16 M cells the programme keeps to a band around the diagonal.
  - **Text diff** (`diff.ts`): over the whole document in reading order (moved pages aside, diffed with their match), so text that only flowed onto another page isn't a change. Patience anchors (words unique on both sides), then Myers' O(ND) between them; past 2000 edits a stretch is reported as replaced whole. Adjacent deletions and insertions are one replacement. Changes wholly on deleted or inserted pages are reported as those pages, not again as text. Where a change has no words on one side, a caret goes after the word before it, or, at a page break, before the next word when that one is on the page paired with the change.
  - **Visual diff** (`visual.ts`): paired and moved pages render at 96 dpi as the reader sees them (annotations included, answer 2) and diff into 4 px (3 pt) cells holding the largest channel difference; rows that match byte for byte are skipped. A smaller page counts as white paper where the other is larger; a page-size change is reported on its own.
  - **Measured:** 500 pages against 500 in about 7 s (reading ~2.7 s, alignment < 0.1 s, visual ~3.6 s), in Node on the build machine.
- **Sensitivity:** 0–100 maps to a cell threshold of 254 down to 0 (`thresholdFor`). The slider only re-thresholds the cells, so nothing re-renders. Regions are cells over the threshold joined across gaps of one cell, boxed. Glyph edges differ fully (black against white), so text changes show at any setting; the slider brings in faint changes (tints, shading, JPEG noise).
- **The view** (answer 3): a full-window view over the tabs. One scroller of rows (old page | new page, the same scale on both sides, a placeholder opposite a deleted or inserted page), so the sides always scroll together. The text view shows deleted words red on the old side, inserted green on the new side, replaced amber on both, and carets where a change has no words. The visual view tints changed cells and boxes regions on both sides. The summary and the change list (`shared/compare/compare-changes.ts`) are shared with the export. The hidden documents are opened from the compared bytes and closed with the view, which takes the keyboard (Esc, n/p, F8) while open.
- **Export Annotated PDF** (answer 1): the new version, after summary pages written in Noto Sans (M8's fonts, "?" for a character it lacks), opened as a new unsaved tab. Annotations by "PaperTidy Compare": Highlight for inserted (green) and replaced (amber, old text in the note) words, Caret with deleted text, Square where something other than text looks different at the chosen sensitivity (boxes over text lines are left to the text diff, which also covers text that only moved), FreeText labels on inserted and moved pages, Text notes for deleted pages and size changes. Written without the new version's password (a report of its own); refused when that version doesn't allow annotating.
- **Not compared:** annotation contents, form values and metadata.
- **Dependencies:** none.

### D-039: Document structure (M16)

- **Status:** Accepted · 2026-10-29 · M16 (owner's answers to the plan's questions 1–4)
- **Bookmarks** (answer 1): edited on the `/Outlines` objects (`engine/structure/outline-edit.ts`), so a moved bookmark keeps its colour, style and action (the iterator drops them, S71).
  - **Paths:** child indexes as `loadOutline` lists them.
  - **Commands:** `addBookmark`, `renameBookmark`, `moveBookmark`, `deleteBookmarks` and `setBookmarks`, each one undo step with permission `edit`. On a signed document they warn first (they change the catalog).
  - **Links and counts:** every edit rewrites the links it touches and then every `/Count` from the tree (open items count visible descendants, closed ones minus their children, the root all visible items). A parent that receives an item is opened.
  - **New bookmarks:** an XYZ destination with the page-space point converted to user space; `null` keeps the reader's zoom (and left, from the view).
  - **Validation:** titles lose control characters and are cut at 500 characters; at most 5000 new items, 32 deep; a move into the item itself is refused.
  - **The panel** (`viewer/structure/BookmarkPanel.tsx`, replacing M1's OutlineTree):
    - click to go there
    - add (Ctrl+B: the selected text, or the top of the view, then renamed in place)
    - rename (double click, F2, context menu)
    - Delete
    - drag with drop before (top quarter), after (bottom quarter) or inside
    - Alt+Shift+arrows to move up and down, indent and outdent
- **Bookmarks from headings** (answer 4): M14's export model (sizes ≥ 15 % above the body text, levels 1–3, the title excluded), now with each heading block's top-left, nested by level; a level that skips one nests under the nearest shallower heading. A job with progress and Cancel finds them; the dialog offers Replace or Add after (when there are bookmarks), a page range and the deepest level; `setBookmarks` writes them as one undo step.
- **A `structure` change** (`PageChange.structure`): bookmark and attachment edits reload their panels without re-rendering pages, as M5's labels change does.
- **Attachments** (`engine/structure/attachments.ts`): the `/EmbeddedFiles` name tree and file attachment annotations (with their page), with name, description, size (`/Params /Size`), MIME type and dates.
  - **Reading and adding:** bytes are read from the embedded stream. Adding builds the filespec by hand (`/F`, `/UF`, `/EF` with `/Params`), since `addEmbeddedFile` leaves an operation open (S73); a taken name gets " (2)".
  - **Removing:** a document attachment through `deleteEmbeddedFile`; an annotation through M4's `deleteAnnotations`. Both are undoable.
  - **Size:** over 100 MB asks first.
  - **Open** (answer 2): a PDF opens in PaperTidy as a new untitled tab. Other files open with the system's default app from a private temporary copy (`papertidy-attachments-*`, removed on quit), after an in-app confirmation. Programs and scripts (`shared/document/structure.ts` `NEVER_OPEN`: exe, bat, msi, js, ps1, sh, app, py, …; and names without an extension) never open; main checks again before `shell.openPath`. Save writes where the user chooses.
    - **Since the security check (2026-11):** an allowlist instead (`SAFE_TO_OPEN`), because the banned list missed Windows types that run code (.chm, .msc, .scf, .jnlp, .msix, .appinstaller, .diagcab, .settingcontent-ms, .xll, …).
      - **What opens:** documents (txt, md, csv, rtf, doc(x), xls(x), ppt(x), odt, ods, odp), pictures (png, jpg, gif, webp, bmp, tif(f), heic), audio and video (mp3, wav, m4a, mp4, mov).
      - **Save only:** everything else, including macro-enabled Office files, html/svg/xml and archives.
      - **Marked as downloaded:** the copy carries Mark of the Web on Windows (`Zone.Identifier`, Internet zone) and the quarantine attribute on macOS, so SmartScreen, Office's protected view and macro blocking, and Gatekeeper apply.
- **Layers** (answer 3): view state, never written.
  - **The list:** names, order, nesting and group labels from `/OCProperties /D /Order`, matched to MuPDF's numbers (reverse `/OCGs`, checked by name). Each layer has a Show and a Print toggle.
  - **Show:** `setLayerVisible` in the view worker, with a new version (all pages re-render, text too). It isn't an undo step, isn't unsaved and isn't saved (S72). Locked layers (`/Locked`) and layers whose screen visibility the document's `/AS` View event decides can't be toggled.
  - **Print:** starts from the document's print setting (the `/AS` Print event's `/PrintState`, else the default configuration) and is kept per document in the renderer for M17. M17 renders with `withLayers(doc, states, …)` and MuPDF's `"Print"` usage, restoring the view's states afterwards.
  - **Reloads:** a document reloaded after a destructive step shows its default layers again.
- **Page labels:** M5 already shows them in the page box (which takes them), the thumbnails and the organizer. M16 adds them to the page box's tooltip, each bookmark's tooltip and annotation attachments' page references.
- **In-app confirmation:** `components/confirm.tsx` (one question at a time, a promise).
- **Dependencies:** none.

### D-040: Printing (M17)

- **Status:** Accepted · 2026-10-30 · M17 (owner's answers to the plan's questions 1–4)
- **The spike's decision** (S74, S75):
  - **Rendering:** pages are made as vector SVG with MuPDF's SVG writer (text as outlines, so text prints sharp at any printer resolution; 100 pages in 0.3 s, against 8.2 s for 300 dpi pictures).
  - **Layout:** PaperTidy lays out sheets itself (one CSS page per sheet, the paper's exact size, no margin) and prints them from a hidden window with `webContents.print`. Chromium keeps SVG vector, and mixed page sizes don't matter since every sheet is the chosen paper.
  - **Alternatives:** printing a PDF through Chromium's own PDF viewer (not tried: it needs the viewer plugin in a hidden window, and PaperTidy's windows have plugins off, Electron's default); raster only (slower, larger, softer); the OS (`lp` has no Windows equivalent).
- **What prints:** the page's content, then each annotation whose Print flag is on and Hidden flag off: comments and form fields as chosen. A note without the Print flag never prints.
  - **Layers:** the Print toggles (M16), defaulting to the document's print settings, applied by rewriting the job's throwaway copy's layer configuration (ON/OFF, no `/AS`, no locks, no OCG `/Usage`) and reopening it.
  - **Grayscale:** a JavaScript device in front of the SVG writer turns colours and images gray, so pages stay vector (shadings pass through), and the printer is also asked for `color: false`. The CSS filter route rasterizes (S75).
- **Print as image** (answer 2): 300 or 600 dpi PNG, a fallback for printers that struggle with complex vector pages.
- **The dialog** (File > Print…, Ctrl+P; answers 1 and 4):
  - **Printer:** the list (`getPrintersAsync`, the default first); printing goes to it without a dialog. **System Dialog…** hands over to the system's dialog (the same sheets: its paper should match).
  - **Copies and collate;** all pages, the current page, or a range.
  - **Paper:** Letter, Legal, Tabloid, A3, A4 or A5, portrait or landscape. The suggested paper is the first page's standard size, else Letter in US, CA, MX, PH, CL, CO and VE, and A4 elsewhere. There's no "printer default", since PaperTidy must know the paper to lay pages out.
  - **Size:** fit (inside a 0.25 in margin), actual size, or 10–400 %. Auto-rotate turns pages whose orientation doesn't match the paper; centre, or the top-left.
  - **A preview of the first sheet.**
  - Options are remembered for the session.
- **Permissions** (answer 3), as Acrobat, Preview and Chrome do: a document that doesn't allow printing can't print until it's unlocked with its permissions password. One that allows only low resolution prints 150 dpi pictures.
- **The pipeline:**
  - **Pages:** a job worker opens the document once (`printOpen`) and makes pages one at a time (`printPage`), with progress and Cancel.
  - **Main** (`main/services/print.ts`) writes each page into a private temporary folder, builds the sheets (`printHtml`, strict CSP, no scripts) and loads them in a hidden window: sandboxed, JavaScript off, a throwaway session that loads only the job's files.
  - **Printing:** `webContents.print` with the printer, copies, collate, colour, paper, orientation and no margins. Cancel works until the job reaches the printer. Files go when it's done, and on quit.
- **Testing:** `PAPERTIDY_E2E_PRINT=<folder>` routes jobs to `printToPDF` (the same Chromium pipeline) and writes the options PaperTidy gives the printer, and lists two test printers. Real printers are the owner's QA.
- **Dependencies:** none.

### D-041: Batch, watch folder and command line (M18)

- **Status:** Accepted · 2026-10-30 · M18 (owner's answers to the plan's questions 1–5)
- **Actions** (`shared/automation/actions.ts`): a named list of 1–20 steps, run in order on each file. Steps: OCR, optimize, watermark (text or image), header & footer, Bates numbers, flatten, sanitize, security.
  - **Stored** in `userData/actions.json` (`{version: 1, actions}`, written atomically by `main/stores/action-store.ts`); the CLI reads the same file. Import and export as `.papertidy-action.json`.
  - **Every step is re-checked** (`sanitizeStep`) wherever it arrives: from disk, from an imported file, over IPC, and again in the worker.
  - **Passwords are never stored** (answer 3): the Security step's open and permissions passwords are asked when the Action runs. Batch inputs get one optional password; a file it doesn't open fails with "needs a password".
- **The pipeline** (`engine/batch/pipeline.ts › runSteps`): one file's bytes through the steps. Each step opens the current bytes, changes them and saves through `saveOutput`. A damaged file fails before any step, and an error names its step. A Security step makes later steps open with its password. Bates numbers count on from file to file.
- **Runs** (`shared/automation/batch.ts › runBatch`): one file at a time; a failure is recorded and the rest go on; Cancel stops before the next file. Output names come from a pattern (`{name}`, `{n}`, `{date}`, `{action}`; default `{name}-{action}`), made safe; the same name twice gets " (2)". `papertidy-batch-log.txt` lists each file with its result.
  - **In the app** (Tools > Run Action…): each file runs in a fresh job worker, with OCR through the renderer's Tesseract pool. Main writes outputs into the chosen folder and refuses any output that would replace a file PaperTidy was given (an input or an open document; rule 1). Existing outputs: Ask, Skip or Replace.
- **Watch folder** (answer 4; Tools > Watch Folder…): main polls the folder every 3 s while PaperTidy is open (`main/files/folder-watch.ts`). A PDF is ready once its size and time are the same on two polls in a row, and is processed once per size and time (a replaced file again). Only the folder itself, not subfolders. Files already there are left alone unless asked. The output folder can't be the watched folder. One watch at a time; an existing output name gets a number. `papertidy-watch-log.txt` and an on-screen log record each file. Polling was chosen over `fs.watch`, which is unreliable on network drives and reports half-copied files.
- **Command line** (answer 5; `src/cli/`): `papertidy merge | split | compress | ocr | encrypt | watermark | run-action`, built on `src/engine` with no Electron.
  - **Bundle:** `pnpm build:cli` makes `out/cli/papertidy.mjs` (ESM, since mupdf.js uses top-level await, with a banner giving bundled CommonJS its `require`), `tesseract-worker.cjs` (tesseract.js starts its Node worker from a file), and beside them MuPDF's WASM, the three LSTM Tesseract cores, the bundled models and the Noto fonts. No network (rule 7).
  - **Runtime:** plain Node 20+, or PaperTidy's own executable with `ELECTRON_RUN_AS_NODE=1`. The packages carry it in `resources/cli/` (outside the asar, since worker_threads loads the worker from a file), with launchers `papertidy.cmd` and `papertidy` that start PaperTidy's executable that way. Adding that folder to PATH is manual.
  - **Behaviour:** exit codes 0 (done), 1 (some files failed, the rest finished) and 2 (usage). It never writes over an input, or over an existing file without `--overwrite`. Several inputs go into a folder, with `papertidy-batch-log.txt`. `run-action` takes a `.papertidy-action.json` file or a saved Action's name (`PAPERTIDY_ACTIONS` overrides where they're read from).
  - **Fonts:** the standard 14 plus Noto Sans regular and bold. A step using any other font (a system font, Noto Serif or Mono, a script font) fails on the command line with a message naming the fonts it has.
- **Dependencies:** none new (tesseract.js, its data and the Noto fonts were already bundled).

### D-042: UX polish (M19)

- **Status:** Accepted · 2026-10-30 · M19 (owner's answers to the plan's questions 1–8, all as recommended)
- **Command palette** (View > Command Palette…, Ctrl/Cmd+K): main sends a snapshot of the live application menu (`main/menu/menu-snapshot.ts`: each runnable item's menus, label, shortcut, enabled and checked state) and runs a chosen item as a click would (`menu:run`; role items such as Quit by their position). So it covers every menu action by construction, including ones added later. The renderer adds what isn't in the menu: the tool modes and the comment and Fill & Sign tools. Text editing (Cut, Copy, Paste, Select All) is left out, since it would act on the palette's own field. Fuzzy matching is PaperTidy's own (`shared/util/fuzzy.ts`): a match in the command's name ranks above one in its menus, then tighter matches.
- **Menu items that need a document** (`NEEDS_DOCUMENT` in `main/menu/menu.ts`) are disabled while none is ready, so the menu, the palette and the shortcuts agree. Close Tab stays on (an error tab must close), as do Merge, Compare, Paste as New Page, creating and the batch tools.
- **Shortcuts** (answer 2; Help > Keyboard Shortcuts…, Ctrl/Cmd+/): a cheat sheet of every menu shortcut, the comment tools' single keys and the viewer's fixed keys, with a filter and an editor.
  - **Storage:** changes go in `settings.shortcuts`, keyed by menu item id or `tool:<id>` (`''` for none). Main applies them when it builds the menu (`withShortcuts`) and keeps the defaults for Reset.
  - **Recording:** while recording, main takes the key press in `before-input-event` before the menu sees it (so recording Ctrl+S doesn't save, on macOS too) and sends it to the editor. The page's own keydown is a second path.
  - **Rules:** a menu shortcut needs Ctrl/Cmd or Alt, or is a function key or Delete. A tool takes one letter. A conflict offers to move the shortcut. Undo, Redo, the palette's and the editor's own shortcuts are fixed. Shortcuts are written as CmdOrCtrl, so they work on every system.
- **Tool modes** (answer 3): View / Comment / Edit / Organize / Fill & Sign / Protect / Tools, one at a time (`viewer/mode-store.ts`).
  - **State:** the mode is worked out from the toolbars' own state (comment toolbar, Fill & Sign, content editing or the form designer, the organizer, redaction, the Tools panel), so the menu toggles (now mode switches), the mode bar and the palette always agree.
  - **What each mode shows:** Edit and Protect add a row of their other actions; Tools is a grouped panel of every other tool. Both run menu items, so there is one list of actions.
  - **Escape** goes back to View only when it has nothing nearer to do (a selection, a tool, a field, a dialog), and no other handler took the key.
- **UI scale** (answer 1; View > UI Size, Preferences): 80–150 % sets the root font size, which every rem-based size follows. Pages are drawn in pixels from their zoom, so 100 % zoom stays the page's physical size (S79). Electron's zoom factor was the fallback; it wasn't needed.
- **Welcome screen** (answer 6): recent files as cards with page 1, pinned files above the others.
  - **Thumbnails:** page 1 is made by the view worker (`pagePng`), two seconds after a document opens, when the window is idle. It's kept as a PNG in `userData/thumbnails/` (named by a hash of the path, at most 300 KB) and removed with its entry, on Clear Recent and at startup.
  - **Pins:** pinned files don't count toward the recent limit and survive Clear Recent.
  - **Menu:** the right-click menu is native (Open, Pin/Unpin, Show in Folder, Remove).
  - **CSP:** blob: images were already allowed (S82).
- **Tabs and split view** (answer 4): tabs drag to a new place, or move with Ctrl/Cmd+Shift+Page Up/Down. View > Split View shows two *different* documents side by side, with a divider (draggable, or arrows when focused).
  - **Active pane:** the active document is one of the two. A click in a pane activates it, and a tab chosen elsewhere replaces the active pane.
  - **Tools:** only the active pane has the mode bar and tool panels, since tools are window-wide state.
  - **Ending:** closing either document ends the split.
- **Default PDF app** (answer 5): Preferences > Make PaperTidy the Default PDF App.
  - **Windows:** opens Settings > Default apps at PaperTidy (`ms-settings:defaultapps?registeredAppUser=PaperTidy`). Windows lets only the owner choose the default. The installer registers PaperTidy's capabilities under RegisteredApplications (`scripts/installer.nsh`, ProgID `PaperTidy.Document`), so it is listed there.
  - **macOS:** shows the Finder steps (there is no API without native code).
  - **Linux:** runs `xdg-mime default papertidy.desktop application/pdf`.
- **Accessibility:**
  - **axe** (`@axe-core/playwright`, in its legacy mode, since Electron can't open the page it uses otherwise) must find no serious or critical WCAG 2.1 A/AA problem on the welcome screen, the viewer, each mode and the main dialogs, in both themes.
  - **Contrast:** muted text is `oklch(0.5 0 0)` in the light theme (it was 0.556, 4.35:1 on the muted background).
  - **Tab bar:** holds only tabs. Their close buttons are mouse targets outside the accessibility tree; Delete on a focused tab, or Ctrl/Cmd+W, closes from the keyboard.
  - **Keyboard:** the tab bar and mode bar are one tab stop each, with arrows, Home and End. F6 / Shift+F6 move between the tab bar, modes, view toolbar, sidebar and page (`focus-regions.ts`).
- **Log** (`main/app/logger.ts`): `userData/logs/papertidy.log`, local only, rotated at 2 MB with two old files kept.
  - **What it records:** startup, main's uncaught errors (`uncaughtExceptionMonitor`, which doesn't change what Electron does), unhandled rejections, crashed renderer and child processes, and the renderer's console warnings and errors (`console-message`).
  - **Privacy:** anything written as a password is hidden, and lines are limited to 300 a minute. PaperTidy never logs document text or file contents; file names and paths may appear.
  - **Help menu:** Help > Reveal Logs shows the file; Help > About PaperTidy names the versions.
- **Performance** (answer 8; `tests/e2e/perf.spec.ts`, `PAPERTIDY_PERF=1`), on the owner's Windows machine:
  - **Budgets:**
    - startup to the welcome screen under 1.5 s
    - first page of the 1500-page file under 1 s (huge images: 3 s)
    - no main-thread task over 200 ms while scrolling (rule 5)
    - searching 1500 pages under 10 s
  - **Results:** all were met before any change. Profiling found one hotspot, M19's own thumbnail encoding on the window's thread (128 ms when opening), now in the worker.
  - **What remains:** a 63 ms task when the huge-image file opens is the copy of its bytes to the worker. The renderer keeps its own copy for saving, so they can't be transferred; it's within budget.
- **Dependencies:** `@axe-core/playwright` and `axe-core` 4.14.0 (MPL-2.0), development only.

### D-043: Packaging and release (M20)

- **Status:** Accepted · 2026-10-31 · M20 (owner's answers to the plan's questions 1–7, all as recommended)
- **Targets** (`electron-builder.yml`):
  - **Windows:** an NSIS installer (`PaperTidy-Setup-<version>.exe`, per user, with the RegisteredApplications include from M19) and a portable build (`PaperTidy-<version>-portable.exe`).
  - **macOS:** dmg for arm64 and x64 (`PaperTidy-<version>-mac-<arch>.dmg`), macOS 12+. PDF document types come from `fileAssociations`.
  - **Linux:** AppImage and deb. The executable is `papertidy`, so the desktop entry is `papertidy.desktop`, which M19's xdg-mime command names. Its categories are Office and Viewer, with the PDF MIME type.
  - **Common:** artifacts are named `PaperTidy-<version>-<os>-<arch>.<ext>`. Version 0.1.0 is the first packaged release (answer 6).
- **Unsigned** (no certificates): mac `identity: null`, no hardened runtime or notarization; Windows unsigned. `docs/INSTALL.md` explains SmartScreen's Run anyway, right-click Open, Sequoia's Open Anyway, `xattr -dr com.apple.quarantine`, and the AppImage's FUSE 2.
- **Resources:**
  - **Inside the asar:** MuPDF's WASM, Tesseract's worker, cores and models, and the fonts, as since M11 and M14.
  - **Beside it in `resources/`:** `cli/` (M18), `icon.png` (the Linux window icon), and `licenses/`.
  - **Smoke test:** `packaged.spec.ts` checks all of them in the package on each OS, and that no `node_modules` sits beside the asar.
- **Icon:** `build/icon.svg`, drawn by hand (answer 7); since D-049, two stacked pages with a P on a blue tile.
  - **Rendering:** `pnpm icon` draws it on a canvas in a hidden Electron window at 16–1024 px (`build/icon.png`, `build/icons/`). MuPDF's WASM build has no SVG reader (S83), and Chromium's offscreen capture failed with `UnknownVizError`.
  - **Formats:** electron-builder makes the `.ico` and `.icns` from `icon.png`.
- **Licences** (answer 5, rule 10): every package carries `resources/licenses/LICENSE`, PaperTidy's AGPL-3.0-or-later (MuPDF requires it; the text is MuPDF's own copy), and `THIRD-PARTY-NOTICES.txt`.
  - **The notices:** every production dependency, transitive ones included, with its licence and licence text, generated by `pnpm notices` from `pnpm licenses list --prod` at each build. A header covers the OFL fonts and the Apache-2.0 Tesseract models. Electron adds its own and Chromium's.
  - **Distribution:** the public repository's source satisfies the AGPL alongside these files.
- **deb maintainer** (answer 4): "PaperTidy", with no personal name or email.
- **Smoke suite** (`@smoke`, `pnpm test:smoke:packaged`), against the package on its own OS:
  - the shell, no Node in the renderer, the CSP
  - a file from the command line, a second launch forwarding its file
  - Save, OCR, bundled fonts, a print job
  - the package's own contents, including the CLI launcher running OCR
  - CI runs only this subset on macOS and Linux; the full suite runs there later, once its platform differences are known.
- **CI** (`.github/workflows/build.yml`, answer 1):
  - **Runners and tools:** windows-latest, macos-14 (Apple silicon, both dmgs) and ubuntu-24.04; pnpm 11.5.2, Node 24.
  - **Steps:** `pnpm check`, the OS's package, the smoke suite (xvfb on Linux, with Ubuntu 24.04's user-namespace restriction lifted for Chromium's sandbox), and the installers uploaded as artifacts for 30 days.
  - **Permissions and runs:** read-only; nothing is published. It runs on push to main, pull requests and by hand. `pnpm ci:smoke` repeats it locally.
  - **Not yet run:** the owner creates the private repository and pushes. Until then, CI and the macOS and Linux packages are unverified.
- **Local Linux build** (answer 3): none. CI builds and tests macOS and Linux.
- **D-012 amended** (answer 2): the test hooks stay in release builds, behind `--papertidy-test-hooks`, so the packaged E2E tests check the real artifact.
- **Dependencies:** none new.

### D-044: Review follow-ups (M21)

- **Status:** Accepted · 2026-10-31 · M21 (owner's answers to the plan's questions 1–6, all as recommended). These are the five follow-ups earlier modules had left for M19 and M19 didn't do, found by the review after M20.
- **Render-cache budget:** Preferences > Memory for drawn pages, 256 MB to 4 GB (M1's `renderCacheMB`, applied at once).
- **Select All** (answer 2): Ctrl/Cmd+A in the page area and Edit > Select All select the whole document's text, as Acrobat does: from the first page with text to the last.
  - **Long runs:** loading page text for a long selection (copying, marking up) shows progress with Cancel after 200 ms (rule 5).
  - **Markup:** marking up more than 50 pages asks first.
  - **Drawing:** only visible pages draw the selection, so 1500 pages are no slower to select.
- **Context menus** (answer 1): Radix `ContextMenu` from the bundled `radix-ui`, themed and keyboard-accessible (Shift+F10 and the Menu key open it). They're **not modal**: a modal one hides the rest of the window from screen readers while it stays focusable (axe: aria-hidden-focus). Each item runs the same action as its menu command.
  - **Page area:** on selected text, on an annotation (selected first), or on the page.
  - **Thumbnails and organizer pages:** the page actions.
  - **Tabs:** Close, Close Others, Show in Folder (`files:reveal`, granted files only), Copy Path.
  - **Hit testing:** annotation overlays let the pointer through to the page, so the page's own hit test (registered per document by the annotation pointer handler) finds the annotation under a right-click.
- **Marquee** (answer 3): in Comment mode with the Select tool, a drag from blank page space draws a box and selects the annotations it touches on that page. Blank means no annotation hit and no text within text selection's 24 pt start tolerance. Replies and pop-ups go with their parents; Shift adds.
- **Vertices** (answer 6): a selected polyline or polygon shows a handle per vertex instead of box handles.
  - **Editing:** drag a handle, or focus it and use the arrows (Shift: 10 pt). Each move is one "Move Vertex" undo step, `setVertices` (S86: MuPDF keeps the style and redraws).
  - **Not included:** adding or removing vertices.
- **Annotation clipboard** (answer 4): PaperTidy's own, in memory for the session.
  - **What a copy is** (S85): a one-page PDF of grafted annotation dictionaries, appearances included, so it works between documents in different workers and copies image stamps, signatures and ink exactly.
  - **What's left out:** /P, /Popup, /IRT, /Parent, /StructParent and /OC; the name is made anew. The page records the source page's transform, so a paste can put the group where it was.
  - **Paste:** grafts them onto the current page, places the group in page space and keeps it on the page. It re-syncs MuPDF's page cache (S37). Pasting on the copy's own page offsets each paste by 10 pt; on any other page, the copy lands where it was.
  - **Cut** deletes only once the copy has succeeded.
  - **Not copied:** form fields and links.
- **Merge, non-PDF** (answer 5): images become one page each at their own size (as Create PDF from Images), and Office documents go through LibreOffice when it's installed (`convert:officeFileToPdf`, for a file the Merge dialog granted). Dropping files on Merge still takes PDFs only (D-013).
- **Dependencies:** none new.

### D-045: Editing existing text (X1, experimental)

- **Status:** Accepted · 2026-11-02 · X1 (owner's answers to the plan's questions 1–5, all as recommended).
- **Unit:** one line at a time, as MuPDF's structured text has it (Edit Content > Edit the page's text). Clicking a line opens a one-line editor over it with a verdict before anything changes: **Edits in place** (in its own font and size), or **Replaced: closest font X** with the reason.
- **The text-state interpreter** (`engine/content/text-state.ts`, S87) runs the page's text operators (Tj, TJ, ', "; Tc Tw Tz TL Tf Tr Ts; Td TD Tm T*; q/Q/cm; form XObjects, not editable) and places every glyph. Text state is graphics state: q/Q save it and it outlives ET.
  - **Fonts** are read from their dictionaries (`pdf-font.ts`): code length (simple fonts 1 byte, Type 0 only with Identity-H), widths (/Widths, /W and /DW, a Type 3's FontMatrix; for an unembedded standard 14 without widths, MuPDF's own metrics), and characters (ToUnicode, else the encoding with /Differences through glyph names).
  - **Not read:** other CMaps, vertical writing, simple fonts with no widths that aren't standard 14. Those lines are replaced.
  - **S87:** on 11 text fixtures (about 45,000 glyphs), every glyph lands within 0.5 pt of structured text's origin.
- **In place** (S88): the line's characters are matched to glyphs (within 0.5 pt; a ligature's later letters lie within its advance). It edits in place when one run of operations, in one BT, drew exactly that line, in one readable font and style, with only line moves and unchanged text state between them, and not in a form or Type 3 font.
  - **Writing:** the first operation becomes a TJ of the new codes (its leading adjustment kept; a quarter-em gap for a space the font has none of). The others keep only their side effects (' and " still move to the next line and set Tw/Tc). A last adjustment puts the pen back where the old text left it, so text after it in the same BT doesn't move. Kerning inside the old line is not kept.
  - **Which characters:** those with a code in the font, and, for an embedded font, a glyph that actually draws. Each candidate is drawn with the document's own font program in a scratch page and kept if it leaves ink, so a subset offers only the glyphs it kept (answer 4: when unsure, replace).
- **Replaced** (S89, answers 2 and 3): every glyph of the line (spaces too) goes by text-only redaction: a Redact annotation over the middle 40 % of each glyph's box, applied with black boxes off, images and line art NONE, text REMOVE. The new text is a PaperTidy text box on the same baseline, along the line's direction, in the line's size and colour.
  - **Closest font** (`shared/text/font-match.ts`): the same family by name (subset prefix and style suffixes dropped) among the bundled Noto and this computer's embeddable fonts (M8's licence rule); then the standard 14 by name or by style (serif, mono, sans) when the text is WinAnsi, or Noto by style; in the line's weight and slant. The editor asks the engine which candidate can show the text and says so before Enter, including "No font PaperTidy has can show this text".
  - **Pending marks:** redaction applies every mark on a page, so a replacement is refused while the page has redaction marks (REDACTIONS_PENDING). In-place edits don't need it.
  - **Links stay** (review after X2): MuPDF deletes the links under its marks, so each one it drops goes back into /Annots. Annotations other than links were never touched.
- **What may be rewritten in place:** every glyph the line's operations draw must be on the line, except a space. A glyph whose character the font doesn't name counts as other text (review after X2), so such a line is replaced.
- **One undo step,** "Edit Text" (`replaceTextLine`, re-synced like other commands that touch annotations, S37).
- **The old text is gone from the file:** the edit sets `removedContent`, so the next save is full (an incremental save would keep the old content stream in the earlier revision). For signed documents this makes it signature-breaking ('rewrite').
- **From the keyboard** (after the review after X2; owner's answers: one tab stop, focus to the first line, back to the same line, across pages):
  - **The line group:** while the tool is on, the page's lines are a group of buttons ("Lines on page 3", "Line 2 of 14: …") with one tab stop, like the tab and mode bars (D-042). The group is drawn for the current page, or for the page a focus request names (`lineFocus`).
  - **Keys:** Up and Down move line by line and on to the next or previous page with text (up to 50 pages away); Page Up and Down jump a page; Home and End go to the page's first and last line. The viewer scrolls the line into view.
  - **Enter or Space** opens the line's editor; on text PaperTidy added, its own text-box editor. Choosing the tool with Enter or Space moves focus to the current page's first line.
  - **Coming back:** closing either editor sends focus back to the line, found again by its box (nearest middle), once the page's text has reloaded after the edit.
  - **The mouse** is unchanged: the buttons let clicks through.
- **Session marker** (answer 5): a replaced line's text box has an amber outline and a "Replaced" tag on hover, with the font it was set in, until PaperTidy closes. Clicking text PaperTidy added, with the Edit Text tool, opens its own text-box editor.
- **Dependencies:** none new.

### D-046: Higher-fidelity PDF → Word (X2)

- **Status:** Accepted · 2026-11-02 · X2 (owner's answers 1–5, all as recommended).
- **The investigation** (before building, as the roadmap asked). Four routes were measured on three PDFs (a report with a ruled table, a list and two columns plus an invoice; `export-structure`; `text-features`), for words kept in order, Word styles, tables and columns:
  - **PaperTidy's own writer (M14):** 94–100 % of words, real Heading styles; no tables (rows became lines) and no columns.
  - **MuPDF's DOCX writer** (Artifex "extract"): not in the WASM build ("DOCX/ODT writer not enabled"). Tried through PyMuPDF 2.0, it kept only 59–84 % of words (it dropped list items and lines), had no styles, and wrote a table without the `w:tblGrid` DOCX requires. Rejected: it would also mean building MuPDF's WASM ourselves.
  - **pdf2docx 0.5.13** (Python, MIT): 94–100 % of words, every table (ruled and not) and columns, but no styles (fixed sizes and exact line spacing). It needs Python, PyMuPDF and OpenCV installed. Not used (answer 4), but its methods were the model for PaperTidy's.
  - **Word:** unattended automation hung behind a hidden dialog; Windows and Mac only. Rejected.
  - **LibreOffice:** not measured (not installed); its PDF import makes positioned frames.
- **Decision** (answers 1–2): extend PaperTidy's export model and writers, keeping flowing, editable output with Word's own styles. No "keep layout" mode.
- **Ruled tables:** MuPDF's own table finder (structured text with `table-hunt`; `vectors` reports drawn rules) gives each table's grid and, per cell, flags for a line on its left (4) and top (8) edge (16: it has text). A missing line inside the grid merges cells.
  - **Text** comes from the ordinary pass, each character to the cell its middle falls in.
  - **Cost:** the finder runs only on pages that draw 4 or more vector paths.
- **Tables without lines:** rows of text that share a vertical middle, at least 3 rows of at least 2 cells, no more than 2.5 lines apart, falling into at least 3 columns (each used by half the rows), with short cells (40 characters at most, 4 words on average). This is pdf2docx's "stream table" idea, made stricter: two-column label lists, bullets and prose columns stay paragraphs.
- **Header rows:** leading rows whose text is all bold, at most 3; a table bold throughout has 1 (review after X2). Repeated on each page in Word (`w:tblHeader`), `<thead>` in HTML.
- **Across pages:** a table ending one page and one starting the next, with the same columns (within 3 pt), are one table. The next page's repeated header goes, and the page marker moves after the table.
- **Page columns:** text blocks narrower than 60 % of the text width, falling in 2 or more x bands of 3 lines or more that stand side by side. They're read band by band, top to bottom.
- **Writers:**
  - **Word:** tables with the PDF's column widths (fitted to the 6.5 in text column), single borders when ruled, `gridSpan` and `vMerge`, and a paragraph after each table (Word joins tables that touch). Page columns are continuous sections with `w:cols`.
  - **HTML:** tables with `colspan`/`rowspan` and bordered when ruled; columns as CSS `column-count`.
  - **Markdown:** pipe tables, the first row as header; a merged cell's text in its first cell; columns read in order (answer 3).
- **Still experimental** (answer 5): Word export keeps the label until the owner has tried it on real files.
- **Verified outside PaperTidy:** python-docx 1.2.0 reads every table (rows, columns, merged header) and section. Throwaway environment, as in M14.
- **Dependencies:** none new.

### D-047: MuPDF guarded against errors and hostile nesting (before going public)

- **Status:** Accepted · 2026-12-29 (owner approved the security fixes before sharing the app).
- **Found by** opening damaged and hostile PDFs (S91):
  - MuPDF's own errors leave WASM as JavaScript exceptions, which skip the code that gives C stack space back. Each leaked 64 bytes of a 64 KB stack: after about 965 errors in one worker, memory was corrupted. A refused file, or a page that doesn't exist, was enough. PaperTidy showed "damaged" and went on using that worker.
  - Nothing stops C code running past the stack: one file, with forms nested 3,000 deep, did it alone.
  - MuPDF 1.28.6 does the same.
- **The guard** (`shared/util/wasm-guard.ts`, in `load-mupdf.ts`; the renderer and the CLI compile the module through it):
  - The stack pointer is the module's only global, not exported. One export is added to the module's bytes as it loads; the file on disk is MuPDF's own. If a later build has another shape, nothing is changed and a unit test fails.
  - Every call that throws puts the stack pointer back.
  - The stack moves to a 32 MB block. JavaScript's stack then runs out first, which is an error, not damage; MuPDF's own nesting checks get to work too.
  - After a trap, or JavaScript's stack running out inside WASM, every later call throws (`WORKER_CRASHED`) and the host replaces the worker. Nothing is read or saved from such memory. Freeing objects of a stopped engine does nothing.
- **Cost:** 1.6 ms at start, about 4 % on text extraction, none measured on rendering.
- **PaperTidy's own code:** the content parser stops at 256 levels of nesting and words over 1,024 characters; attachments are listed by a walk that visits each node once.
- **Kept in the tests:** `tests/support/hostile-pdfs.ts` (24 hand-made files, and repeatable random damage). 1,500 damaged files on every run; 24,000 were checked (`PAPERTIDY_DAMAGED` sets the number).
- **The CLI** uses one engine for all its files: after a file that stops it, the rest of that run fails with a message.

### D-048: What ships can't be driven (before going public)

- **Status:** Accepted · 2026-12-29.
- **Fuses** (`electron-builder.yml`): no `NODE_OPTIONS`, no `--inspect`, only the asar and only if its hash matches, no extra `file://` privileges, encrypted cookies. **RunAsNode stays on:** the `papertidy` command runs on it, so the program can still be used as a plain Node, as before.
- **Chromium's remote debugging** switches are dropped at start.
- **Test switches** (`--papertidy-test-hooks`, `PAPERTIDY_SOFFICE`, `PAPERTIDY_E2E_PRINT`) count in a package only when Node's inspector is attached (`main/app/under-test.ts`), which the fuse rules out in what ships.
- **Testing the package:** `pnpm test:e2e:packaged` makes a copy with that one fuse on (`scripts/testable-copy.ts`), so the code and resources tested are the shipped ones. `packaged.spec.ts` checks the shipped program itself: its fuses, and that neither debugging port opens.
- **Offline, shown:** `offline.spec.ts` reads Chromium's network log: no request, no host looked up (with a control that the log does see one). It first recorded only from the open window on, and so missed a lookup at startup (D-052). Spell checking is off, since Electron downloads dictionaries where the system has no checker.
- **Keychain:** the async `safeStorage` calls; the old ones go in Electron 46. What they sealed still opens (checked).
- **MuPDF stays at 1.28.1:** in 1.28.6 any save, crash-recovery ones included, empties the undo history; nothing in between was published. CVE-2026-112036 (a double free, up to 1.28.5) is in signature locking, which PaperTidy never calls (D-007).
- **Windows only** for the first release (owner, 2026-12-29). The macOS and Linux code stays; Electron's minimum is macOS 13 since 44, to set in `electron-builder.yml` when macOS comes back.

### D-049: Renamed PaperTidy (before going public)

- **Status:** Accepted · 2026-12-29 (owner's choice). Called Folio until then; another PDF editor has that name. No app, GitHub account or .com/.app site called PaperTidy was found (not a trademark search).
- **Renamed:** the app, installer, icon, `papertidy` command, `papertidy://` scheme, code and docs. `appId` is `app.papertidy.desktop`, so PaperTidy installs beside Folio and doesn't replace it.
- **Kept, so files made before still work:**
  - the markers in PDFs: `/FolioSig`, `/FolioSignature`, `/FolioContent`, `/FolioOCR`, `/FolioWatermark`, `/FolioTransform`, and resource names `FolioC…`
  - the header of saved signature files (`FOLIOSIG1`)
  - exported Actions say `papertidy-action`; `folio-action` is still read
- **The test PDFs keep their wording** ("Hello Folio", passwords such as `folio-user`): tests measure that text.
- **First start** (`main/app/carry-over.ts`): copies Folio's settings, recent files, signatures, Digital IDs, stamps, Actions and OCR languages, with Chromium's `Local State`, which holds the key that opens them. Folio's folder is only read. Its `recovery` folder isn't copied. `carry-over.spec.ts` shows a signature saved under the old name opening under the new one.
- **Public documents:** `README.md`, `SECURITY.md`, `docs/INSTALL.md` (Windows; macOS and Linux as "not released").
- **Releases** (`.github/workflows/release.yml`): a tag `v<version>` audits, checks, builds and smoke-tests on Windows, then makes a **draft** with `SHA256SUMS.txt`; the owner publishes it. Actions are pinned to commits, here and in `build.yml`.

### D-050: Check for Updates opens the download page

- **Status:** Accepted · 2026-12-29 (part of the plan the owner approved).
- **Help > Check for Updates…** names the installed version and offers to open the project's latest release in the browser. **About** has a Source Code button (the AGPL asks for the source to be offered). Both addresses are constants in `shared/constants.ts`; the app sends no request itself (rule 7).
- **Not done:** checking or updating by itself. It would need the network without being asked, and updates that install themselves should wait until the builds are signed.

### D-051: Tidied for readers (before going public)

- **Status:** Accepted · 2026-12-29 (owner approved the plan).
- **Folders:** `src/main`, `src/engine` and `src/shared` were flat, with over 40 files each; they're grouped by subject now. `src/renderer` already was.
- **Files split**, their code moved as it was: `menu.ts` (one file per menu), `ipc-handlers.ts` (one per area, with `context.ts` for what they share), `App.tsx` (tab bar, document panes, welcome screen, error panel), `PageDialogs.tsx` (one per dialog).
- **Left whole on purpose:** `engine/edit.ts` (one table of every undoable command) and `engine/engine.ts` (one worker's interface).
- **Documents:** `ARCHITECTURE.md` and `CONTRIBUTING.md` for newcomers; the module log and roadmap moved to `docs/development/`.

### D-052: No proxy lookup; what the first CI run found

- **Status:** Accepted · 2026-12-29.
- **Proxy lookup:** by default Windows finds its proxy by itself, and Chromium then asks the local network for one at every start: a DHCP query and a lookup of the name `wpad`. PaperTidy did this too, on every version so far. No document data was in it, but it broke rule 7, and on a hostile network the answer could have named a proxy. PaperTidy now starts with `no-proxy-server`.
- **Create PDF > From Web Page…** is the one user of the network. Its throwaway session asks for the system's proxy settings (`setProxy({ mode: 'system' })`), so it still works where a proxy is needed.
- **Test:** `offline.spec.ts` now records from the first moment of the process to its end, twice: with the machine's own proxy settings, and with proxy detection asked for (`--proxy-auto-detect`), where the search waits for the test's own request. So it fails without the fix on any machine.
- **Packages under test wait for Playwright** (`testToolAttached` in `main/app/under-test.ts`). Playwright holds an app back while it attaches only when it runs from source; with a package the two raced, and Playwright sometimes waited for ever while the app was up and its page loaded. This does nothing in what ships.
- **CI builds Windows only** until the other systems are released. Known from the first run, for then:
  - **Linux:** `tests/fixtures/fake-soffice.cjs` needs its executable bit; `security.test.ts` expects a backslash in an address to be refused, but there it's an ordinary character in a file name, inside the folder.
  - **macOS:** GitHub refused the `macos-14` runner; use a newer one.

### D-053: The first release, 0.1.0

- **Status:** Accepted · 2026-12-30. Windows only; the version stays 0.1.0, as first packaged (M20).
- **Notes:** a version's section of `CHANGELOG.md` is its release notes. The workflow stops early if there's none.
- **Support:** `.github/FUNDING.yml` puts GitHub's Sponsor button on the repository.
- **Build tools:** a full audit named 36 vulnerabilities, two critical, in tools that don't ship. Vite is now 8.3.8, and `overrides` in `pnpm-workspace.yaml` move `cross-spawn`, `fast-uri` and `semver` to fixed versions.
  - **Left:** `tar` 7, whose fixes are in a new major version, and `minimatch`. electron-builder uses `tar` to unpack its own downloads, and it and the linter use `minimatch` on the project's own patterns, so neither reads a stranger's data. Drop the overrides once the tools ask for fixed versions themselves.
- **Speed limits in tests** are ten times looser on CI (`tests/support/timing.ts`): the first two release builds stopped on a chance failure and a slow machine, not on the app.

### D-054: The landing page

- **Status:** Accepted · 2026-12-30. Plain HTML, CSS and one small script in `site/`; no framework, no build step. GitHub Pages serves it (`.github/workflows/site.yml`).
- **Privacy:** the page loads nothing from other sites and sets no cookies, like the app.
- **Pictures** are the real app with made-up documents. The icons are Lucide's, the app's own set (`site/img/icons-licence.txt`).
- **With each release,** update the version in the page's download section.

### Amendments to D-014 (viewer) from M2

- **Fit modes** (fit width / fit page) refit when chosen, on resize, and on layout or rotation changes. They don't refit while scrolling through mixed page sizes, except per page in single-page mode.
- **After a jump, the target page stays current until the reader scrolls**, even near the document end where it can't reach the top.

---

## Coordinate spaces

Verified by spike S7 (`tests/spikes/coordinates.spike.test.ts`) on the `rotatedCropped` fixture: `/Rotate` 0/90/180/270, a CropBox, an offset MediaBox, and rotate + crop.

**MuPDF page space:**
- origin at the top-left of the visible box (CropBox, otherwise MediaBox)
- y increases downward; 1 unit = 1 pt
- **`/Rotate` already applied**, so a `/Rotate 90` Letter page is 792 × 612
- `Page.getBounds()` is always `[0, 0, w, h]`

**PDF user space:** what's written in the file (raw `/Rect`, `/MediaBox`, content streams): y up, any origin, unrotated. `PDFPage.getTransform()` maps PDF user space to page space. Examples:
- `[1,0,0,-1,0,792]` for a plain Letter page
- `[1,0,0,-1,-50,752]` with CropBox `[50 40 562 752]`
- `[0,1,1,0,0,0]` for `/Rotate 90`

**Screen pixels:** page space × `viewMatrix(zoom × dpr, viewRotation)`, shifted so the bitmap's top-left is (0, 0) (`renderBox`). The engine renders with the same functions from `src/shared/geometry.ts`, so `pageToPixel`/`pixelToPage` match the bitmap exactly.

| API | Space | `/Rotate` applied? | CropBox/MediaBox offset applied? | Verified by |
|---|---|---|---|---|
| `Page.getBounds` | page space | yes | yes (origin is 0,0) | S7 bounds table |
| `Page.run` / `toPixmap` matrix | page space → device | yes | yes | S7 glyph-hit test, 4 view rotations |
| `StructuredText` quads, `Page.search` | page space | yes | yes | S7 glyph-hit test |
| `PDFAnnotation.getBounds`, `setRect`, quads, ink, vertices | page space | yes | yes | S7 annotation test |
| `PDFAnnotation.getRect` | page space; throws for markup types | yes | yes | S7 |
| `Page.createLink` / `Link.getBounds` | page space | yes | yes | S7 link test |
| `PDFPage.setPageBox` | **page space** (converted to user space on write) | yes | yes | S7 setPageBox test |
| raw PDFObject `/Rect`, `/CropBox`, content streams | PDF user space | no | no | S7: `getTransform()` maps raw `/Rect` to `getBounds()` |
| `DocumentWriter` device | page space (y down) | n/a | n/a | non-Latin fixture |

---

## Dependencies

| Package                                                                                                 | Version                                         | License           | Why                                                             | Module | Added   |
| ------------------------------------------------------------------------------------------------------- | ----------------------------------------------- | ----------------- | --------------------------------------------------------------- | ------ | ------- |
| mupdf                                                                                                   | 1.28.1 (exact)                                  | AGPL-3.0-or-later | The only PDF engine                                             | M0     | slice 4 |
| react, react-dom                                                                                        | 19.3.1                                          | MIT               | UI                                                              | M0     | slice 1 |
| zustand                                                                                                 | 5.0.15                                          | MIT               | UI state                                                        | M0     | slice 1 |
| lucide-react                                                                                            | 1.59.0                                          | ISC               | Icons                                                           | M0     | slice 1 |
| radix-ui                                                                                                | 1.8.1                                           | MIT               | Accessible primitives behind shadcn/ui                          | M0     | slice 1 |
| class-variance-authority                                                                                | 0.7.1                                           | Apache-2.0        | shadcn/ui component variants                                    | M0     | slice 1 |
| clsx, tailwind-merge                                                                                    | 2.1.1, 3.7.0                                    | MIT               | `cn()` class helper for shadcn/ui                               | M0     | slice 1 |
| electron (dev)                                                                                          | 45.8.2 (current stable, 2026-12) | MIT               | Desktop shell                                                   | M0     | slice 1 |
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
| comlink | 4.4.2 | Apache-2.0 | Typed RPC to the view and job workers | M0 | slice 4 |
| sonner | 2.0.8 | MIT | Toasts | M0 | slice 7 |
| @axe-core/playwright, axe-core (dev) | 4.14.0 | MPL-2.0 | Accessibility checks in E2E (M19): WCAG 2.1 A/AA, no serious or critical problems allowed. Tests only; nothing ships | M19 | slice 8 |
| tsx (dev) | 4.23.15 | MIT | Runs TS scripts (`pnpm fixtures`, `test:e2e:packaged`). Its esbuild postinstall is allowed in `pnpm-workspace.yaml` | M0 | slice 5 |
| @fontsource/dancing-script, @fontsource/great-vibes, @fontsource/caveat | 5.3.0 | OFL-1.1 (fonts and packages) | Handwriting fonts for typed signatures; only the Latin 400 woff2 files are bundled, served locally (rule 7) | M7 | slice 1 |
| @expo-google-fonts/noto-sans, @expo-google-fonts/noto-serif, @expo-google-fonts/noto-sans-mono | 0.4.2 | MIT (packaging) and OFL-1.1 (fonts) | TTF fonts to embed in added text (M8): MuPDF has only the standard 14 built in and can't read woff2. Only regular, bold, italic and bold italic (Mono: regular, bold) are bundled, about 5.4 MB | M8 | slice 1 |
| @signpdf/signer-p12 | 3.3.0 (exact; 4.0.0, 4 days old at M9, needs Node ≥ 22) | MIT | Makes the CMS for a PDF signature from a `.p12` (main process only, D-007); brings `@signpdf/utils` 3.3.0 (MIT) | M9 | slice 1 |
| @electron/fuses (dev) | 1.8.0 (electron-builder's own version) | MIT | Reads and sets the packaged app's fuses in the packaged tests (D-048) | D-048 | – |
| node-forge | 1.5.0 (2026-12: nine more advisories, one high) | BSD-3-Clause OR GPL-2.0 (used under BSD-3-Clause) | PKCS#12 reading and writing, self-signed certificates; `@signpdf/signer-p12`'s peer | M9 | slice 1 |
| pkijs, asn1js | 3.4.3, 3.1.0 | BSD-3-Clause | Verifies signatures (CMS) and certificate chains with WebCrypto (D-007); pulls in pvtsutils, pvutils, bytestreamjs (MIT) and @noble/hashes (MIT) | M9 | slice 1 |
| @types/node-forge (dev) | 1.3.14 | MIT | Types | M9 | slice 1 |
| tesseract.js (and tesseract.js-core) | 7.0.0 | Apache-2.0 | OCR (M11), in Web Workers in the renderer. Only `worker.min.js` and the three LSTM-only core builds ship (copied by `scripts/vite-tesseract.ts`, about 12 MB). Pulls in bmp-js, is-url, node-fetch, regenerator-runtime, zlibjs, opencollective-postinstall (MIT), idb-keyval, wasm-feature-detect (Apache-2.0); its postinstall (a banner) is denied in `pnpm-workspace.yaml` | M11 | slice 1 |
| @tesseract.js-data/eng, deu, fra, spa, ita, por, nld | 1.0.0 | MIT (packaging); the models are Tesseract's tessdata (Apache-2.0) | Bundled OCR languages (M11): only the `4.0.0_best_int` (LSTM) models ship, about 12 MB together | M11 | slice 1 |

Notes:
- The shadcn CLI (`pnpm dlx shadcn@4.22.0 add ...`) has twice added an unrelated npm package called `cn` when it couldn't resolve `@/lib/utils`. Check `package.json` after every `shadcn add`.
- electron-winstaller's postinstall is denied (we build NSIS, not Squirrel).
- The package has no `node_modules` (`electron-builder.yml`): every runtime dependency must be bundled. The renderer's always were; main's are too since M9 (`build.externalizeDeps: false` in `electron.vite.config.ts`). Check `out/main/index.js` requires only Node built-ins and `electron`.
