import type * as Mupdf from 'mupdf'
import type { LayerInfo } from '@shared/document/structure'

/**
 * Layers (optional content groups, M16, D-039). PaperTidy's toggles are view
 * state: `setLayerVisible` changes renders, but it isn't journalled, doesn't
 * make the document unsaved and isn't saved (S72). MuPDF numbers layers in
 * reverse /OCGs order (S72), so names and order come from the document's
 * own /OCProperties: the default configuration's /Order (nesting, group
 * labels), /Locked, /ON, /OFF, /BaseState, and the /AS usage events.
 */

/** get() on a PDF null object throws in MuPDF.js: walk a path, stopping at the first missing step. */
function at(o: Mupdf.PDFObject, ...keys: string[]): Mupdf.PDFObject | null {
  let cur: Mupdf.PDFObject = o
  for (const k of keys) {
    if (!cur.isDictionary()) return null
    cur = cur.get(k)
  }
  return cur.isNull() ? null : cur
}

const items = (arr: Mupdf.PDFObject | null): Mupdf.PDFObject[] => {
  const out: Mupdf.PDFObject[] = []
  if (arr?.isArray()) for (let i = 0; i < arr.length; i++) out.push(arr.get(i))
  return out
}

const num = (o: Mupdf.PDFObject): number => (o.isIndirect() ? o.asIndirect() : -1)

interface Parsed {
  /** /OCGs object numbers, with MuPDF's index for each. */
  readonly index: Map<number, number>
  readonly ocgs: Mupdf.PDFObject[]
  readonly config: Mupdf.PDFObject | null
}

function parse(doc: Mupdf.PDFDocument): Parsed | null {
  const props = at(doc.getTrailer(), 'Root', 'OCProperties')
  if (!props?.isDictionary()) return null
  const ocgs = items(at(props, 'OCGs')).filter((o) => o.isDictionary())
  const n = doc.countLayers()
  const index = new Map<number, number>()
  ocgs.forEach((o, k) => {
    const name = at(o, 'Name')
    const title = name?.isString() ? name.asString() : ''
    // MuPDF's order is the reverse of /OCGs (S72); check by name, else search.
    let i = n - 1 - k
    if (i < 0 || i >= n || doc.getLayerName(i) !== title) {
      i = -1
      for (let j = 0; j < n; j++) if (doc.getLayerName(j) === title && ![...index.values()].includes(j)) i = j
    }
    if (i >= 0) index.set(num(o), i)
  })
  return { index, ocgs, config: at(props, 'D') }
}

/** OCGs an /AS usage event applies to, for "View" or "Print". */
function usageEvent(config: Mupdf.PDFObject | null, event: 'View' | 'Print'): Set<number> {
  const out = new Set<number>()
  for (const e of items(config ? at(config, 'AS') : null)) {
    const ev = at(e, 'Event')
    if (ev?.isName() && ev.asName() === event) for (const o of items(at(e, 'OCGs'))) out.add(num(o))
  }
  return out
}

/** The usage state an OCG states for an event (ON/OFF), or null. */
function usageState(ocg: Mupdf.PDFObject, event: 'View' | 'Print'): boolean | null {
  const s = at(ocg, 'Usage', event, `${event}State`)
  return s?.isName() ? s.asName() === 'ON' : null
}

/** The default configuration's own state for an OCG (BaseState, ON, OFF). */
function configState(config: Mupdf.PDFObject | null, ocg: number): boolean {
  if (!config) return true
  if (items(at(config, 'ON')).some((o) => num(o) === ocg)) return true
  if (items(at(config, 'OFF')).some((o) => num(o) === ocg)) return false
  const base = at(config, 'BaseState')
  return !(base?.isName() && base.asName() === 'OFF')
}

