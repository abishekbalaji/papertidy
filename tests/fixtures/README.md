# Test fixtures

## Generated (`generated/`, not committed)

`pnpm fixtures` builds these with MuPDF.js (`scripts/fixtures/generate.ts`). Vitest and Playwright regenerate them automatically when `generated/manifest.json` is missing or its version is stale. Each fixture's known facts (page count, text, passwords, secrets with their rects) are in the manifest, and `tests/engine/fixtures.test.ts` checks them.

| Fixture | File | What it covers |
|---|---|---|
| simple | simple.pdf | Two text pages, a title |
| pages500 / pages1500 | pages-500.pdf / pages-1500.pdf | Long documents with an outline |
| mixedSizes | mixed-sizes.pdf | A4, Letter, Legal, A3 landscape, a business card, a 200 in banner |
| rotatedCropped | rotated-cropped.pdf | `/Rotate` 0/90/180/270, a non-zero CropBox, an offset MediaBox, rotate + crop |
| userPassword | encrypted-user.pdf | AES-256; user `folio-user`, owner `folio-owner` |
| ownerRestricted | owner-restricted.pdf | No user password; owner `folio-owner`; no permissions granted |
| forms | forms-all-fields.pdf | Text (single, multiline, comb, maxlen), checkbox, radio group, combo, list box, signature, push button |
| formsExtra | forms-extra.pdf | Two pages with `/Tabs R`: required, read-only, custom check-box value, radio group, multi-select list, editable combo; field and document JavaScript that must never run (M6) |
| xfaHybrid | xfa-hybrid.pdf | An AcroForm with an `/XFA` part whose data differs (M6) |
| xfaPure | xfa-pure.pdf | A pure XFA form: no AcroForm fields, `/NeedsRendering` (M6) |
| annotated | annotated.pdf | Highlight, ink, square, free text, a note with a reply (IRT), an Approved stamp |
| foreignAnnots | foreign-annotations.pdf | Annotations as other apps write them: own appearances (magenta square with a cloudy border, multiply highlight), a file attachment, a caret, a note with a pop-up, a reply and a review state, a locked free-text box, ink without `/AP` (M4) |
| outline | outline.pdf | Two-level outline |
| attachments | attachments.pdf | notes.txt, data.csv |
| scanned | scanned-image-only.pdf | Text pages rasterized at 150 dpi; no text layer |
| scan300 | scan-300dpi.pdf | One text page scanned at 300 dpi grey (M11) |
| scanSkewed | scan-skewed.pdf | The same, tilted 3° (deskew) |
| scanUpsideDown | scan-upside-down.pdf | The same, upside down (auto-rotate) |
| scanRotatePage | scan-rotate-90.pdf | Stored sideways on a page with `/Rotate 90`, shown upright |
| scanFaint | scan-faint.pdf | Faint ink on grey paper with noise (contrast boost, confidence report) |
| scanWithLayer | scan-with-layer.pdf | With another program's invisible (`3 Tr`) text layer of wrong words (force redo) |
| scanPhoto | scan-photo.pdf | Three 300 dpi colour scans saved losslessly (paper texture, noise, a photo): M12 Balanced acceptance |
| exportStructure | export-structure.pdf | Title, two heading levels, bold/italic, lists, a hyphenated line, an image, two columns: M14 export |
| (images) | images/*.png, .jpg, .bmp, exif-1…8.jpg | Sample images, upright a red block top-left; the EXIF ones stored turned: M14 |
| properties | properties.pdf | Full Info and XMP, tagged, embedded/subset/non-embedded fonts, mixed page sizes: M13 |
| linearizedFlag | linearized-flag.pdf | First object is a /Linearized dictionary (detection): M13 |
| bloated | bloated.pdf | Every image kind and waste Optimize meets (duplicates, CMYK, Indexed, soft mask, Decode, 1-bit, stencil, unused resources, form and stamp images, XMP): M12 |
| hugeImages | huge-images.pdf | 8000×8000 and 12000×6000 RGB images (~80 MB file) |
| vectorHeavy | vector-heavy.pdf | 80k short contour segments + 3k small filled shapes (render speed, S2) |
| vectorPathological | vector-pathological.pdf | 30k page-spanning Béziers; tens of seconds to render (stuck-render handling, M1) |
| organizer | organizer.pdf | Six pages: links (explicit and a `/Names` destination), a two-level outline, page labels (i, ii, 1…), form fields on pages 2, 3 and 5, a note with a pop-up and a reply, a highlight, an attachment, `/Lang` (M5 page operations) |
| links | links.pdf | Internal Fit/XYZ links, https, mailto, a broken link, a JavaScript link, a link on a rotated page |
| textFeatures | text-features.pdf | Ligatures, end-of-line hyphens, two columns, rotated text, a /Rotate 90 page, an image-only page (M2) |
| secrets | secrets.pdf | Secret strings in text, hidden text, image pixels, vector art, metadata, an annotation |
| sanitize | sanitize.pdf | Hidden content (M10): invisible (`3 Tr`), white, off-page and covered text; a layer that is off (marked content and a form); scripts (name tree, open action, page and link actions); an attachment; XMP, Info, PieceInfo; a note; a field. Visible text, a visible layer and a web link must stay |
| nonLatinGenerated | non-latin-generated.pdf | Cyrillic, Greek, Polish |
| textEditStandard | text-edit-standard.pdf | Unembedded standard-14 fonts (WinAnsi): four families, a coloured line, accents, a paragraph in one BT; a /Rotate 90 page, an offset CropBox (X1) |
| textEditEmbedded | text-edit-embedded.pdf | Noto Sans as a subset Type 0 (Identity-H, ToUnicode), Latin and Greek; Noto Serif as a subset simple TrueType (X1) |
| textEditMixed | text-edit-mixed.pdf | TJ kerning, T*/'/" in one BT, Tc/Tw, Tz, Ts, Tm scaled and rotated, cm, a form XObject, a Type 3 font, a line in two fonts (X1) |
| textEditOverlap | text-edit-overlap.pdf | Lines touching an image, a rule, a filled panel, and each other (X1) |
| exportTables | export-tables.pdf | Tables for export (X2): ruled with a bold header, unruled with right-aligned numbers, a header cell spanning three columns, a ruled table continuing onto the next page with its header repeated; a list, prose and label lines that are no tables |
| exportColumns | export-columns.pdf | A full-width heading over two columns, then three columns (X2) |
| truncated | truncated.pdf | simple.pdf cut at 55% |
| notPdf | not-a-pdf.pdf | Text with a .pdf extension |
| signed | signed.pdf | simple.pdf signed by a self-signed RSA ID (Grace Hopper), visible box on page 1 (M9) |
| signedChained / testRootCa | signed-chained.pdf / test-root-ca.cer | Signed by Ada Lovelace, issued by Folio Test Root CA; the root's DER certificate to trust in tests (M9) |
| signedTampered | signed-tampered.pdf | signed.pdf with one signed byte changed by hand: integrity fails (M9) |
| signedAnnotated | signed-annotated.pdf | signed.pdf plus a note, saved incrementally: intact, annotations changed (M9) |
| signedChanged | signed-changed.pdf | signed.pdf with page 1's content replaced in a later update: intact, content changed (M9) |
| signedTwice | signed-twice.pdf | Two signatures in two revisions (M9) |

