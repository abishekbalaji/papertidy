import type * as Mupdf from 'mupdf'
import { beforeAll, describe, expect, it } from 'vitest'
import { LAYER_BLOCKS } from '../../scripts/fixtures/structure'
import type { MupdfModule } from '../../src/engine/engine'
import { loadMupdf } from '../../src/engine/core/load-mupdf'
import { fixture } from '../support/fixtures'
import { openPdf, save } from './helpers'

// M16 spikes:
// S71 bookmarks moved by relinking the /Outlines objects keep their colour,
//     style and actions; MuPDF reads the result; the journal undoes it.
// S72 layers: what setLayerVisible changes (renders, unsaved state, saved
//     files), and how "Print" usage renders.
// S73 attachments: list, read, add and remove, with undo.

let mupdf: MupdfModule
const log = (...a: unknown[]): void => {
  process.stdout.write(`SPIKE ${a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ')}\n`)
}

beforeAll(async () => {
  mupdf = await loadMupdf()
  mupdf.setLog(null)
})

// --- S71: a minimal relinking prototype ---------------------------------------

const kids = (o: Mupdf.PDFObject): Mupdf.PDFObject[] => {
  const out: Mupdf.PDFObject[] = []
  for (let k = o.get('First'); k.isDictionary(); k = k.get('Next')) out.push(k)
  return out
}

/** Rewrites a parent's children links and every /Count from the visible tree. */
function relink(parent: Mupdf.PDFObject, children: Mupdf.PDFObject[]): void {
  children.forEach((c, i) => {
    c.put('Parent', parent)
    const prev = children[i - 1]
    const next = children[i + 1]
    if (prev) c.put('Prev', prev)
    else c.delete('Prev')
    if (next) c.put('Next', next)
    else c.delete('Next')
  })
  const first = children[0]
  const last = children[children.length - 1]
  if (first && last) {
    parent.put('First', first)
    parent.put('Last', last)
  } else {
    parent.delete('First')
    parent.delete('Last')
  }
}

/** Visible descendants when open; sets /Count as the spec says (negative when closed). */
function recount(o: Mupdf.PDFObject, isRoot: boolean): number {
  let visible = 0
  for (const k of kids(o))
    visible += 1 + (k.get('Count').asNumber() > 0 ? recount(k, false) : (recount(k, false), 0))
  const n = kids(o).length
  if (n === 0) o.delete('Count')
  else if (isRoot) o.put('Count', visible)
  else {
    const open = o.get('Count').asNumber() > 0
    o.put('Count', open ? visible : -kids(o).length)
  }
  return visible
}

type Item = { readonly title: string | undefined; readonly down?: readonly Item[] }
const titles = (items: readonly Item[] | null): unknown[] =>
  (items ?? []).map((i) => (i.down?.length ? [i.title, titles(i.down)] : i.title))

