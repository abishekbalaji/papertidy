import type * as Mupdf from 'mupdf'
import { beforeAll, describe, expect, it } from 'vitest'
import { DocBuilder } from '../../scripts/fixtures/builders'
import type { MupdfModule } from '../../src/engine/engine'
import { loadMupdf } from '../../src/engine/core/load-mupdf'
import { fixture } from '../support/fixtures'
import { openPdf, save, saveForInterop } from './helpers'

let mupdf: MupdfModule
beforeAll(async () => {
  mupdf = await loadMupdf()
  mupdf.setLog(null)
})

const log = (...a: unknown[]): void => {
  process.stdout.write(`SPIKE ${a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ')}\n`)
}

/**
 * Six pages "P1".."P6". Page 1 links to pages 3 and 5 (explicit dests) and
 * to the named destination "chap4"; page 6 links back to page 1. The
 * outline points at every page, two levels.
 */
function linkedDoc(): Uint8Array {
  const b = new DocBuilder(mupdf)
  try {
    for (let i = 0; i < 6; i++) b.addTextPage([`P${i + 1}`], { fontSize: 30 })
    const d = b.doc
    const dest = (p: number): string => d.formatLinkURI(new mupdf.LinkDestination(0, p, 'Fit'))
    const p0 = d.loadPage(0)
    p0.createLink([72, 100, 200, 120], dest(2))
    p0.createLink([72, 130, 200, 150], dest(4))
    d.loadPage(5).createLink([72, 100, 200, 120], dest(0))
    // Named destination chap4 -> page 4 (index 3), and a link using it.
    const names = d.newDictionary()
    const dests = d.newDictionary()
    const arr = d.newArray()
    arr.push(d.newString('chap4'))
    const target = d.newArray()
    target.push(d.findPage(3))
    target.push(d.newName('Fit'))
    arr.push(target)
    dests.put('Names', arr)
    names.put('Dests', d.addObject(dests))
    d.getTrailer().get('Root').put('Names', d.addObject(names))
    const link = d.newDictionary()
    link.put('Type', d.newName('Annot'))
    link.put('Subtype', d.newName('Link'))
    link.put('Rect', [72, 600, 200, 620])
    link.put('Dest', d.newString('chap4'))
    d.findPage(0).get('Annots').push(d.addObject(link))

    const it = d.outlineIterator()
    it.insert({ title: 'Part A', uri: dest(0), open: true })
    it.insert({ title: 'Part B', uri: dest(3), open: true })
    it.prev()
    it.prev()
    it.down()
    it.insert({ title: 'A.2', uri: dest(1), open: false })
    it.insert({ title: 'A.3', uri: dest(2), open: false })
    it.up()
    it.next()
    it.down()
    it.insert({ title: 'B.5', uri: dest(4), open: false })
    it.insert({ title: 'B.6', uri: dest(5), open: false })
    return b.save('')
  } finally {
    b.destroy()
  }
}

/** Page text of every page ("P3"), so we can see which page is where. */
function pageNames(doc: Mupdf.PDFDocument): string[] {
  const out: string[] = []
  for (let i = 0; i < doc.countPages(); i++) out.push(doc.loadPage(i).toStructuredText('').asText().trim())
  return out
}

/** Every link on every page: "from -> target name" (target as its page text). */
function linkMap(doc: Mupdf.PDFDocument): string[] {
  const names = pageNames(doc)
  const out: string[] = []
  for (let i = 0; i < doc.countPages(); i++) {
    for (const l of doc.loadPage(i).getLinks()) {
      let to: string
      try {
        const p = doc.resolveLink(l)
        to = p >= 0 ? (names[p] ?? `#${p}`) : `unresolved(${l.getURI()})`
      } catch (e) {
        to = `error(${String(e)})`
      }
      out.push(`${names[i] ?? i}->${to}`)
    }
  }
  return out
}

function outlineMap(doc: Mupdf.PDFDocument): string[] {
  const names = pageNames(doc)
  const out: string[] = []
  const walk = (
    items: readonly { title?: string | undefined; page?: number | undefined; down?: unknown[] | undefined }[],
    depth: number
  ): void => {
    for (const i of items) {
      out.push(
        `${'  '.repeat(depth)}${i.title ?? '?'}=${i.page == null || i.page < 0 ? 'none' : (names[i.page] ?? i.page)}`
      )
      if (i.down) walk(i.down as typeof items, depth + 1)
    }
  }
  walk(doc.loadOutline() ?? [], 0)
  return out
}

function annotCounts(doc: Mupdf.PDFDocument): number[] {
  const out: number[] = []
  for (let i = 0; i < doc.countPages(); i++) {
    const a = doc.findPage(i).get('Annots')
    out.push(a.isArray() ? a.length : 0)
  }
  return out
}

function report(tag: string, doc: Mupdf.PDFDocument): void {
  log(tag, 'pages', pageNames(doc))
  log(tag, 'links', linkMap(doc))
  log(tag, 'annots', annotCounts(doc))
  log(tag, 'outline', outlineMap(doc))
  log(tag, 'objects', doc.countObjects())
}

