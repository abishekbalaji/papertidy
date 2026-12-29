import type * as Mupdf from 'mupdf'
import { beforeAll, describe, expect, it } from 'vitest'
import type { MupdfModule } from '../../src/engine/engine'
import { loadMupdf } from '../../src/engine/core/load-mupdf'
import { fixture } from '../support/fixtures'
import { countInRect, renderRgb, save } from './helpers'

let mupdf: MupdfModule
beforeAll(async () => {
  mupdf = await loadMupdf()
  mupdf.setLog(null)
})

const log = (...a: unknown[]): void => {
  process.stdout.write(`SPIKE ${a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ')}\n`)
}

const open = (name: string): Mupdf.PDFDocument => new mupdf.PDFDocument(fixture(name).bytes())

function widget(doc: Mupdf.PDFDocument, page: number, name: string, nth = 0): Mupdf.PDFWidget {
  const w = doc
    .loadPage(page)
    .getWidgets()
    .filter((x) => x.getName() === name)[nth]
  if (!w) throw new Error(`no widget ${name}`)
  return w
}

/** Dark pixels inside a widget's bounds (how much is drawn there). */
function ink(doc: Mupdf.PDFDocument, page: number, rect: Mupdf.Rect): number {
  const img = renderRgb(mupdf, doc.loadPage(page))
  return countInRect(img, rect, (r, g, b) => r + g + b < 300).hits
}

function state(doc: Mupdf.PDFDocument, page: number, name: string, nth = 0): string {
  const w = widget(doc, page, name, nth)
  const o = w.getObject()
  return `${name}: value=${JSON.stringify(w.getValue())} V=${o.get('V').toString()} pV=${o.get('Parent', 'V').toString()} AS=${o.get('AS').toString()}`
}

