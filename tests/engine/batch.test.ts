import type * as Mupdf from 'mupdf'
import { beforeAll, describe, expect, it } from 'vitest'
import { nodeRecognizer } from '../../src/cli/recognizer'
import { provideMupdf } from '../../src/engine/annotations/annotations'
import { runSteps, type StepContext } from '../../src/engine/batch/pipeline'
import type { MupdfModule } from '../../src/engine/engine'
import { loadMupdf } from '../../src/engine/core/load-mupdf'
import {
  newStep,
  outputName,
  passwordsNeeded,
  sanitizeAction,
  sanitizeStep,
  stepLabel,
  type ActionStep,
  type StepKind
} from '../../src/shared/automation/actions'
import { batchLog, overwritesInput, runBatch, type BatchInput } from '../../src/shared/automation/batch'
import { fixture } from '../support/fixtures'

let mupdf: MupdfModule
beforeAll(async () => {
  mupdf = await loadMupdf()
  mupdf.setLog(null)
  provideMupdf(mupdf)
})

const KINDS: StepKind[] = [
  'ocr',
  'optimize',
  'watermark',
  'headerFooter',
  'bates',
  'flatten',
  'sanitize',
  'security'
]

function ctx(over: Partial<StepContext> = {}): StepContext {
  return {
    fileName: 'test.pdf',
    date: '2026-10-30',
    passwords: {},
    bates: null,
    fontBytes: () => Promise.resolve(undefined),
    recognizer: (langs, pages) => nodeRecognizer(langs, pages, 2),
    progress: () => undefined,
    cancelled: () => false,
    ...over
  }
}

const textOf = (bytes: Uint8Array, password?: string): string => {
  const doc = mupdf.Document.openDocument(bytes, 'application/pdf')
  if (password) doc.authenticatePassword(password)
  let t = ''
  for (let i = 0; i < doc.countPages(); i++) t += doc.loadPage(i).toStructuredText('').asText()
  doc.destroy()
  return t
}

describe('Actions (M18)', () => {
  it('every new step passes its own check; broken ones don’t', () => {
    for (const k of KINDS) expect(sanitizeStep(newStep(k)), k).toEqual(newStep(k))
    expect(
      sanitizeStep({
        kind: 'ocr',
        languages: [],
        redo: false,
        deskew: true,
        autoRotate: true,
        contrast: false
      })
    ).toBeNull()
    expect(sanitizeStep({ ...newStep('watermark'), opacity: 5 })).toBeNull()
    expect(sanitizeStep({ ...newStep('bates'), slots: { footerRight: 'no token' } })).toBeNull()
    expect(
      sanitizeStep({ ...newStep('security'), openPassword: false, permissionsPassword: false })
    ).toBeNull()
    expect(sanitizeStep({ kind: 'format-disk' })).toBeNull()
    const action = { id: 'a1', name: ' Scans ', steps: KINDS.map(newStep) }
    expect(sanitizeAction(action)).toMatchObject({ id: 'a1', name: 'Scans' })
    expect(sanitizeAction({ ...action, id: '../x' })).toBeNull()
    expect(sanitizeAction({ ...action, steps: [] })).toBeNull()
    expect(passwordsNeeded({ steps: [newStep('security')] })).toEqual({ open: true, permissions: false })
    expect(stepLabel(newStep('watermark'))).toBe('Watermark “DRAFT”')
  })

  it('output names from the pattern, made safe; outputs never overwrite inputs', () => {
    const t = { name: 'Report Q3.pdf', n: 4, date: '2026-10-30', action: 'Scans' }
    expect(outputName('{name}-{action}', t)).toBe('Report Q3-Scans.pdf')
    expect(outputName('{n}_{date}_{name}', t)).toBe('4_2026-10-30_Report Q3.pdf')
    expect(outputName('a/b:c*', t)).toBe('a_b_c_.pdf')
    expect(outputName('', t)).toBe('Report Q3-Scans.pdf')
    expect(overwritesInput('C:\\Docs\\a.pdf', ['c:/docs/A.pdf'], true)).toBe(true)
    expect(overwritesInput('/docs/a.pdf', ['/docs/A.pdf'], false)).toBe(false)
  })
})

