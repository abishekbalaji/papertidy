import type * as Mupdf from 'mupdf'

/**
 * Page operations (M5). Each runs inside the caller's journal operation.
 *
 * MuPDF's `rearrangePages` keeps links and bookmarks right (it removes the
 * ones whose page is gone), but it rebuilds the catalog and keeps only a
 * few entries; undoing it loses `/Names`; and reading the outline after it
 * adds a journal step of MuPDF's own (D-003, S17, S22b). `rearrange` works
 * around all three.
 */

/** Keys a field has (moved to a new parent when a merged field-widget gets a copy). */
const FIELD_KEYS = ['FT', 'T', 'TU', 'TM', 'Ff', 'V', 'DV', 'Opt', 'TI', 'I', 'MaxLen', 'DA', 'Q', 'DS', 'RV']

/** Pages of the document in their new order (`order[i]` = old index of new page i; no -1). */
export function rearrange(doc: Mupdf.PDFDocument, order: readonly number[]): void {
  const before = doc.countPages()
  const root = doc.getTrailer().get('Root')
  // Touching the catalog first makes the journal keep it whole (S17d).
  root.put('Type', root.get('Type'))
  if (!root.get('Names').isNull()) root.put('Names', root.get('Names'))
  moveOldDests(doc, root)

  const kept = new Map<string, Mupdf.PDFObject>()
  root.forEach((v, k) => kept.set(String(k), v))
  const names = root.get('Names')
  const keptNames = new Map<string, Mupdf.PDFObject>()
  if (names.isDictionary()) names.forEach((v, k) => keptNames.set(String(k), v))
  const deleting = new Set(order).size < before
  doc.rearrangePages([...order])

  for (const [k, v] of kept) {
    // MuPDF drops the structure tree when pages go; it no longer matches them.
    if (deleting && (k === 'StructTreeRoot' || k === 'MarkInfo')) continue
    if (root.get(k).isNull()) root.put(k, v)
  }
  const nowNames = root.get('Names')
  if (nowNames.isDictionary()) {
    for (const [k, v] of keptNames) if (nowNames.get(k).isNull()) nowNames.put(k, v)
  }
  if (deleting) pruneAfterDelete(doc, root)
  prunePageLabels(doc, root, doc.countPages())
  // Reading the outline inside the operation keeps MuPDF's repair in this step (S17d).
  doc.loadOutline()
}

/**
 * Old-style named destinations (a `/Root/Dests` dictionary, PDF 1.1) move
 * into the `/Names` tree: `rearrangePages` only knows the tree, and drops
 * links and bookmarks that use the others as unresolvable. (While both
 * exist, MuPDF also looks only in `/Dests`.)
 */
function moveOldDests(doc: Mupdf.PDFDocument, root: Mupdf.PDFObject): void {
  const old = root.get('Dests')
  if (!old.isDictionary()) return
  const all = new Map<string, Mupdf.PDFObject>()
  // loadNameTree throws when there is no tree.
  if (!root.get('Names', 'Dests').isNull())
    for (const [k, v] of Object.entries(doc.loadNameTree('Dests'))) all.set(k, v)
  old.forEach((v, k) => {
    if (!all.has(String(k))) all.set(String(k), v)
  })
  // A flat, sorted /Names array is a valid name tree of any size.
  const arr = doc.newArray()
  for (const k of [...all.keys()].sort()) {
    arr.push(doc.newString(k))
    arr.push(all.get(k))
  }
  let names = root.get('Names')
  if (!names.isDictionary()) {
    names = doc.addObject(doc.newDictionary())
    root.put('Names', names)
  }
  names.put('Dests', doc.addObject({ Names: arr }))
  root.delete('Dests')

  // Old-style destinations are named by Name objects; the tree is keyed by strings.
  const fix = (holder: Mupdf.PDFObject): void => {
    for (const at of [holder, holder.get('A')]) {
      if (!at.isDictionary()) continue
      const key = at === holder ? 'Dest' : 'D'
      const d = at.get(key)
      if (d.isName()) at.put(key, doc.newString(d.asName()))
    }
  }
  for (let i = 0; i < doc.countPages(); i++) {
    const annots = doc.findPage(i).get('Annots')
    if (annots.isArray())
      annots.forEach((a) => {
        if (a.get('Subtype').asName() === 'Link') fix(a)
      })
  }
  // The outline, iteratively (First / Next), with a guard against cycles.
  const stack: Mupdf.PDFObject[] = []
  const first = root.get('Outlines', 'First')
  if (!first.isNull()) stack.push(first)
  const seen = new Set<number>()
  while (stack.length > 0 && seen.size < 100_000) {
    const item = stack.pop()
    if (!item || (item.isIndirect() && seen.has(item.asIndirect()))) continue
    if (item.isIndirect()) seen.add(item.asIndirect())
    fix(item)
    for (const k of ['Next', 'First']) if (!item.get(k).isNull()) stack.push(item.get(k))
  }
}

/** What `rearrange` put back that may still point at deleted pages. */
function pruneAfterDelete(doc: Mupdf.PDFDocument, root: Mupdf.PDFObject): void {
  const liveAnnots = new Set<number>()
  for (let i = 0; i < doc.countPages(); i++) {
    const annots = doc.findPage(i).get('Annots')
    if (annots.isArray())
      annots.forEach((a) => {
        if (a.isIndirect()) liveAnnots.add(a.asIndirect())
      })
  }
  // Form fields whose widgets were all on deleted pages.
  const fields = root.get('AcroForm', 'Fields')
  if (fields.isArray()) pruneFields(fields, liveAnnots)
}