Signed fixtures use PaperTidy's own signing code, with keys made fresh on each generation. Nothing secret is committed.

## Digital IDs (`identities/`, committed)

Made with OpenSSL 3.2.4 for M9; they are test keys only. Passphrase `folio-test`.

| File | What it is | Made with |
|---|---|---|
| openssl-modern.p12 | RSA-2048, self-signed (OpenSSL Modern Test), OpenSSL 3 defaults (AES-256-CBC, PBKDF2, SHA-256 MAC) | `openssl req -x509 -newkey rsa:2048 …` then `openssl pkcs12 -export` |
| openssl-legacy.p12 | The same key and certificate, legacy encryption (3DES, RC2) | `openssl pkcs12 -export -legacy` |
| openssl-ec.p12 | P-256 elliptic-curve key (PaperTidy refuses it: RSA only) | `openssl ecparam -name prime256v1 -genkey` … `pkcs12 -export` |
| openssl-cert-only.p12 | The RSA certificate with no private key | `openssl pkcs12 -export -nokeys` |

## Manual (`manual/`, committed, each with source and license)

Still needed. MuPDF's WASM build has no CJK or RTL fonts, so these can't be generated.

| Need | Status | Source | License |
|---|---|---|---|
| A real scanned document | missing | | |
| A real corrupted/truncated file | missing (generated stand-in exists) | | |
| Non-Latin: CJK and RTL (Arabic/Hebrew) with embedded fonts | missing (Cyrillic/Greek generated) | | |
| A PDF with XFA (pure and hybrid) | missing | | |

## Committed images (`images/`)

Tiny samples in formats MuPDF reads but can't write, and WebP (which Chromium decodes for PaperTidy), each 80 × 40, white with a red block top-left. Made with Pillow 12.2 by PaperTidy's developer for these tests (M14); no third-party content.

| File | Format |
|---|---|
| sample.tif | TIFF, LZW |
| sample.gif | GIF |
| sample.jp2 | JPEG 2000 |
| sample.webp | WebP, lossless |