describe('M5 spikes', () => {
  it('S17 rearrangePages: reorder, delete, duplicate', () => {
    const bytes = linkedDoc()
    report('orig', openPdf(mupdf, bytes))

    const rev = openPdf(mupdf, bytes)
    rev.rearrangePages([5, 4, 3, 2, 1, 0])
    report('reversed', rev)
    expect(linkMap(rev)).toEqual(['P6->P1', 'P1->P3', 'P1->P5', 'P1->P4'])
    expect(outlineMap(rev)[3]).toBe('Part B=P4')
    report('reversed-saved', openPdf(mupdf, save(rev, 'garbage')))

    const del = openPdf(mupdf, bytes)
    del.rearrangePages([0, 1, 3, 5]) // drop P3 and P5
    report('deleted-3-5', del)
    // Links to deleted pages are removed; outline leaves pointing there too.
    expect(linkMap(del)).toEqual(['P1->P4', 'P6->P1'])
    expect(outlineMap(del)).toEqual(['Part A=P1', '  A.2=P2', 'Part B=P4', '  B.6=P6'])

    const delNamed = openPdf(mupdf, bytes)
    delNamed.rearrangePages([0, 1, 2, 4, 5]) // drop P4 (the named dest target)
    report('deleted-4', delNamed)
    // A named destination to a deleted page: its link goes; a parent bookmark stays without a target.
    expect(linkMap(delNamed)).toEqual(['P1->P3', 'P1->P5', 'P6->P1'])
    expect(outlineMap(delNamed)).toContain('Part B=none')

    const dp = openPdf(mupdf, bytes)
    dp.deletePage(2)
    report('deletePage-3', dp)
    // deletePage leaves dangling links (they resolve to the wrong page): don't use it.
    expect(linkMap(dp)).toContain('P1->P1')

    const dup = openPdf(mupdf, bytes)
    try {
      dup.rearrangePages([0, 0, 1, 2, 3, 4, 5])
      report('dup', dup)
      const p0 = dup.findPage(0)
      const p1 = dup.findPage(1)
      log('dup same object', p0.asIndirect(), p1.asIndirect())
      // The same page object twice: duplicate must copy the page itself.
      expect(p0.asIndirect()).toBe(p1.asIndirect())
    } catch (e) {
      log('dup threw', String(e))
    }
  })

  it('S17b undo of a deleting rearrange; the name tree; copying a page for duplicate', () => {
    const doc = openPdf(mupdf, linkedDoc())
    doc.enableJournal()
    doc.beginOperation('Delete')
    doc.rearrangePages([0, 1, 2, 4, 5])
    doc.endOperation()
    log('names after delete', doc.getTrailer().get('Root', 'Names', 'Dests', 'Names').toString())
    doc.undo()
    report('undone', doc)
    log('names after undo', doc.getTrailer().get('Root', 'Names', 'Dests', 'Names').toString())
    doc.redo()
    report('redone', doc)
    doc.undo()

    // Duplicate by copying the page dictionary (contents and resources shared) and its annotations.
    doc.beginOperation('Duplicate')
    const src = doc.findPage(0)
    const copy = doc.newDictionary()
    src.forEach((v, k) => {
      if (k !== 'Parent' && k !== 'Annots') copy.put(k, v)
    })
    const annots = doc.newArray()
    const ref = doc.addObject(copy)
    src.get('Annots').forEach((a) => {
      const c = doc.newDictionary()
      a.forEach((v, k) => {
        if (k !== 'P') c.put(k, v)
      })
      c.put('P', ref)
      annots.push(doc.addObject(c))
    })
    ref.put('Annots', annots)
    doc.insertPage(1, ref)
    doc.endOperation()
    report('dup-copied', doc)
    log('dup objects differ', doc.findPage(0).asIndirect(), doc.findPage(1).asIndirect())
    const reopened = openPdf(mupdf, save(doc, 'garbage'))
    report('dup-copied-saved', reopened)
    doc.undo()
    report('dup-undone', doc)
  })

  it('S17c journal positions through delete, undo, redo, undo', () => {
    const doc = openPdf(mupdf, linkedDoc())
    doc.enableJournal()
    const state = (tag: string): void => {
      const count = doc.getTrailer().get('Root', 'Pages', 'Count').asNumber()
      log(
        tag,
        doc.getJournal(),
        'countPages',
        doc.countPages(),
        '/Count',
        count,
        'names',
        doc.getTrailer().get('Root', 'Names').toString()
      )
    }
    state('start')
    doc.beginOperation('Delete')
    doc.rearrangePages([0, 1, 2, 4, 5])
    doc.endOperation()
    state('deleted')
    doc.undo()
    state('undo1')
    doc.redo()
    state('redo1')
    doc.undo()
    state('undo2')
    // Reopen from a save to see what the file holds, bypassing caches.
    log('undo2 saved pages', pageNames(openPdf(mupdf, save(doc, ''))))
  })

  it('S17d keeping /Root/Names through undo', () => {
    const names = (d: Mupdf.PDFDocument): string => d.getTrailer().get('Root', 'Names').toString()
    // Reorder only: is Names touched?
    const r = openPdf(mupdf, linkedDoc())
    r.enableJournal()
    r.beginOperation('Reorder')
    r.rearrangePages([5, 4, 3, 2, 1, 0])
    r.endOperation()
    log('reorder names', names(r))
    r.undo()
    log('reorder undo names', names(r), linkMap(r))

    // B: touch Root inside the operation before rearranging.
    const b = openPdf(mupdf, linkedDoc())
    b.enableJournal()
    b.beginOperation('Delete')
    const root = b.getTrailer().get('Root')
    root.put('Names', root.get('Names'))
    b.rearrangePages([0, 1, 2, 4, 5])
    b.endOperation()
    log('B deleted names', names(b))
    b.undo()
    log('B undo names', names(b), linkMap(b))
    b.redo()
    log('B redo names', names(b), linkMap(b))
    b.undo()
    log('B undo2 names', names(b), linkMap(b))

    // C: touch the Names object itself.
    const c = openPdf(mupdf, linkedDoc())
    c.enableJournal()
    c.beginOperation('Delete')
    const n = c.getTrailer().get('Root', 'Names')
    n.put('Dests', n.get('Dests'))
    c.rearrangePages([0, 1, 2, 4, 5])
    c.endOperation()
    c.undo()
    log('C undo names', names(c), linkMap(c))

    // Pages loaded while undoing (the S17b sequence).
    const d = openPdf(mupdf, linkedDoc())
    d.enableJournal()
    d.beginOperation('Delete')
    d.rearrangePages([0, 1, 2, 4, 5])
    d.endOperation()
    d.undo()
    log('D undo1', pageNames(d))
    d.redo()
    log('D redo1', pageNames(d))
    d.undo()
    log('D undo2', pageNames(d), d.getJournal())

    for (const probe of ['links', 'outline', 'annots'] as const) {
      const e = openPdf(mupdf, linkedDoc())
      e.enableJournal()
      e.beginOperation('Delete')
      e.rearrangePages([0, 1, 2, 4, 5])
      e.endOperation()
      const look = (): void => {
        if (probe === 'links') linkMap(e)
        if (probe === 'outline') outlineMap(e)
        if (probe === 'annots') annotCounts(e)
      }
      e.undo()
      look()
      e.redo()
      look()
      e.undo()
      log('E', probe, 'undo2', e.countPages(), e.getJournal())
      // Reading the outline after a redo adds MuPDF's own 'Repair outline nodes' step.
      if (probe === 'outline') expect(e.getJournal().steps).toEqual(['Delete', 'Repair outline nodes'])
    }

    // F: right after the delete, does reading the outline repair?
    const f = openPdf(mupdf, linkedDoc())
    f.enableJournal()
    f.beginOperation('Delete')
    f.rearrangePages([0, 1, 2, 4, 5])
    f.endOperation()
    outlineMap(f)
    log('F after delete + outline', f.getJournal())

    // G: the whole recipe: touch Root, rearrange, read the outline, all in one operation.
    const g = openPdf(mupdf, linkedDoc())
    g.enableJournal()
    g.beginOperation('Delete')
    const groot = g.getTrailer().get('Root')
    groot.put('Names', groot.get('Names'))
    g.rearrangePages([0, 1, 2, 4, 5])
    g.loadOutline()
    g.endOperation()
    for (const step of ['undo', 'redo', 'undo', 'redo'] as const) {
      g[step]()
      const o = outlineMap(g)
      log('G', step, g.getJournal(), g.countPages(), o, linkMap(g))
      expect(g.getJournal().steps).toEqual(['Delete'])
      expect(g.countPages()).toBe(step === 'undo' ? 6 : 5)
    }
  })

  it('S18b grafting pages with their annotations, links and fields', () => {
    const blank = (): Mupdf.PDFDocument => {
      const b = new DocBuilder(mupdf)
      b.addTextPage(['T1'], { fontSize: 30 })
      const out = openPdf(mupdf, b.save(''))
      b.destroy()
      return out
    }
    /** Copies src pages to dst at `at`, with annotations; links into copied pages are re-pointed, others dropped. */
    const insertFrom = (
      dst: Mupdf.PDFDocument,
      src: Mupdf.PDFDocument,
      pages: number[],
      at: number
    ): void => {
      // Unhook /P everywhere in the (private) source, so grafting an annotation doesn't pull its page along.
      for (let i = 0; i < src.countPages(); i++) {
        const annots = src.findPage(i).get('Annots')
        if (annots.isArray())
          annots.forEach((a) => {
            a.delete('P')
          })
      }
      const map = dst.newGraftMap()
      const pageMap = new Map<number, Mupdf.PDFObject>()
      pages.forEach((p, i) => {
        map.graftPage(at + i, src, p)
        pageMap.set(src.findPage(p).asIndirect(), dst.findPage(at + i))
      })
      const fields: Mupdf.PDFObject[] = []
      pages.forEach((p, i) => {
        const srcPage = src.findPage(p)
        const newPage = dst.findPage(at + i)
        const annots = srcPage.get('Annots')
        if (!annots.isArray()) return
        const out = dst.newArray()
        annots.forEach((a) => {
          const sub = a.get('Subtype').asName()
          let destOverride: Mupdf.PDFObject | null = null
          if (sub === 'Link') {
            let dest = a.get('Dest')
            const action = a.get('A')
            if (dest.isNull() && action.get('S').asName() === 'GoTo') dest = action.get('D')
            if (!dest.isNull()) {
              if (dest.isString() || dest.isName()) {
                const name = dest.isString() ? dest.asString() : dest.asName()
                const tree = src.loadNameTree('Dests')
                dest = tree[name] ?? src.getTrailer().get('Root', 'Dests', name)
                if (dest.isDictionary()) dest = dest.get('D')
              }
              const target = dest.isArray() ? dest.get(0) : null
              const mapped = target?.isIndirect() ? pageMap.get(target.asIndirect()) : undefined
              if (!mapped || !dest.isArray()) return // points outside what we copy: drop it
              const arr = dst.newArray()
              arr.push(mapped)
              for (let k = 1; k < dest.length; k++) arr.push(map.graftObject(dest.get(k)))
              destOverride = arr
            }
          }
          const copy = map.graftObject(a)
          if (destOverride) {
            copy.delete('A')
            copy.put('Dest', destOverride)
          }
          copy.put('P', newPage)
          copy.delete('StructParent')
          out.push(copy)
          if (sub === 'Widget') {
            let top = copy
            while (!top.get('Parent').isNull()) top = top.get('Parent')
            if (!fields.some((f) => f.asIndirect() === top.asIndirect())) fields.push(top)
          }
        })
        newPage.put('Annots', out)
      })
      if (fields.length > 0) {
        const root = dst.getTrailer().get('Root')
        let form = root.get('AcroForm')
        if (form.isNull()) {
          form = dst.addObject(dst.newDictionary())
          root.put('AcroForm', form)
        }
        if (form.get('Fields').isNull()) form.put('Fields', dst.newArray())
        for (const f of fields) form.get('Fields').push(f)
        const srcForm = src.getTrailer().get('Root', 'AcroForm')
        for (const k of ['DR', 'DA', 'NeedAppearances']) {
          if (form.get(k).isNull() && !srcForm.get(k).isNull()) form.put(k, map.graftObject(srcForm.get(k)))
        }
      }
    }

    // Annotations of every kind.
    const ann = blank()
    const annSrc = openPdf(mupdf, fixture('annotated').bytes())
    const before = annSrc.findPage(0).get('Annots').length
    ann.enableJournal()
    ann.beginOperation('Insert')
    insertFrom(ann, annSrc, [0], 1)
    ann.endOperation()
    const types = ann
      .loadPage(1)
      .getAnnotations()
      .map((a) => a.getType())
    log('annotated: source annots', before, 'copied', types)
    const pagesInFile = (d: Mupdf.PDFDocument): number =>
      d.getTrailer().get('Root', 'Pages', 'Count').asNumber()
    const re = openPdf(mupdf, save(ann, 'garbage'))
    log(
      'annotated saved: pages',
      pagesInFile(re),
      'objects',
      re.countObjects(),
      'annots',
      re
        .loadPage(1)
        .getAnnotations()
        .map((a) => a.getType())
    )
    expect(
      re
        .loadPage(1)
        .getAnnotations()
        .map((a) => a.getType())
    ).toEqual(types)
    expect(types.length).toBeGreaterThan(5)

    // Links: copy pages 1, 3 and 6 of linkedDoc: P1->P3 kept, P1->P5 dropped, P1->P4 (named) dropped, P6->P1 kept.
    const lk = blank()
    insertFrom(lk, openPdf(mupdf, linkedDoc()), [0, 2, 5], 1)
    log('links copied', linkMap(lk))
    const lkSaved = openPdf(mupdf, save(lk, 'garbage'))
    log(
      'links saved',
      linkMap(lkSaved),
      'pages in file',
      pagesInFile(lkSaved),
      'objects',
      lkSaved.countObjects()
    )
    expect(linkMap(lkSaved)).toEqual(['P1->P3', 'P6->P1'])
    expect(pagesInFile(lkSaved)).toBe(4)

    // Forms.
    const fm = blank()
    const fmSrc = openPdf(mupdf, fixture('forms').bytes())
    insertFrom(fm, fmSrc, [0], 1)
    const fmSaved = openPdf(mupdf, save(fm, 'garbage'))
    const widgets = fmSaved
      .loadPage(1)
      .getWidgets()
      .map((w) => `${w.getFieldType()}:${w.getName()}`)
    log(
      'forms copied widgets',
      widgets,
      'fields',
      fmSaved.getTrailer().get('Root', 'AcroForm', 'Fields').length
    )
    expect(widgets).toHaveLength(fmSrc.loadPage(0).getWidgets().length)
    log('forms source widgets', fmSrc.loadPage(0).getWidgets().length)

    // Inherited rotation and boxes.
    const rc = blank()
    const rcSrc = openPdf(mupdf, fixture('rotatedCropped').bytes())
    insertFrom(rc, rcSrc, [0, 1, 2, 3, 4], 1)
    for (let i = 0; i < 5; i++) {
      const s = rcSrc.loadPage(i)
      const d = rc.loadPage(i + 1)
      log(
        'rotcrop',
        i,
        JSON.stringify(s.getBounds()),
        JSON.stringify(d.getBounds()),
        rcSrc.findPage(i).getInheritable('Rotate').toString(),
        rc
          .findPage(i + 1)
          .getInheritable('Rotate')
          .toString()
      )
      expect(d.getBounds()).toEqual(s.getBounds())
    }
  })

  it('S18 graftPage from another document, in a journal operation', () => {
    const src = openPdf(mupdf, linkedDoc())
    const b = new DocBuilder(mupdf)
    b.addTextPage(['T1'], { fontSize: 30 })
    b.addTextPage(['T2'], { fontSize: 30 })
    const dstBytes = b.save('')
    b.destroy()
    const dst = openPdf(mupdf, dstBytes)
    dst.enableJournal()
    const before = dst.countObjects()
    dst.beginOperation('Insert')
    const map = dst.newGraftMap()
    // Insert P1, P2, P3 of the source after T1.
    for (const [i, p] of [0, 1, 2].entries()) map.graftPage(1 + i, src, p)
    dst.endOperation()
    report('grafted', dst)
    log('objects before/after', before, dst.countObjects())
    report('grafted-saved', openPdf(mupdf, save(dst, 'garbage')))
    dst.undo()
    report('graft-undone', dst)
    // Only P2 (no links): how many objects come along?
    const dst2 = openPdf(mupdf, dstBytes)
    const n0 = dst2.countObjects()
    dst2.newGraftMap().graftPage(-1, src, 1)
    log('graft P2 objects added', dst2.countObjects() - n0)
    const dst3 = openPdf(mupdf, dstBytes)
    const n1 = dst3.countObjects()
    dst3.newGraftMap().graftPage(-1, src, 0)
    log('graft P1 (with links) objects added', dst3.countObjects() - n1)
    report('graft-P1-only', dst3)
  })
})