describe('M16 spikes', () => {
  it('S71 moving a bookmark by relinking keeps its colour, style and action; undo restores', () => {
    const doc = openPdf(mupdf, fixture('outlineStyled').bytes())
    try {
      doc.enableJournal()
      expect(titles(doc.loadOutline())).toEqual(['Intro', ['Chapter A', ['A.1', 'A.2']], 'Next page', 'Web'])
      const root = doc.getTrailer().get('Root').get('Outlines')
      doc.beginOperation('Move Bookmark')
      const [intro, chapter, nextPage, web] = kids(root)
      if (!intro || !chapter || !nextPage || !web) throw new Error('outline')
      // Intro goes inside Chapter A, last.
      relink(root, [chapter, nextPage, web])
      relink(chapter, [...kids(chapter), intro])
      recount(root, true)
      doc.endOperation()
      expect(titles(doc.loadOutline())).toEqual([['Chapter A', ['A.1', 'A.2', 'Intro']], 'Next page', 'Web'])
      const moved = kids(chapter)[2]
      expect(moved?.get('C').toString()).toBe('[1 0 0]')
      expect(moved?.get('F').asNumber()).toBe(3)
      expect(nextPage.get('A').get('N').toString()).toBe('/NextPage')
      // Chapter A is closed (MuPDF writes inserted items closed, D-003): 3 visible at the top, -3 inside.
      expect(root.get('Count').asNumber()).toBe(3)
      expect(chapter.get('Count').asNumber()).toBe(-3)
      // It survives a save and reopen, and the page targets are kept.
      const again = openPdf(mupdf, save(doc, 'garbage'))
      const out = again.loadOutline()
      expect(titles(out)).toEqual([['Chapter A', ['A.1', 'A.2', 'Intro']], 'Next page', 'Web'])
      expect(out?.[0]?.down?.[2]?.page).toBe(0)
      again.destroy()
      doc.undo()
      expect(titles(doc.loadOutline())).toEqual(['Intro', ['Chapter A', ['A.1', 'A.2']], 'Next page', 'Web'])
      // For comparison: the iterator's delete-and-insert loses the styling.
      const it = doc.outlineIterator()
      doc.beginOperation('iterator')
      const item = it.item()
      it.delete()
      if (item) it.insert(item)
      doc.endOperation()
      const first = kids(root)[0]
      log('iterator round trip keeps', {
        colour: first?.get('C').toString(),
        flags: first?.get('F').toString()
      })
    } finally {
      doc.destroy()
    }
  })

  it('S72 layers: names, states, renders for view and print; what a toggle changes', () => {
    const doc = openPdf(mupdf, fixture('layers').bytes())
    try {
      const n = doc.countLayers()
      const layers = Array.from({ length: n }, (_, i) => [doc.getLayerName(i), doc.isLayerVisible(i)])
      log('layers', layers)
      // MuPDF numbers layers in reverse /OCGs order.
      expect(layers.map((l) => l[0])).toEqual(['Locked', 'Print only', 'Notes', 'Base'])
      const index = (name: string): number => layers.findIndex((l) => l[0] === name)
      log('configs', doc.countLayerConfigs(), 'config UIs', doc.countLayerConfigUIs())
      const ui = Array.from({ length: doc.countLayerConfigUIs() }, (_, i) => doc.getLayerConfigUIInfo(i))
      log('UI info', ui)
      const page = doc.loadPage(0)
      const colourAt = (usage: string, name: string): number[] => {
        const pm = page.toPixmap(mupdf.Matrix.identity, mupdf.ColorSpace.DeviceRGB, false, true, usage)
        const [x0, y0, x1, y1] = LAYER_BLOCKS[name] ?? [0, 0, 0, 0]
        const x = Math.round((x0 + x1) / 2)
        const y = Math.round((y0 + y1) / 2)
        const px = pm.getPixels()
        const i = (y * pm.getWidth() + x) * 3
        const out = [px[i] ?? 0, px[i + 1] ?? 0, px[i + 2] ?? 0]
        pm.destroy()
        return out
      }
      const shown = (usage: string): Record<string, boolean> =>
        Object.fromEntries(
          Object.keys(LAYER_BLOCKS).map((k) => [k, colourAt(usage, k).join() !== '255,255,255'])
        )
      log('view', shown('View'), 'print', shown('Print'))
      expect(shown('View')).toEqual({ Base: true, Notes: false, 'Print only': false, Locked: true })
      expect(shown('Print')).toMatchObject({ Base: true, Notes: false, 'Print only': true, Locked: true })

      // A toggle: renders change. Does it change the document?
      doc.enableJournal()
      let threw = ''
      try {
        doc.setLayerVisible(index('Notes'), true)
      } catch (e) {
        threw = String(e)
      }
      let journal = ''
      try {
        journal = JSON.stringify(doc.getJournal())
      } catch (e) {
        journal = String(e)
      }
      log(
        'toggle outside an operation',
        threw || 'ok',
        'unsaved',
        doc.hasUnsavedChanges(),
        'journal',
        journal
      )
      expect(shown('View').Notes).toBe(true)
      // Turning a layer off that the print event turns on: print still shows it?
      doc.setLayerVisible(index('Print only'), false)
      log('print only, toggled off: view', shown('View')['Print only'], 'print', shown('Print')['Print only'])
      const saved = openPdf(mupdf, save(doc, 'garbage'))
      log(
        'saved file has Notes',
        saved.isLayerVisible(index('Notes')) ? 'on' : 'off',
        'D/OFF',
        saved.getTrailer().get('Root').get('OCProperties').get('D').get('OFF').toString()
      )
      saved.destroy()
      page.destroy()
    } finally {
      doc.destroy()
    }
  })

  it('S73 attachments: list, read, add, remove, undo', () => {
    const doc = openPdf(mupdf, fixture('attachments').bytes())
    try {
      doc.enableJournal()
      const files = doc.getEmbeddedFiles()
      expect(Object.keys(files).sort()).toEqual(['data.csv', 'notes.txt'])
      const notes = files['notes.txt']
      if (!notes) throw new Error('notes')
      const params = doc.getFilespecParams(notes)
      log('params', { ...params, size: String(params.size) })
      expect(doc.getEmbeddedFileContents(notes)?.asString()).toBe('Attached notes')
      // addEmbeddedFile leaves a journal operation open (MuPDF), so the filespec is built by hand.
      doc.beginOperation('Add Attachment')
      const when = 'D:20261029100000Z'
      const data = new Uint8Array([0, 1, 2, 255])
      const ef = doc.addStream(data, {
        Type: doc.newName('EmbeddedFile'),
        Subtype: doc.newName('application/octet-stream'),
        Params: { Size: data.length, CreationDate: doc.newString(when), ModDate: doc.newString(when) }
      })
      const spec = doc.addObject({
        Type: doc.newName('Filespec'),
        F: doc.newString('new.bin'),
        UF: doc.newString('new.bin'),
        Desc: doc.newString('A test file'),
        EF: { F: ef, UF: ef }
      })
      doc.insertEmbeddedFile('new.bin', spec)
      doc.endOperation()
      log('own filespec params', doc.getFilespecParams(spec).filename, doc.getFilespecParams(spec).mimetype)
      expect(Object.keys(doc.getEmbeddedFiles()).sort()).toEqual(['data.csv', 'new.bin', 'notes.txt'])
      const bin = doc.getEmbeddedFiles()['new.bin']
      expect(bin ? [...(doc.getEmbeddedFileContents(bin)?.asUint8Array() ?? [])] : []).toEqual([0, 1, 2, 255])
      doc.beginOperation('Remove Attachment')
      doc.deleteEmbeddedFile('notes.txt')
      doc.endOperation()
      expect(Object.keys(doc.getEmbeddedFiles()).sort()).toEqual(['data.csv', 'new.bin'])
      doc.undo()
      doc.undo()
      expect(Object.keys(doc.getEmbeddedFiles()).sort()).toEqual(['data.csv', 'notes.txt'])
      const again = openPdf(mupdf, save(doc, 'garbage'))
      expect(Object.keys(again.getEmbeddedFiles()).sort()).toEqual(['data.csv', 'notes.txt'])
      again.destroy()
    } finally {
      doc.destroy()
    }
  })
})