/** Layers in the document's own order, with group labels (index -1) and nesting. */
export function readLayers(doc: Mupdf.PDFDocument): LayerInfo[] {
  const p = parse(doc)
  if (!p || p.index.size === 0) return []
  const { config } = p
  const locked = new Set(items(config ? at(config, 'Locked') : null).map(num))
  const viewEvent = usageEvent(config, 'View')
  const printEvent = usageEvent(config, 'Print')
  const byNum = new Map(p.ocgs.map((o) => [num(o), o]))
  const out: LayerInfo[] = []
  const seen = new Set<number>()
  const add = (o: Mupdf.PDFObject, depth: number): void => {
    const n = num(o)
    const i = p.index.get(n)
    const ocg = byNum.get(n)
    if (i === undefined || !ocg || seen.has(n)) return
    seen.add(n)
    const viewUsage = viewEvent.has(n) ? usageState(ocg, 'View') : null
    const printUsage = printEvent.has(n) ? usageState(ocg, 'Print') : null
    const name = at(ocg, 'Name')
    out.push({
      index: i,
      name: name?.isString() ? name.asString() : doc.getLayerName(i),
      depth,
      locked: locked.has(n),
      visible: viewUsage ?? doc.isLayerVisible(i),
      byUsage: viewUsage !== null,
      printDefault: printUsage ?? configState(config, n)
    })
  }
  const walk = (arr: Mupdf.PDFObject[], depth: number): void => {
    arr.forEach((o) => {
      if (o.isArray()) {
        const kids = items(o)
        const first = kids[0]
        // A group: a label first, then its layers.
        if (first?.isString()) {
          out.push({
            index: -1,
            name: first.asString(),
            depth,
            locked: false,
            visible: true,
            byUsage: false,
            printDefault: true
          })
          walk(kids.slice(1), depth + 1)
        } else walk(kids, depth + 1)
      } else if (o.isDictionary()) add(o, depth)
    })
  }
  walk(items(config ? at(config, 'Order') : null), 0)
  // Layers the order leaves out still show, at the end.
  for (const o of p.ocgs) add(o, 0)
  return out
}

/** Shows or hides a layer for rendering (not saved, S72). */
export function showLayer(doc: Mupdf.PDFDocument, index: number, visible: boolean): void {
  doc.setLayerVisible(index, visible)
}

/**
 * Renders under other layer states (M17 printing: the Print toggles, then
 * MuPDF's "Print" usage), restoring the view's states afterwards.
 */
export function withLayers<T>(doc: Mupdf.PDFDocument, states: ReadonlyMap<number, boolean>, fn: () => T): T {
  const before = new Map<number, boolean>()
  for (const [i, on] of states) {
    before.set(i, doc.isLayerVisible(i))
    doc.setLayerVisible(i, on)
  }
  try {
    return fn()
  } finally {
    for (const [i, on] of before) doc.setLayerVisible(i, on)
  }
}

/**
 * Printing (M17): rewrites a throwaway copy's default layer configuration so
 * that rendering shows exactly the layers to print: ON and OFF from
 * `states` (by MuPDF index), no usage events, no locks, and no OCG /Usage
 * (an OCG's ViewState OFF still hides it otherwise, S74). MuPDF reads the
 * configuration when the document opens, so the caller reopens the saved
 * bytes. Layers `states` leaves out keep their print default.
 */
export function writePrintLayerConfig(doc: Mupdf.PDFDocument, states: ReadonlyMap<number, boolean>): boolean {
  const p = parse(doc)
  if (!p || p.ocgs.length === 0) return false
  const defaults = new Map(readLayers(doc).map((l) => [l.index, l.printDefault]))
  const on = doc.newArray()
  const off = doc.newArray()
  for (const o of p.ocgs) {
    const i = p.index.get(num(o))
    const show = i === undefined ? true : (states.get(i) ?? defaults.get(i) ?? true)
    ;(show ? on : off).push(o)
    if (o.isDictionary()) o.delete('Usage')
  }
  const config = p.config?.isDictionary() ? p.config : doc.newDictionary()
  config.put('ON', on)
  config.put('OFF', off)
  config.put('BaseState', doc.newName('ON'))
  config.delete('AS')
  config.delete('Locked')
  const props = at(doc.getTrailer(), 'Root', 'OCProperties')
  if (props && !p.config?.isDictionary()) props.put('D', config)
  return true
}
