import type * as Mupdf from 'mupdf'

/** Not flattened: links (navigation), form fields (M6 has its own flatten) and pop-ups (they belong to a parent). */
const KEEP_TYPES = new Set(['Link', 'Widget', 'Popup'])

const num = (o: Mupdf.PDFObject): number => (o.isIndirect() ? o.asIndirect() : -1)
const subtype = (o: Mupdf.PDFObject): string => {
  const s = o.get('Subtype')
  return s.isName() ? s.asName() : ''
}

function entries(arr: Mupdf.PDFObject): Mupdf.PDFObject[] {
  const out: Mupdf.PDFObject[] = []
  if (arr.isArray()) arr.forEach((v) => out.push(v))
  return out
}

/**
 * What to flatten: everything (null), chosen annotations on one page, or
 * PaperTidy's signature stamps (M7, flatten on save).
 */
export type FlattenSelection =
  { readonly page: number; readonly ids: readonly number[] } | { readonly signatures: true } | null

/** How many of PaperTidy's signatures the document has, without loading pages. */
export function countSignatures(doc: Mupdf.PDFDocument): number {
  let n = 0
  for (let p = 0; p < doc.countPages(); p++)
    for (const a of entries(doc.findPage(p).get('Annots'))) if (a.get('FolioSig').isDictionary()) n++
  return n
}

/**
 * Flattens annotations into the page contents (destructive, run as a job
 * with a snapshot, D-023): all of them, or only `selection` on one page,
 * with their replies. `bake()` works on the whole document, so everything
 * that must stay is detached from /Annots first and put back after (spike
 * S13). Pop-ups whose annotation is gone are removed. Returns how many were
 * flattened.
 */
export function flattenAnnotations(doc: Mupdf.PDFDocument, selection: FlattenSelection): number {
  const pages = doc.countPages()
  const kept = new Map<number, Mupdf.PDFObject[]>()
  let count = 0
  for (let p = 0; p < pages; p++) {
    const page = doc.findPage(p)
    const all = entries(page.get('Annots'))
    if (all.length === 0) continue
    let flatten: Mupdf.PDFObject[]
    if (selection === null) {
      flatten = all.filter((a) => !KEEP_TYPES.has(subtype(a)))
    } else if ('signatures' in selection) {
      flatten = all.filter((a) => a.get('FolioSig').isDictionary())
    } else if (p === selection.page) {
      const chosen = new Set(selection.ids)
      // Replies go with their annotation.
      for (let grew = true; grew;) {
        grew = false
        for (const a of all) {
          const irt = a.get('IRT')
          if (irt.isIndirect() && chosen.has(irt.asIndirect()) && !chosen.has(num(a))) {
            chosen.add(num(a))
            grew = true
          }
        }
      }
      flatten = all.filter((a) => chosen.has(num(a)) && !KEEP_TYPES.has(subtype(a)))
    } else {
      flatten = []
    }
    count += flatten.filter((a) => !a.get('IRT').isIndirect()).length
    const gone = new Set(flatten.map(num))
    kept.set(
      p,
      all.filter((a) => {
        if (gone.has(num(a))) return false
        // A pop-up of a flattened annotation has nothing left to belong to.
        const parent = a.get('Parent')
        return !(subtype(a) === 'Popup' && parent.isIndirect() && gone.has(parent.asIndirect()))
      })
    )
    const only = doc.newArray()
    for (const a of flatten) only.push(a)
    page.put('Annots', only)
  }
  if (count > 0) doc.bake(true, false)
  for (const [p, list] of kept) {
    const arr = doc.newArray()
    for (const a of list) arr.push(a)
    const page = doc.findPage(p)
    if (list.length > 0) page.put('Annots', arr)
    else page.delete('Annots')
  }
  return count
}