/** Removes widgets that are no longer on a page, and fields left without any (depth-first). */
function pruneFields(kids: Mupdf.PDFObject, live: ReadonlySet<number>, depth = 0): void {
  if (depth > 32) return
  for (let i = kids.length - 1; i >= 0; i--) {
    const node = kids.get(i)
    const isWidget = node.get('Subtype').asName() === 'Widget'
    const sub = node.get('Kids')
    if (sub.isArray()) {
      pruneFields(sub, live, depth + 1)
      if (sub.length === 0 && !isWidget) kids.delete(i)
    } else if (isWidget && node.isIndirect() && !live.has(node.asIndirect())) {
      kids.delete(i)
    }
  }
}

/** Page label ranges start at page indices; drop the ones past the end. */
function prunePageLabels(doc: Mupdf.PDFDocument, root: Mupdf.PDFObject, count: number): void {
  const nums = root.get('PageLabels', 'Nums')
  if (!nums.isArray()) return
  const out = doc.newArray()
  for (let i = 0; i + 1 < nums.length; i += 2) {
    const start = nums.get(i)
    if (start.isNumber() && start.asNumber() < count) {
      out.push(start)
      out.push(nums.get(i + 1))
    }
  }
  if (out.length === nums.length) return
  if (out.length === 0) root.delete('PageLabels')
  else root.get('PageLabels').put('Nums', out)
}

/**
 * Copies page `index` right after itself: its own page dictionary
 * (contents and resources shared) and copies of its annotations. A copied
 * form widget joins the same field, so both show the same value.
 */
export function duplicatePage(doc: Mupdf.PDFDocument, index: number): void {
  const src = doc.findPage(index)
  const copy = doc.newDictionary()
  src.forEach((v, k) => {
    if (k !== 'Parent' && k !== 'Annots' && k !== 'StructParents') copy.put(k, v)
  })
  // The copy may land under another node of the page tree: take inherited values along.
  for (const k of ['Resources', 'MediaBox', 'CropBox', 'Rotate']) {
    if (!copy.get(k).isNull()) continue
    const v = src.getInheritable(k)
    if (!v.isNull()) copy.put(k, v)
  }
  const ref = doc.addObject(copy)
  const annots = src.get('Annots')
  if (annots.isArray()) {
    const originals: Mupdf.PDFObject[] = []
    annots.forEach((a) => originals.push(a))
    const map = new Map<number, Mupdf.PDFObject>()
    const copies = originals.map((a) => {
      const c = doc.newDictionary()
      a.forEach((v, k) => {
        if (k !== 'P' && k !== 'StructParent') c.put(k, v)
      })
      c.put('P', ref)
      const cRef = doc.addObject(c)
      if (a.isIndirect()) map.set(a.asIndirect(), cRef)
      return cRef
    })
    const out = doc.newArray()
    copies.forEach((c, i) => {
      // Pop-ups, replies and pop-up parents on this page point at the copies.
      for (const k of ['Popup', 'IRT', 'Parent']) {
        const v = c.get(k)
        const mapped = v.isIndirect() ? map.get(v.asIndirect()) : undefined
        if (mapped) c.put(k, mapped)
      }
      const original = originals[i]
      if (original && c.get('Subtype').asName() === 'Widget') shareField(doc, original, c)
      out.push(c)
    })
    ref.put('Annots', out)
  }
  doc.insertPage(index + 1, ref)
}

/** Makes widget copy `c` another widget of `original`'s field. */
function shareField(doc: Mupdf.PDFDocument, original: Mupdf.PDFObject, c: Mupdf.PDFObject): void {
  const parent = original.get('Parent')
  if (!parent.isNull()) {
    // A kid widget: the copy already points at the field; add it to the field's kids.
    const kids = parent.get('Kids')
    if (kids.isArray()) kids.push(c)
    return
  }
  if (original.get('T').isNull()) return
  // A merged field and widget: split it into a field with two widgets.
  const field = doc.addObject(doc.newDictionary())
  for (const k of FIELD_KEYS) {
    const v = original.get(k)
    if (v.isNull()) continue
    field.put(k, v)
    original.delete(k)
    c.delete(k)
  }
  const kids = doc.newArray()
  kids.push(original)
  kids.push(c)
  field.put('Kids', kids)
  original.put('Parent', field)
  c.put('Parent', field)
  const fields = doc.getTrailer().get('Root', 'AcroForm', 'Fields')
  if (!fields.isArray()) return
  for (let i = 0; i < fields.length; i++) {
    if (original.isIndirect() && fields.get(i).asIndirect() === original.asIndirect()) {
      fields.put(i, field)
      return
    }
  }
}

/** Blank pages (`width` × `height` pt) before page `at`. */
export function insertBlankPages(
  doc: Mupdf.PDFDocument,
  at: number,
  count: number,
  width: number,
  height: number
): void {
  for (let i = 0; i < count; i++) doc.insertPage(at + i, doc.addPage([0, 0, width, height], 0, {}, ''))
}

/** Adds `delta` to the pages' rotation. */
export function rotatePages(doc: Mupdf.PDFDocument, pages: readonly number[], delta: number): void {
  for (const p of pages) {
    const obj = doc.findPage(p)
    const inherited = obj.getInheritable('Rotate')
    const current = inherited.isNumber() ? inherited.asNumber() : 0
    obj.put('Rotate', (((current + delta) % 360) + 360) % 360)
  }
}