describe('the step pipeline (M18)', () => {
  it('watermark, header & footer and flatten in one go; text and annotations as asked', async () => {
    const steps: ActionStep[] = [
      newStep('watermark'),
      {
        ...newStep('headerFooter'),
        slots: { footerCenter: 'Page {page} of {total} {filename}' }
      } as ActionStep,
      newStep('flatten')
    ]
    const out = await runSteps(fixture('printMix').bytes(), undefined, steps, ctx())
    const text = textOf(out.bytes)
    expect(text).toContain('DRAFT')
    expect(text).toContain('Page 2 of 3 test.pdf')
    const doc = mupdf.Document.openDocument(out.bytes, 'application/pdf')
    const annots = (doc.loadPage(0) as Mupdf.PDFPage).getAnnotations().length
    expect(annots).toBe(0)
    doc.destroy()
  })

  it('Bates numbers count on from file to file', async () => {
    const c = ctx()
    const step = newStep('bates')
    const a = await runSteps(fixture('printMix').bytes(), undefined, [step], c)
    const b = await runSteps(fixture('printMix').bytes(), undefined, [step], c)
    expect(textOf(a.bytes)).toContain('DOC000003')
    expect(textOf(b.bytes)).toContain('DOC000004')
    expect(textOf(b.bytes)).toContain('DOC000006')
    expect(c.bates).toBe(7)
  })

  it('security with the passwords given when it runs; later steps open it with them', async () => {
    const steps: ActionStep[] = [
      { ...newStep('security'), permissionsPassword: true } as ActionStep,
      newStep('watermark')
    ]
    await expect(runSteps(fixture('simple').bytes(), undefined, steps, ctx())).rejects.toThrow('wasn’t given')
    const out = await runSteps(
      fixture('simple').bytes(),
      undefined,
      steps,
      ctx({ passwords: { open: 'o-pass', permissions: 'p-pass' } })
    )
    const doc = mupdf.Document.openDocument(out.bytes, 'application/pdf')
    expect(doc.needsPassword()).toBe(true)
    expect(doc.authenticatePassword('o-pass')).toBeGreaterThan(0)
    doc.destroy()
    expect(textOf(out.bytes, 'p-pass')).toContain('DRAFT')
  })

  it('optimize and sanitize run; a damaged file fails before any step', async () => {
    const out = await runSteps(
      fixture('sanitize').bytes(),
      undefined,
      [newStep('sanitize'), newStep('optimize')],
      ctx()
    )
    expect(textOf(out.bytes)).not.toContain('SECRET-LAYER-1105')
    const bad = new TextEncoder().encode('%PDF-1.7\nthis is not really a pdf')
    await expect(runSteps(bad, undefined, [newStep('watermark')], ctx())).rejects.toThrow(/PDF|damaged/)
  })

  it('OCR with tesseract.js in Node: the scan becomes searchable; a page with text is left alone', async () => {
    const out = await runSteps(fixture('scan300').bytes(), undefined, [newStep('ocr')], ctx())
    expect(textOf(out.bytes)).toContain('Quarterly report')
    const again = await runSteps(out.bytes, undefined, [newStep('ocr')], ctx())
    expect(again.notes).toEqual(['Text recognition: every page already had text.'])
  }, 120_000)
})

describe('batch runs (M18 acceptance)', () => {
  it('20 files with one damaged: the other 19 finish, the failure is reported', async () => {
    const good = fixture('simple').bytes()
    const inputs: BatchInput[] = Array.from({ length: 20 }, (_, i) => ({
      name: i === 6 ? 'broken.pdf' : `file-${i + 1}.pdf`,
      where: `/in/${i === 6 ? 'broken.pdf' : `file-${i + 1}.pdf`}`,
      read: () => Promise.resolve(i === 6 ? new TextEncoder().encode('%PDF-1.4 garbage') : good)
    }))
    const written = new Map<string, Uint8Array>()
    const steps = [newStep('watermark'), newStep('headerFooter')]
    const outcomes = await runBatch(
      inputs,
      {
        process: (bytes, input) => runSteps(bytes, undefined, steps, ctx({ fileName: input.name })),
        write: (name, bytes) => {
          written.set(name, bytes)
          return Promise.resolve(name)
        }
      },
      { pattern: '{name}-{action}', action: 'Stamp', date: '2026-10-30' }
    )
    expect(outcomes).toHaveLength(20)
    expect(outcomes.filter((o) => o.ok)).toHaveLength(19)
    expect(written.size).toBe(19)
    const failed = outcomes.find((o) => !o.ok)
    expect(failed?.name).toBe('broken.pdf')
    expect(failed?.error).toMatch(/PDF|damaged/)
    expect(textOf(written.get('file-20-Stamp.pdf') ?? new Uint8Array())).toContain('DRAFT')
    const log = batchLog(outcomes, {
      action: 'Stamp',
      steps: steps.map(stepLabel),
      started: new Date(),
      total: 20
    })
    expect(log).toContain('done: 19; failed: 1')
    expect(log).toContain('FAILED  /in/broken.pdf')
  }, 120_000)

  it('the same name twice gets a number; cancel stops before the next file', async () => {
    const good = fixture('simple').bytes()
    const input = (where: string): BatchInput => ({ name: 'a.pdf', where, read: () => Promise.resolve(good) })
    let stop = false
    const outcomes = await runBatch(
      [input('/x/a.pdf'), input('/y/a.pdf'), input('/z/a.pdf')],
      {
        process: (bytes) => Promise.resolve({ bytes, notes: [] }),
        write: (name) => Promise.resolve(name),
        onDone: (i) => {
          if (i === 1) stop = true
        },
        cancelled: () => stop
      },
      { pattern: '{name}', action: 'x', date: 'd' }
    )
    expect(outcomes.map((o) => o.output)).toEqual(['a.pdf', 'a (2).pdf'])
  })
})
