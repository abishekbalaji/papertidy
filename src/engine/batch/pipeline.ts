import type * as Mupdf from 'mupdf'
import { stepLabel, type ActionStep, type OcrStep } from '@shared/automation/actions'
import type { FontRef } from '@shared/text/fonts'
import { TRY_ROTATIONS_BELOW, type OcrPage, type OcrWord } from '@shared/text/ocr'
import { optionsFor } from '@shared/convert/optimize'
import { reopenPassword, type SecuritySpec } from '@shared/document/security'
import { mupdfModule } from '../annotations/annotations'
import { addPageText, addWatermark } from '../content/decorations'
import { flattenAnnotations } from '../annotations/flatten'
import { pagesWithoutText, renderForOcr, writeOcrResults } from '../text/ocr'
import { optimizeDocument } from '../optimize/optimize'
import { saveOutput } from '../core/output'
import { sanitize } from '../redaction/sanitize'
import { applySecurity, SecurityError } from '../document/security'

/**
 * Runs an Action's steps on one file (M18, D-041), with the same engine
 * functions the app's own dialogs use. Each step opens the bytes the step
 * before wrote. Text recognition is injected: the app's Tesseract pool in
 * the renderer, or tesseract.js in Node for the CLI.
 */

export interface Recognized {
  readonly words: readonly OcrWord[]
  readonly confidence: number
  /** Tesseract's text-only PDF of the page (the glyphless font comes from it). */
  readonly pdf: Uint8Array
  readonly skew: number
}

export interface Recognizer {
  /** How many pages may be recognized at once. */
  readonly size: number
  recognize(png: Uint8Array, opts: { readonly deskew: boolean }): Promise<Recognized>
  terminate(): Promise<void>
}

export interface StepContext {
  /** For {filename} in headers and footers. */
  readonly fileName: string
  /** For {date}. */
  readonly date: string
  /** The Security step's passwords (asked when the Action runs). */
  readonly passwords: { readonly open?: string | undefined; readonly permissions?: string | undefined }
  /** The next Bates number (counting on from file to file); updated as files are numbered. */
  bates: number | null
  fontBytes(ref: FontRef): Promise<Uint8Array | undefined>
  recognizer(languages: readonly string[], pages: number): Promise<Recognizer>
  progress(text: string): void
  cancelled(): boolean
}

export class StepError extends Error {}

const QUARTERS = [90, 180, 270] as const

function open(bytes: Uint8Array, password: string | undefined): Mupdf.PDFDocument {
  const M = mupdfModule()
  let doc: Mupdf.Document
  try {
    doc = M.Document.openDocument(bytes, 'application/pdf')
  } catch {
    throw new StepError('This file isn’t a PDF PaperTidy can read (it may be damaged).')
  }
  const pdf = doc.asPDF()
  if (!pdf) {
    doc.destroy()
    throw new StepError('This file isn’t a PDF document.')
  }
  if (pdf.needsPassword() && !(password !== undefined && pdf.authenticatePassword(password))) {
    pdf.destroy()
    throw new StepError(password ? 'The password didn’t open this file.' : 'This file needs a password.')
  }
  return pdf
}

/** Opens, changes and saves: one step. */
async function edit(
  bytes: Uint8Array,
  password: string | undefined,
  change: (doc: Mupdf.PDFDocument) => Promise<void> | void
): Promise<Uint8Array> {
  const doc = open(bytes, password)
  try {
    await change(doc)
    return saveOutput(doc, password)
  } finally {
    doc.destroy()
  }
}

async function ocr(
  bytes: Uint8Array,
  password: string | undefined,
  s: OcrStep,
  ctx: StepContext
): Promise<{ bytes: Uint8Array; note: string | null }> {
  const doc = open(bytes, password)
  try {
    const withoutText = pagesWithoutText(doc)
    const pages = s.redo ? Array.from({ length: doc.countPages() }, (_, i) => i) : withoutText
    if (pages.length === 0) return { bytes, note: 'Text recognition: every page already had text.' }
    const rec = await ctx.recognizer(s.languages, pages.length)
    const results: OcrPage[] = []
    let font: Uint8Array | null = null
    try {
      const at = async (page: number, quarter: 0 | 90 | 180 | 270) => {
        const p = doc.loadPage(page)
        try {
          const img = renderForOcr(p, { contrast: s.contrast, quarter })
          return { img, r: await rec.recognize(img.png, { deskew: s.deskew }) }
        } finally {
          p.destroy()
        }
      }
      const poor = (r: Recognized): boolean => r.words.length === 0 || r.confidence < TRY_ROTATIONS_BELOW
      const queue = [...pages]
      let done = 0
      const lane = async (): Promise<void> => {
        for (let page = queue.shift(); page !== undefined; page = queue.shift()) {
          if (ctx.cancelled()) return
          let best = await at(page, 0)
          let quarter: 0 | 90 | 180 | 270 = 0
          if (s.autoRotate && poor(best.r))
            for (const q of QUARTERS) {
              const tried = await at(page, q)
              if (tried.r.confidence > best.r.confidence) {
                best = tried
                quarter = q
              }
              if (!poor(best.r)) break
            }
          if (best.r.words.length > 0) font ??= best.r.pdf
          results.push({
            page,
            width: best.img.width,
            height: best.img.height,
            dpi: best.img.dpi,
            quarter,
            skew: best.r.skew,
            words: [...best.r.words],
            confidence: best.r.words.length > 0 ? best.r.confidence : 0
          })
          ctx.progress(`Recognizing text: page ${++done} of ${pages.length}`)
        }
      }
      await Promise.all(Array.from({ length: Math.max(1, Math.min(rec.size, pages.length)) }, lane))
    } finally {
      await rec.terminate()
    }
    if (ctx.cancelled()) throw new StepError('Cancelled.')
    const fontPdf = font as Uint8Array | null
    if (!fontPdf) return { bytes, note: 'Text recognition: no words were found.' }
    results.sort((a, b) => a.page - b.page)
    writeOcrResults(doc, results, fontPdf, s.redo)
    return { bytes: saveOutput(doc, password), note: null }
  } finally {
    doc.destroy()
  }
}

