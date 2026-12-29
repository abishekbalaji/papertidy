import { create } from 'zustand'
import { LOW_CONFIDENCE, TRY_ROTATIONS_BELOW, type OcrPage } from '@shared/text/ocr'
import type { EngineResult } from '@shared/engine-types'
import type { EngineHost } from '../engine-host/engine-host'
import type { CommandBus } from '../state/commands'
import type { DocumentController } from '../state/documents'
import { createOcrPool, poolSize, type OcrPool, type Recognized } from './ocr-pool'

export const OCR_LABEL = 'Recognize Text'

/** What Recognize Text (OCR)… does. */
export interface OcrOptions {
  /** Pages without text, every page, or the given 0-based pages. */
  readonly pages: 'withoutText' | 'all' | readonly number[]
  /** Replace invisible text layers already there (PaperTidy's or another program's); visible text stays. */
  readonly force: boolean
  /** Tesseract codes, e.g. ["eng", "deu"]. */
  readonly languages: readonly string[]
  readonly deskew: boolean
  /** Try the other three quarter turns on pages recognized poorly. */
  readonly autoRotate: boolean
  readonly contrast: boolean
}

export const DEFAULT_OCR_OPTIONS: OcrOptions = {
  pages: 'withoutText',
  force: false,
  languages: ['eng'],
  deskew: true,
  autoRotate: true,
  contrast: false
}

/** What a finished run found, per page recognized (the confidence report, slice 4). */
export interface OcrSummary {
  readonly docId: string
  readonly pages: readonly {
    readonly page: number
    readonly confidence: number
    readonly words: number
    readonly quarter: 0 | 90 | 180 | 270
  }[]
  /** Pages asked for that were skipped because they already have text. */
  readonly skipped: number
}

interface OcrDialogs {
  readonly dialog: { readonly docId: string; readonly pages?: OcrOptions['pages'] } | null
  /** The latest run's report, and whether it is showing. */
  readonly summary: OcrSummary | null
  readonly showSummary: boolean
  /** Counts openings (the dialog reloads its languages each time). */
  readonly opened: number
}

export const useOcrDialogs = create<OcrDialogs>(() => ({
  dialog: null,
  summary: null,
  showSummary: false,
  opened: 0
}))

export const ocrDialogs = {
  open(docId: string, pages?: OcrOptions['pages']): void {
    useOcrDialogs.setState((s) => ({ dialog: pages ? { docId, pages } : { docId }, opened: s.opened + 1 }))
  },
  close(): void {
    useOcrDialogs.setState({ dialog: null })
  },
  showSummary(): void {
    useOcrDialogs.setState({ showSummary: true })
  },
  closeSummary(): void {
    useOcrDialogs.setState({ showSummary: false })
  }
}

/** Test hook only: a pause before each page, so E2E tests can press Cancel mid-run. */
let pageDelayMs = 0
export function setOcrPageDelay(ms: number): void {
  pageDelayMs = ms
}

const QUARTERS = [90, 180, 270] as const

/**
 * Recognizes the chosen pages and adds a text layer to each, as a
 * destructive step (D-023: undo restores the document as it was). The job
 * worker renders the pages; the Tesseract pool (Web Workers) reads them.
 * Cancel stops both and changes nothing.
 */