/** The page's content as one Form XObject (its resources and box), so it can be drawn scaled or several to a sheet. */
function pageXObject(
  doc: Mupdf.PDFDocument,
  page: Mupdf.PDFObject
): { xobj: Mupdf.PDFObject; box: number[] } {
  const parts: Uint8Array[] = []
  const contents = page.get('Contents')
  const add = (s: Mupdf.PDFObject): void => {
    parts.push(s.readStream().asUint8Array().slice(), new Uint8Array([10]))
  }
  if (contents.isArray())
    contents.forEach((s) => {
      add(s)
    })
  else if (!contents.isNull()) add(contents)
  const size = parts.reduce((n, p) => n + p.length, 0)
  const buf = new Uint8Array(size)
  let o = 0
  for (const p of parts) {
    buf.set(p, o)
    o += p.length
  }
  const crop = page.getInheritable('CropBox')
  const boxObj = crop.isArray() ? crop : page.getInheritable('MediaBox')
  const box = [0, 1, 2, 3].map((i) => boxObj.get(i).asNumber())
  const xobj = doc.addStream(buf, {
    Type: 'XObject',
    Subtype: 'Form',
    BBox: box,
    Resources: page.getInheritable('Resources')
  })
  return { xobj, box }
}

/** Text quad bbox in MuPDF page space. */
function textBox(page: Mupdf.Page, needle: string): number[] {
  const q = page.search(needle, '')[0]?.[0]
  if (!q) return []
  return [q[0], q[1], q[6], q[7]].map((v) => Math.round(v))
}