/** Runs the steps in order; returns the file's new bytes and any notes. Throws StepError. */
export async function runSteps(
  input: Uint8Array,
  password: string | undefined,
  steps: readonly ActionStep[],
  ctx: StepContext
): Promise<{ bytes: Uint8Array; notes: string[] }> {
  let bytes = input
  let pw = password
  const notes: string[] = []
  // A damaged file fails here, before any step.
  open(bytes, pw).destroy()
  for (const [k, s] of steps.entries()) {
    if (ctx.cancelled()) throw new StepError('Cancelled.')
    ctx.progress(`Step ${k + 1} of ${steps.length}: ${stepLabel(s)}`)
    try {
      switch (s.kind) {
        case 'ocr': {
          const r = await ocr(bytes, pw, s, ctx)
          bytes = r.bytes
          if (r.note) notes.push(r.note)
          break
        }
        case 'optimize':
          bytes = optimizeDocument(bytes, pw, optionsFor(s.settings)).bytes
          break
        case 'watermark': {
          const fontBytes = s.text ? await ctx.fontBytes(s.look.font) : undefined
          const image = s.image ? Uint8Array.from(atob(s.image), (c) => c.charCodeAt(0)) : undefined
          bytes = await edit(bytes, pw, (doc) => {
            addWatermark(
              doc,
              {
                content: s.text
                  ? { kind: 'text', text: s.text, ...s.look }
                  : { kind: 'image', scale: s.imageScale },
                opacity: s.opacity,
                rotation: s.rotation,
                anchor: s.anchor,
                offset: [0, 0],
                behind: s.behind,
                pages: null,
                replace: false
              },
              fontBytes,
              image
            )
          })
          break
        }
        case 'headerFooter':
        case 'bates': {
          const fontBytes = await ctx.fontBytes(s.look.font)
          let numbered = 0
          bytes = await edit(bytes, pw, (doc) => {
            const start = s.kind === 'bates' ? (ctx.bates ?? s.bates?.start ?? 1) : 1
            addPageText(
              doc,
              s.kind === 'bates' ? 'Bates' : 'HeaderFooter',
              {
                slots: s.slots,
                look: s.look,
                margins: { top: s.margin, bottom: s.margin, left: s.margin, right: s.margin },
                pages: null,
                startNumber: 1,
                replace: false,
                fileName: ctx.fileName,
                date: ctx.date,
                ...(s.kind === 'bates' && s.bates ? { bates: { ...s.bates, start } } : {})
              },
              fontBytes
            )
            numbered = doc.countPages()
            if (s.kind === 'bates') ctx.bates = start + numbered
          })
          break
        }
        case 'flatten':
          bytes = await edit(bytes, pw, (doc) => {
            if (s.annotations) flattenAnnotations(doc, null)
            // Form fields only: bake(false, true) leaves annotations alone (S26).
            if (s.forms) doc.bake(false, true)
          })
          break
        case 'sanitize':
          bytes = await edit(bytes, pw, (doc) => {
            sanitize(doc, s.options)
          })
          break
        case 'security': {
          const open = s.openPassword ? ctx.passwords.open : null
          const perm = s.permissionsPassword ? ctx.passwords.permissions : null
          if ((s.openPassword && !open) || (s.permissionsPassword && !perm))
            throw new StepError('The password for this step wasn’t given.')
          const spec: SecuritySpec = {
            kind: 'password',
            method: s.method,
            openPassword: open ?? null,
            permissionsPassword: perm ?? null,
            permissions: s.permissions
          }
          bytes = applySecurity(bytes, pw, spec)
          pw = reopenPassword(spec)
          break
        }
      }
    } catch (err) {
      if (err instanceof StepError) throw new StepError(`${stepLabel(s)}: ${err.message}`)
      const why =
        err instanceof SecurityError
          ? 'the security settings were refused'
          : err instanceof Error && err.message === 'MARKS_PRESENT'
            ? 'apply or remove the redaction marks first'
            : err instanceof Error
              ? err.message
              : String(err)
      throw new StepError(`${stepLabel(s)}: ${why}`)
    }
  }
  return { bytes, notes }
}