export async function runOcr(
  host: EngineHost,
  docs: DocumentController,
  commands: CommandBus,
  docId: string,
  opts: OcrOptions
): Promise<boolean> {
  const got: { summary: OcrSummary | null } = { summary: null }
  const r = await commands.runDestructive(docId, OCR_LABEL, async (bytes, signal, report) => {
    let pool: OcrPool | null = null
    const stop = (): void => {
      void pool?.terminate()
      pool = null
    }
    signal.addEventListener('abort', stop)
    try {
      return await host.runJob(async (api): Promise<EngineResult<ArrayBuffer>> => {
        const opened = await api.ocrOpen(bytes, docs.passwordOf(docId))
        if (!opened.ok) return opened
        const { pageCount, withoutText } = opened.value
        const asked =
          opts.pages === 'withoutText'
            ? withoutText
            : opts.pages === 'all'
              ? Array.from({ length: pageCount }, (_, i) => i)
              : [...new Set(opts.pages)].filter((p) => p >= 0 && p < pageCount)
        // Without Force, pages that already have text are left alone.
        const pages = opts.force ? asked : asked.filter((p) => withoutText.includes(p))
        const skipped = asked.length - pages.length
        if (pages.length === 0)
          return { ok: false, error: { code: 'NOT_FOUND', message: nothingMessage(opts, skipped) } }
        report(`${OCR_LABEL}: loading languages…`)
        let created: OcrPool
        try {
          created = await createOcrPool(opts.languages, Math.min(poolSize(), pages.length))
        } catch (err) {
          return {
            ok: false,
            error: {
              code: 'UNKNOWN',
              message: 'PaperTidy couldn’t load the text recognition languages.',
              detail: err instanceof Error ? err.message : String(err)
            }
          }
        }
        if (signal.aborted) {
          void created.terminate()
          return { ok: false, error: { code: 'CANCELLED', message: 'Cancelled.' } }
        }
        pool = created
        const results: OcrPage[] = []
        let fontPdf: Uint8Array | null = null
        let done = 0
        report(`${OCR_LABEL}: page 1 of ${pages.length}…`)
        const recognizeAt = async (
          page: number,
          quarter: 0 | 90 | 180 | 270
        ): Promise<
          EngineResult<{ img: { width: number; height: number; dpi: number }; rec: Recognized }>
        > => {
          const img = await api.ocrRender(page, { contrast: opts.contrast, quarter })
          if (!img.ok) return img
          const rec = await created.recognize(new Uint8Array(img.value.png), { deskew: opts.deskew })
          return { ok: true, value: { img: img.value, rec } }
        }
        const one = async (page: number): Promise<EngineResult<null>> => {
          if (pageDelayMs > 0) await new Promise((r) => setTimeout(r, pageDelayMs))
          let best = await recognizeAt(page, 0)
          if (!best.ok) return best
          let quarter: 0 | 90 | 180 | 270 = 0
          if (opts.autoRotate && poor(best.value.rec)) {
            for (const q of QUARTERS) {
              if (signal.aborted) break
              const tried = await recognizeAt(page, q)
              if (!tried.ok) return tried
              if (tried.value.rec.confidence > best.value.rec.confidence) {
                best = tried
                quarter = q
              }
              if (!poor(best.value.rec)) break
            }
          }
          const { img, rec } = best.value
          if (rec.words.length > 0) fontPdf ??= rec.pdf
          results.push({
            page,
            width: img.width,
            height: img.height,
            dpi: img.dpi,
            quarter,
            skew: rec.skew,
            words: rec.words,
            confidence: rec.words.length > 0 ? rec.confidence : 0
          })
          done++
          if (done < pages.length) report(`${OCR_LABEL}: page ${done + 1} of ${pages.length}…`)
          return { ok: true, value: null }
        }
        // As many pages in flight as there are Tesseract workers.
        const queue = [...pages]
        const lanes = Array.from({ length: created.size }, async (): Promise<EngineResult<null>> => {
          for (let p = queue.shift(); p !== undefined; p = queue.shift()) {
            if (signal.aborted) return { ok: false, error: { code: 'CANCELLED', message: 'Cancelled.' } }
            const r = await one(p)
            if (!r.ok) return r
          }
          return { ok: true, value: null }
        })
        for (const lane of await Promise.all(lanes)) if (!lane.ok) return lane
        stop()
        report(`${OCR_LABEL}: writing the text layer…`)
        results.sort((a, b) => a.page - b.page)
        got.summary = {
          docId,
          pages: results.map((p) => ({
            page: p.page,
            confidence: Math.round(p.confidence),
            words: p.words.length,
            quarter: p.quarter
          })),
          skipped
        }
        const font = fontPdf as Uint8Array | null
        if (!font) return { ok: false, error: { code: 'NOT_FOUND', message: noWordsMessage(pages.length) } }
        const written = await api.ocrWrite(results, font.slice().buffer, opts.force)
        return written.ok ? { ok: true, value: written.value.bytes } : written
      }, signal)
    } finally {
      signal.removeEventListener('abort', stop)
      stop()
    }
  })
  const summary = got.summary
  if (r.ok && summary) useOcrDialogs.setState({ summary, showSummary: false })
  return r.ok
}

/** A page worth trying at other quarter turns: few words or a low mean confidence. */
function poor(r: Recognized): boolean {
  return r.words.length === 0 || r.confidence < TRY_ROTATIONS_BELOW
}

function nothingMessage(opts: OcrOptions, skipped: number): string {
  if (skipped > 0)
    return `${skipped === 1 ? 'The page already has' : `All ${skipped} pages already have`} text. Choose Force redo to replace invisible text layers.`
  return opts.pages === 'withoutText' ? 'Every page already has text.' : 'There are no pages to recognize.'
}

function noWordsMessage(n: number): string {
  return `No text was recognized on ${n === 1 ? 'the page' : `the ${n} pages`}. Nothing was changed.`
}

/** Whether a recognized page needs a second look (shown in the report). */
export function isLowConfidence(p: { readonly confidence: number; readonly words: number }): boolean {
  return p.words === 0 || p.confidence < LOW_CONFIDENCE
}