describe('M5 spikes: geometry', () => {
  it('S19 resize a page to A4 and 2-up through Form XObjects', () => {
    const doc = openPdf(mupdf, fixture('simple').bytes())
    doc.enableJournal()
    const before = textBox(doc.loadPage(0), 'Hello Folio')
    doc.beginOperation('Resize')
    const page = doc.findPage(0)
    const { xobj, box } = pageXObject(doc, page)
    const [bx0 = 0, by0 = 0, bx1 = 0, by1 = 0] = box
    const W = 595.28
    const H = 841.89
    const s = Math.min(W / (bx1 - bx0), H / (by1 - by0))
    const tx = (W - (bx1 - bx0) * s) / 2 - bx0 * s
    const ty = (H - (by1 - by0) * s) / 2 - by0 * s
    page.put('Contents', doc.addStream(`q ${s} 0 0 ${s} ${tx} ${ty} cm /PaperTidyPage Do Q`, {}))
    page.put('Resources', doc.addObject({ XObject: { PaperTidyPage: xobj } }))
    page.put('MediaBox', [0, 0, W, H])
    for (const k of ['CropBox', 'TrimBox', 'BleedBox', 'ArtBox']) page.delete(k)
    doc.endOperation()
    const p = doc.loadPage(0)
    const after = textBox(p, 'Hello Folio')
    // Page space is y down: user y = 792 - py; new user = s * u + ty; new page y = H - that.
    const [b0 = 0, b1 = 0, b2 = 0, b3 = 0] = before
    const expected = [b0 * s + tx, H - (s * (792 - b1) + ty), b2 * s + tx, H - (s * (792 - b3) + ty)].map(
      (v) => Math.round(v)
    )
    log(
      'S19 resize bounds',
      p.getBounds(),
      'text before',
      before,
      'after',
      after,
      'expected',
      expected,
      'scale',
      s
    )
    after.forEach((v, i) => {
      expect(Math.abs(v - (expected[i] ?? 0))).toBeLessThanOrEqual(1)
    })
    const bytes = save(doc, 'garbage,compress')
    saveForInterop('m5-spike-resized.pdf', bytes)
    const re = openPdf(mupdf, bytes)
    log('S19 resized reopen text', textBox(re.loadPage(0), 'Hello Folio'))
    doc.undo()
    log('S19 undo bounds', doc.loadPage(0).getBounds(), textBox(doc.loadPage(0), 'Hello Folio'))
    expect(textBox(doc.loadPage(0), 'Hello Folio')).toEqual(before)

    // 2-up into a new document: sheet = landscape Letter, two cells.
    const src = openPdf(mupdf, fixture('annotated').bytes())
    src.bake() // annotations become content, so they show on the sheet
    const dst = new mupdf.PDFDocument()
    const map = dst.newGraftMap()
    const SW = 792
    const SH = 612
    const cells = [
      [0, 0, SW / 2, SH],
      [SW / 2, 0, SW, SH]
    ]
    let content = ''
    const xo: Record<string, Mupdf.PDFObject> = {}
    for (let i = 0; i < 2 && i < src.countPages(); i++) {
      const sp = src.findPage(i)
      const { xobj: sx, box: sb } = pageXObject(src, sp)
      const [cx0 = 0, cy0 = 0, cx1 = 0, cy1 = 0] = cells[i] ?? []
      const [sx0 = 0, sy0 = 0, sx1 = 0, sy1 = 0] = sb
      const k = Math.min((cx1 - cx0 - 36) / (sx1 - sx0), (cy1 - cy0 - 36) / (sy1 - sy0))
      const ox = cx0 + (cx1 - cx0 - (sx1 - sx0) * k) / 2 - sx0 * k
      const oy = cy0 + (cy1 - cy0 - (sy1 - sy0) * k) / 2 - sy0 * k
      xo[`P${i}`] = map.graftObject(sx)
      content += `q ${k} 0 0 ${k} ${ox} ${oy} cm /P${i} Do Q\n`
    }
    dst.insertPage(-1, dst.addPage([0, 0, SW, SH], 0, dst.addObject({ XObject: xo }), content))
    const nup = save(dst, 'garbage,compress')
    saveForInterop('m5-spike-2up.pdf', nup)
    const nd = openPdf(mupdf, nup)
    const text = nd.loadPage(0).toStructuredText('').asText().replace(/\s+/g, ' ').slice(0, 120)
    log('S19 2-up pages', nd.countPages(), nd.loadPage(0).getBounds(), text, 'src pages', src.countPages())
  })

  it('S20 setPageBox CropBox: which space, rotation, undo', () => {
    const doc = openPdf(mupdf, fixture('rotatedCropped').bytes())
    doc.enableJournal()
    for (let i = 0; i < doc.countPages(); i++) {
      const p = doc.loadPage(i)
      const o = doc.findPage(i)
      const b = p.getBounds()
      const mb = o.getInheritable('MediaBox').toString()
      const cb = o.getInheritable('CropBox').toString()
      doc.beginOperation('Crop')
      // Inset by 50/60/70/80 in the coordinates getBounds reports (MuPDF page space).
      p.setPageBox('CropBox', [b[0] + 50, b[1] + 60, b[2] - 70, b[3] - 80])
      doc.endOperation()
      const p2 = doc.loadPage(i)
      const raw = doc.findPage(i).get('CropBox').toString()
      log(
        'S20',
        i,
        'rot',
        o.getInheritable('Rotate').toString(),
        'media',
        mb,
        'crop',
        cb,
        'bounds',
        b,
        '->',
        p2.getBounds(),
        'raw',
        raw
      )
      // setPageBox takes MuPDF page space (what getBounds reports: rotated, y down, origin at the crop box).
      expect(p2.getBounds().map((v) => Math.round(v))).toEqual([0, 0, b[2] - b[0] - 120, b[3] - b[1] - 140])
    }
    doc.undo()
    log('S20 undo last', doc.loadPage(doc.countPages() - 1).getBounds())
  })

  it('S21 content bounds: device vs pixels', () => {
    const b = new DocBuilder(mupdf)
    b.addTextPage(['Margins test', 'second line'], { fontSize: 20 })
    // The same text over a full-page white background, plus art clipped away.
    b.addRawPage(
      [0, 0, 612, 792],
      '1 1 1 rg 0 0 612 792 re f 0 0 0 rg BT /F1 20 Tf 72 700 Td (Margins test) Tj ET q 0 0 10 10 re W n 500 500 50 50 re f Q'
    )
    const doc = openPdf(mupdf, b.save(''))
    b.destroy()
    const docs = [doc, openPdf(mupdf, fixture('pages500').bytes())]

    const deviceBounds = (page: Mupdf.Page): number[] => {
      let r = [Infinity, Infinity, -Infinity, -Infinity]
      const add = (q: readonly number[]): void => {
        const [a = 0, c = 0, d = 0, e = 0] = q
        const [r0 = 0, r1 = 0, r2 = 0, r3 = 0] = r
        r = [Math.min(r0, a), Math.min(r1, c), Math.max(r2, d), Math.max(r3, e)]
      }
      // A null stroke state means fill bounds; the d.ts types it as required.
      const none = null as unknown as Mupdf.StrokeState
      const dev = new mupdf.Device({
        fillPath: (path, _eo, ctm) => {
          add(path.getBounds(none, ctm))
        },
        strokePath: (path, stroke, ctm) => {
          add(path.getBounds(stroke, ctm))
        },
        fillText: (text, ctm) => {
          add(text.getBounds(none, ctm))
        },
        strokeText: (text, stroke, ctm) => {
          add(text.getBounds(stroke, ctm))
        },
        fillImage: (_img, ctm) => {
          add(mupdf.Rect.transform([0, 0, 1, 1], ctm))
        },
        fillImageMask: (_img, ctm) => {
          add(mupdf.Rect.transform([0, 0, 1, 1], ctm))
        },
        fillShade: (_s, ctm) => {
          add(mupdf.Rect.transform([0, 0, 1, 1], ctm))
        }
      })
      page.run(dev, mupdf.Matrix.identity)
      dev.close()
      return r.map((v) => Math.round(v))
    }
    const pixelBounds = (page: Mupdf.Page, scale: number): number[] => {
      const pm = page.toPixmap(mupdf.Matrix.scale(scale, scale), mupdf.ColorSpace.DeviceGray, false, true)
      const w = pm.getWidth()
      const h = pm.getHeight()
      const px = pm.getPixels()
      let x0 = w
      let y0 = h
      let x1 = -1
      let y1 = -1
      for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++)
          if ((px[y * w + x] ?? 255) < 240) {
            if (x < x0) x0 = x
            if (x > x1) x1 = x
            if (y < y0) y0 = y
            if (y > y1) y1 = y
          }
      const [ox, oy] = page.getBounds()
      return [x0 / scale + ox, y0 / scale + oy, (x1 + 1) / scale + ox, (y1 + 1) / scale + oy].map((v) =>
        Math.round(v)
      )
    }
    for (const [di, d] of docs.entries())
      for (const i of di === 0 ? [0, 1] : [0]) {
        const p = d.loadPage(i)
        let t = performance.now()
        const dv = deviceBounds(p)
        const td = performance.now() - t
        t = performance.now()
        const pv = pixelBounds(p, 0.5)
        const tp = performance.now() - t
        log('S21', di, i, 'device', dv, `${td.toFixed(1)}ms`, 'pixels@0.5', pv, `${tp.toFixed(1)}ms`)
        if (di === 0 && i === 1) {
          // A full-page white background: the device sees the whole page, the pixels only the text.
          expect(dv).toEqual([0, 0, 612, 792])
          expect(pv[2]).toBeLessThan(400)
        } else
          pv.forEach((v, k) => {
            expect(Math.abs(v - (dv[k] ?? 0))).toBeLessThanOrEqual(2)
          })
      }
  })

  it('S22 page labels: set, read, undo', () => {
    const doc = openPdf(mupdf, fixture('outline').bytes())
    doc.enableJournal()
    const labels = (): string[] => {
      const out: string[] = []
      for (let i = 0; i < doc.countPages(); i++) out.push(doc.loadPage(i).getLabel())
      return out
    }
    log('S22 before', labels())
    doc.beginOperation('Labels')
    doc.setPageLabels(0, 'r')
    doc.setPageLabels(2, 'D', 'A-', 1)
    doc.setPageLabels(5, '\0', 'Back')
    doc.endOperation()
    log('S22 after', labels(), doc.getTrailer().get('Root', 'PageLabels').toString())
    expect(labels()).toEqual(['i', 'ii', 'A-1', 'A-2', 'A-3', 'Back'])
    doc.beginOperation('Labels 2')
    doc.deletePageLabels(2)
    doc.endOperation()
    log('S22 deleted range at 2', labels())
    doc.undo()
    doc.undo()
    log('S22 undone', labels(), doc.getTrailer().get('Root', 'PageLabels').toString())
    expect(labels()).toEqual(['1', '2', '3', '4', '5', '6'])
    doc.redo()
    doc.beginOperation('Reverse')
    doc.rearrangePages([5, 4, 3, 2, 1, 0])
    doc.endOperation()
    log('S22 labels after reverse', labels())
    // rearrangePages drops /PageLabels (see S22b).
    expect(labels()).toEqual(['1', '2', '3', '4', '5', '6'])
  })

  it('S22b what rearrangePages does to the catalog', () => {
    const doc = openPdf(mupdf, linkedDoc())
    doc.setPageLabels(0, 'r')
    doc.setPageLabels(2, 'D', 'A-', 1)
    const fm = openPdf(mupdf, fixture('forms').bytes())
    doc
      .getTrailer()
      .get('Root')
      .put('AcroForm', doc.newGraftMap().graftObject(fm.getTrailer().get('Root', 'AcroForm')))
    const root = (): string => doc.getTrailer().get('Root').resolve().toString()
    log('S22b root before', root())
    doc.enableJournal()
    doc.beginOperation('Reorder')
    doc.rearrangePages([1, 0, 2, 3, 4, 5])
    doc.endOperation()
    log('S22b root after', root())
    const after = doc.getTrailer().get('Root').resolve()
    expect(after.get('AcroForm').isNull()).toBe(true)
    expect(after.get('PageLabels').isNull()).toBe(true)

    // H: put back what it dropped (catalog keys and other name trees), in the same operation.
    const att = openPdf(mupdf, fixture('attachments').bytes())
    const forms = openPdf(mupdf, fixture('forms').bytes())
    for (const d of [att, forms]) {
      d.setPageLabels(0, 'A')
      d.getTrailer().get('Root').put('Lang', d.newString('en-GB'))
      d.enableJournal()
      const show = (tag: string): void => {
        log(
          'H',
          tag,
          d.getTrailer().get('Root').resolve().toString().slice(0, 300),
          'files',
          Object.keys(d.getEmbeddedFiles()),
          'widgets',
          d.loadPage(0).getWidgets().length
        )
      }
      show('before')
      d.beginOperation('Reorder')
      const r = d.getTrailer().get('Root')
      const keep = new Map<string, Mupdf.PDFObject>()
      r.forEach((v, k) => keep.set(String(k), v))
      const oldNames = new Map<string, Mupdf.PDFObject>()
      r.get('Names').forEach((v, k) => oldNames.set(String(k), v))
      r.put('Names', r.get('Names'))
      d.rearrangePages([...Array(d.countPages()).keys()].reverse())
      for (const [k, v] of keep) if (r.get(k).isNull()) r.put(k, v)
      const names = r.get('Names')
      if (!names.isNull()) for (const [k, v] of oldNames) if (names.get(k).isNull()) names.put(k, v)
      d.loadOutline()
      d.endOperation()
      show('after')
      d.undo()
      show('undo')
      d.redo()
      show('redo')
      const re = openPdf(mupdf, save(d, 'garbage'))
      log(
        'H saved',
        'files',
        Object.keys(re.getEmbeddedFiles()),
        'widgets',
        re.loadPage(0).getWidgets().length,
        'label',
        re.loadPage(0).getLabel()
      )
      expect(Object.keys(re.getEmbeddedFiles())).toEqual(Object.keys(d.getEmbeddedFiles()))
      expect(re.loadPage(0).getLabel()).toBe('A')
      expect(re.getTrailer().get('Root', 'Lang').asString()).toBe('en-GB')
    }
  })

  it('S23 timing on pages500 and pages1500', () => {
    for (const name of ['pages500', 'pages1500'] as const) {
      const doc = openPdf(mupdf, fixture(name).bytes())
      doc.enableJournal()
      const n = doc.countPages()
      const time = (label: string, fn: () => void): void => {
        const t = performance.now()
        fn()
        log('S23', name, label, `${(performance.now() - t).toFixed(1)}ms`)
      }
      const op = (label: string, order: number[]): void => {
        time(label, () => {
          doc.beginOperation(label)
          const root = doc.getTrailer().get('Root')
          root.put('Names', root.get('Names'))
          doc.rearrangePages(order)
          doc.loadOutline()
          doc.endOperation()
        })
      }
      const all = [...Array(n).keys()]
      op('move last to front', [n - 1, ...all.slice(0, -1)])
      op('reverse', [...all].reverse())
      op(
        'delete half',
        all.filter((i) => i % 2 === 0)
      )
      time('undo', () => {
        doc.undo()
      })
      time('redo', () => {
        doc.redo()
      })
      time('sizes', () => {
        for (let i = 0; i < doc.countPages(); i++) doc.loadPage(i).getBounds()
      })
      time('save full', () => save(doc, 'garbage'))
    }
  })
})