describe('M6 spikes', () => {
  it('S24 filling every field type in journal operations; appearances; undo; save', () => {
    const doc = open('forms')
    doc.enableJournal()
    const name = widget(doc, 0, 'name')
    const r = name.getBounds()
    const before = ink(doc, 0, r)
    doc.beginOperation('Fill')
    log('setTextValue ret', name.setTextValue('Grace Brewster Murray Hopper'))
    log('update ret', name.update())
    doc.endOperation()
    log('name after', state(doc, 0, 'name'), 'ink', before, '->', ink(doc, 0, r))
    expect(name.getValue()).toBe('Grace Brewster Murray Hopper')
    expect(ink(doc, 0, r)).toBeGreaterThan(before)
    doc.undo()
    log('name undone', state(doc, 0, 'name'), 'ink', ink(doc, 0, r))
    expect(widget(doc, 0, 'name').getValue()).toBe('Ada Lovelace')
    expect(ink(doc, 0, r)).toBe(before)
    doc.redo()

    const ops: [string, (d: Mupdf.PDFDocument) => unknown][] = [
      ['color', (d) => widget(d, 0, 'color').setChoiceValue('Blue')],
      ['agree', (d) => widget(d, 0, 'agree').toggle()],
      ['size', (d) => widget(d, 0, 'size', 1).toggle()],
      ['zip', (d) => widget(d, 0, 'zip').setTextValue('12345678')],
      ['short', (d) => widget(d, 0, 'short').setTextValue('toolongvalue')],
      ['notes', (d) => widget(d, 0, 'notes').setTextValue('Line A\nLine B\nLine C')]
    ]
    for (const [n, op] of ops) {
      doc.beginOperation(`Fill ${n}`)
      const ret = op(doc)
      for (const w of doc.loadPage(0).getWidgets()) if (w.getName() === n) w.update()
      doc.endOperation()
      log(n, 'ret', ret, state(doc, 0, n, n === 'size' ? 1 : 0))
    }
    log('size kid0', state(doc, 0, 'size', 0))
    expect(widget(doc, 0, 'size', 0).getObject().get('AS').asName()).toBe('Off')
    expect(widget(doc, 0, 'size', 1).getObject().get('AS').asName()).toBe('Large')
    // MuPDF doesn't enforce /MaxLen: the engine must.
    expect(widget(doc, 0, 'short').getValue()).toBe('toolongvalue')
    log('journal', doc.getJournal())
    const re = new mupdf.PDFDocument(save(doc, 'garbage=1,compress'))
    for (const n of ['name', 'color', 'agree', 'zip', 'short', 'notes']) log('reopened', state(re, 0, n))
    log('reopened size', state(re, 0, 'size', 0), state(re, 0, 'size', 1))
    // Toggle again turns a checkbox off?
    doc.beginOperation('toggle off')
    widget(doc, 0, 'agree').toggle()
    doc.endOperation()
    log('agree toggled twice', state(doc, 0, 'agree'))

    // Custom on-state.
    const ex = open('formsExtra')
    ex.enableJournal()
    log(
      'subscribe before',
      state(ex, 0, 'subscribe'),
      'AP N keys',
      ex
        .loadPage(0)
        .getWidgets()
        .find((w) => w.getName() === 'subscribe')
        ?.getObject()
        .get('AP', 'N')
        .toString()
    )
    ex.beginOperation('t')
    widget(ex, 0, 'subscribe').toggle()
    widget(ex, 0, 'subscribe').update()
    ex.endOperation()
    log('subscribe after', state(ex, 0, 'subscribe'))
    expect(widget(ex, 0, 'subscribe').getValue()).toBe('Subscribed')
    log('plan kids', state(ex, 0, 'plan', 0), state(ex, 0, 'plan', 1))
    log(
      'read-only id: setTextValue ret',
      (() => {
        try {
          return widget(ex, 0, 'id').setTextValue('changed')
        } catch (e) {
          return String(e)
        }
      })(),
      state(ex, 0, 'id')
    )
    log(
      'editable combo country options',
      widget(ex, 1, 'country').getOptions(),
      'set free text ret',
      widget(ex, 1, 'country').setChoiceValue('Narnia'),
      state(ex, 1, 'country')
    )
    log(
      'flags name',
      widget(ex, 0, 'name').getFieldFlags(),
      'id',
      widget(ex, 0, 'id').getFieldFlags(),
      widget(ex, 0, 'id').isReadOnly()
    )
    // MuPDF doesn't refuse read-only fields either.
    expect(widget(ex, 0, 'id').getValue()).toBe('changed')
    log('maxlen short', widget(doc, 0, 'short').getMaxLen(), 'label', widget(doc, 0, 'name').getLabel())
  })

  it('S25 multi-select list box', () => {
    const doc = open('formsExtra')
    doc.enableJournal()
    const w = widget(doc, 0, 'colors')
    const r = w.getBounds()
    const before = ink(doc, 0, r)
    log('colors', w.getOptions(), w.getOptions(true), state(doc, 0, 'colors'))
    doc.beginOperation('multi')
    const o = w.getObject()
    const v = doc.newArray()
    v.push(doc.newString('Red'))
    v.push(doc.newString('Blue'))
    o.put('V', v)
    const idx = doc.newArray()
    idx.push(0)
    idx.push(2)
    o.put('I', idx)
    log('update', w.update())
    doc.endOperation()
    log('after', state(doc, 0, 'colors'), 'ink', before, '->', ink(doc, 0, r))
    // Writing /V through PDFObject doesn't make MuPDF rebuild the appearance.
    expect(ink(doc, 0, r)).toBe(before)
    log('AP', o.get('AP', 'N').readStream().asString().slice(0, 400))
    // Single choice through the API on a multi list.
    doc.beginOperation('single')
    log('setChoiceValue', widget(doc, 0, 'colors').setChoiceValue('Green'))
    widget(doc, 0, 'colors').update()
    doc.endOperation()
    log(
      'single after',
      state(doc, 0, 'colors'),
      'I',
      widget(doc, 0, 'colors').getObject().get('I').toString()
    )
  })

  it('S25b forcing a list box appearance after writing /V', () => {
    const doc = open('formsExtra')
    const w0 = widget(doc, 0, 'colors')
    const r = w0.getBounds()
    w0.setChoiceValue('Green')
    w0.update()
    log(
      'single Green AP',
      w0.getObject().get('AP', 'N').readStream().asString().replace(/\n/g, ' | ').slice(0, 500),
      'ink',
      ink(doc, 0, r)
    )
    // MuPDF's list box appearance never shows the selection: no fill colour at all.
    expect(w0.getObject().get('AP', 'N').readStream().asString()).not.toContain(' rg')
    const multi = (how: string, mark: (w: Mupdf.PDFWidget) => void): void => {
      const d = open('formsExtra')
      const w = widget(d, 0, 'colors')
      const o = w.getObject()
      const v = d.newArray()
      v.push(d.newString('Red'))
      v.push(d.newString('Blue'))
      mark(w)
      o.put('V', v)
      const idx = d.newArray()
      idx.push(0)
      idx.push(2)
      o.put('I', idx)
      const ret = w.update()
      log(
        'S25b',
        how,
        'update',
        ret,
        'value',
        w.getValue(),
        'AP',
        o.get('AP', 'N').readStream().asString().replace(/\n/g, ' | ').slice(0, 300)
      )
    }
    multi('setChoiceValue first', (w) => w.setChoiceValue('Red'))
    multi('setFlags', (w) => {
      w.setFlags(w.getFlags())
    })
  })

  it('S26b resetForm variants', () => {
    for (const how of ['all fields, exclude=false', 'null, exclude=true']) {
      const doc = open('forms')
      doc.beginOperation('x')
      widget(doc, 0, 'name').setTextValue('Changed')
      widget(doc, 0, 'agree').toggle()
      widget(doc, 0, 'color').setChoiceValue('Blue')
      doc.endOperation()
      const fields = doc.getTrailer().get('Root', 'AcroForm', 'Fields')
      try {
        if (how.startsWith('all')) doc.resetForm(fields, false)
        else doc.resetForm(doc.newNull(), true)
        log(
          'S26b',
          how,
          state(doc, 0, 'name'),
          state(doc, 0, 'agree'),
          state(doc, 0, 'color'),
          'DV name',
          widget(doc, 0, 'name').getObject().get('DV').toString()
        )
        expect(widget(doc, 0, 'name').getValue()).toBe('')
        expect(widget(doc, 0, 'agree').getObject().get('AS').asName()).toBe('Off')
      } catch (e) {
        log('S26b', how, 'threw', String(e))
      }
    }
  })

  it('S26 resetForm and flatten form fields', () => {
    const doc = open('forms')
    doc.enableJournal()
    doc.beginOperation('fill')
    widget(doc, 0, 'name').setTextValue('Changed')
    widget(doc, 0, 'agree').toggle()
    doc.endOperation()
    log('before reset', state(doc, 0, 'name'), state(doc, 0, 'agree'))
    doc.beginOperation('reset')
    doc.resetForm(doc.newArray(), true)
    doc.endOperation()
    log('after reset (exclude none)', state(doc, 0, 'name'), state(doc, 0, 'agree'), state(doc, 0, 'color'))
    // An empty list with exclude=true resets nothing (S26b: pass all fields, or null).
    expect(widget(doc, 0, 'name').getValue()).toBe('Changed')
    const r = widget(doc, 0, 'name').getBounds()
    log('ink after reset', ink(doc, 0, r))
    for (const w of doc.loadPage(0).getWidgets()) w.update()
    log('ink after update', ink(doc, 0, r))
    doc.undo()
    log('reset undone', state(doc, 0, 'name'))

    // Flatten: bake widgets only.
    const f = open('forms')
    const page = f.loadPage(0)
    const before = renderRgb(mupdf, page)
    f.enableJournal()
    f.beginOperation('flatten')
    f.bake(false, true)
    f.endOperation()
    const after = renderRgb(mupdf, f.loadPage(0))
    let diff = 0
    for (let i = 0; i < before.px.length; i++)
      if (Math.abs((before.px[i] ?? 0) - (after.px[i] ?? 0)) > 40) diff++
    log(
      'flatten: widgets left',
      f.loadPage(0).getWidgets().length,
      'annots',
      f.findPage(0).get('Annots').toString().slice(0, 80),
      'AcroForm',
      f.getTrailer().get('Root', 'AcroForm').toString().slice(0, 120),
      'pixels differing',
      diff,
      'of',
      before.px.length / 3
    )
    f.undo()
    log('flatten undone widgets', f.loadPage(0).getWidgets().length)
    expect(f.getTrailer().get('Root', 'AcroForm').isNull()).toBe(false)
  })

  it('S27 JavaScript never runs', () => {
    const doc = open('formsExtra')
    log('isJSSupported', doc.isJSSupported())
    expect(doc.isJSSupported()).toBe(false)
    doc.disableJS()
    doc.enableJournal()
    doc.beginOperation('fill')
    widget(doc, 0, 'total').setTextValue('42')
    widget(doc, 0, 'total').update()
    doc.endOperation()
    log('total', state(doc, 0, 'total'))
    const re = new mupdf.PDFDocument(save(doc, 'garbage=1'))
    log('total reopened', state(re, 0, 'total'))
    expect(widget(re, 0, 'total').getValue()).toBe('42')
    log('page text has SCRIPT', re.loadPage(0).toStructuredText('').asText().includes('SCRIPT'))
  })

  it('S28 XFA detection and removal', () => {
    for (const name of ['forms', 'xfaHybrid', 'xfaPure']) {
      const d = open(name)
      const root = d.getTrailer().get('Root')
      log(
        name,
        'XFA',
        !root.get('AcroForm', 'XFA').isNull(),
        'fields',
        root.get('AcroForm', 'Fields').length,
        'NeedsRendering',
        root.get('NeedsRendering').toString(),
        'widgets',
        d.loadPage(0).getWidgets().length
      )
    }
    const h = open('xfaHybrid')
    h.enableJournal()
    h.beginOperation('fill')
    h.getTrailer().get('Root', 'AcroForm').delete('XFA')
    widget(h, 0, 'hybridName').setTextValue('Typed in PaperTidy')
    h.endOperation()
    log(
      'hybrid after',
      state(h, 0, 'hybridName'),
      'XFA',
      h.getTrailer().get('Root', 'AcroForm', 'XFA').toString()
    )
    h.undo()
    log(
      'hybrid undone',
      state(h, 0, 'hybridName'),
      'XFA back',
      !h.getTrailer().get('Root', 'AcroForm', 'XFA').isNull()
    )
    expect(h.getTrailer().get('Root', 'AcroForm', 'XFA').isNull()).toBe(false)
  })

  it('S29 creating fields (form designer)', () => {
    const b = new mupdf.PDFDocument()
    b.insertPage(-1, b.addPage([0, 0, 612, 792], 0, {}, ''))
    b.enableJournal()
    b.beginOperation('add fields')
    const page = b.loadPage(0)
    const root = b.getTrailer().get('Root')
    const helv = b.addSimpleFont(new mupdf.Font('Helvetica'))
    root.put(
      'AcroForm',
      b.addObject({ Fields: [], DA: b.newString('/Helv 0 Tf 0 g'), DR: { Font: { Helv: helv } } })
    )
    const fields = root.get('AcroForm', 'Fields')
    const make = (rect: Mupdf.Rect, keys: Record<string, Mupdf.PDFObject>): Mupdf.PDFAnnotation => {
      const a = page.createAnnotation('Widget')
      a.setRect(rect)
      const o = a.getObject()
      for (const [k, v] of Object.entries(keys)) o.put(k, v)
      fields.push(o)
      return a
    }
    const s = (v: string): Mupdf.PDFObject => b.newString(v)
    const n = (v: string): Mupdf.PDFObject => b.newName(v)
    const tx = make([72, 72, 300, 92], {
      FT: n('Tx'),
      T: s('first'),
      DA: s('/Helv 12 Tf 0 g'),
      V: s('hello')
    })
    const cb = make([72, 110, 88, 126], {
      FT: n('Btn'),
      T: s('check'),
      DA: s('/ZaDb 0 Tf 0 g'),
      V: n('Off'),
      AS: n('Off')
    })
    const ch = make([72, 140, 232, 160], {
      FT: n('Ch'),
      T: s('pick'),
      DA: s('/Helv 12 Tf 0 g'),
      Ff: b.newInteger(1 << 17),
      Opt: (() => {
        const a = b.newArray()
        for (const o of ['One', 'Two']) a.push(s(o))
        return a
      })(),
      V: s('Two')
    })
    const sig = make([72, 200, 300, 260], { FT: n('Sig'), T: s('sign') })
    for (const a of [tx, cb, ch, sig]) log('update', a.update())
    b.endOperation()
    const saved = save(b, 'garbage,compress')
    const re = new mupdf.PDFDocument(saved)
    log(
      'created',
      re
        .loadPage(0)
        .getWidgets()
        .map(
          (w) =>
            `${w.getFieldType()}:${w.getName()}=${w.getValue()} AP=${!w.getObject().get('AP').isNull()} APkeys=${w.getObject().get('AP', 'N').isDictionary() && !w.getObject().get('AP', 'N').isStream() ? w.getObject().get('AP', 'N').toString().slice(0, 60) : 'stream'}`
        )
    )
    log('ink in text field', ink(re, 0, [72, 72, 300, 92]))
    // Toggle the new checkbox.
    const w = re
      .loadPage(0)
      .getWidgets()
      .find((x) => x.getName() === 'check')
    log('check toggle', w?.toggle(), w?.getValue(), w?.getObject().get('AS').toString())
    expect(
      re
        .loadPage(0)
        .getWidgets()
        .map((x) => x.getFieldType())
    ).toEqual(['text', 'checkbox', 'combobox', 'signature'])
    expect(w?.getValue()).toBe('Yes')
  })
})
