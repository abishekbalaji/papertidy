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
| hugeImages | huge-images.pdf | 8000×8000 and 12000×6000 RGB images (~80 MB file) |
| vectorHeavy | vector-heavy.pdf | 80k short contour segments + 3k small filled shapes (render speed, S2) |
| vectorPathological | vector-pathological.pdf | 30k page-spanning Béziers; tens of seconds to render (stuck-render handling, M1) |
| organizer | organizer.pdf | Six pages: links (explicit and a `/Names` destination), a two-level outline, page labels (i, ii, 1…), form fields on pages 2, 3 and 5, a note with a pop-up and a reply, a highlight, an attachment, `/Lang` (M5 page operations) |
| links | links.pdf | Internal Fit/XYZ links, https, mailto, a broken link, a JavaScript link, a link on a rotated page |
| textFeatures | text-features.pdf | Ligatures, end-of-line hyphens, two columns, rotated text, a /Rotate 90 page, an image-only page (M2) |
| secrets | secrets.pdf | Secret strings in text, hidden text, image pixels, vector art, metadata, an annotation |
| nonLatinGenerated | non-latin-generated.pdf | Cyrillic, Greek, Polish |
| truncated | truncated.pdf | simple.pdf cut at 55% |
| notPdf | not-a-pdf.pdf | Text with a .pdf extension |

## Manual (`manual/`, committed, each with source and license)

Still needed. MuPDF's WASM build has no CJK or RTL fonts, so these can't be generated.

| Need | Status | Source | License |
|---|---|---|---|
| A real scanned document | missing | | |
| A real corrupted/truncated file | missing (generated stand-in exists) | | |
| Non-Latin: CJK and RTL (Arabic/Hebrew) with embedded fonts | missing (Cyrillic/Greek generated) | | |
| A PDF with XFA (pure and hybrid) | missing | | |
