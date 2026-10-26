import Tesseract from 'tesseract.js'
import { wordsFromBlocks, type OcrWord } from '@shared/ocr'

/**
 * Tesseract in the renderer (M11): a pool of Web Workers, each with the
 * chosen languages, loaded from Folio's own files (out/renderer/tesseract,
 * never a CDN; rule 7). Workers are separate threads, so recognition never
 * blocks the UI; terminate() stops them at once (Cancel).
 */

const base = (): string => new URL('tesseract/', document.baseURI).href

export interface Recognized {
  readonly words: OcrWord[]
  readonly confidence: number
  readonly text: string
  /** Tesseract's text-only PDF of the page (Folio takes its glyphless font from it). */
  readonly pdf: Uint8Array
  /** The small turn Tesseract straightened the image by (deskew), radians. */
  readonly skew: number
}

export interface OcrPool {
  readonly size: number
  recognize(png: Uint8Array, opts?: { readonly deskew?: boolean }): Promise<Recognized>
  terminate(): Promise<void>
}

/** How many workers: one per core but one, at most 6 (each holds a model and a 300 dpi page). */
export function poolSize(cores = navigator.hardwareConcurrency || 2): number {
  return Math.max(1, Math.min(6, cores - 1))
}

/**
 * A pool for `langs` (Tesseract codes, joined with "+" by Tesseract).
 * `extra` are models not bundled (imported files): code and gzip-free bytes.
 */
export async function createOcrPool(
  langs: readonly string[],
  size = poolSize(),
  extra: readonly { readonly code: string; readonly data: Uint8Array }[] = []
): Promise<OcrPool> {
  const root = base()
  const scheduler = Tesseract.createScheduler()
  const languages: (string | Tesseract.Lang)[] = langs.map((code) => {
    const own = extra.find((e) => e.code === code)
    return own ? { code: own.code, data: own.data } : code
  })
  const make = (): Promise<Tesseract.Worker> =>
    Tesseract.createWorker(languages as Tesseract.Lang[], Tesseract.OEM.LSTM_ONLY, {
      workerPath: `${root}worker.min.js`,
      corePath: `${root}core`,
      langPath: `${root}lang`,
      workerBlobURL: false,
      cacheMethod: 'none',
      gzip: true
    })
  const workers = await Promise.all(Array.from({ length: size }, make))
  for (const w of workers) {
    await w.setParameters({ user_defined_dpi: '300' })
    scheduler.addWorker(w)
  }
  return {
    size,
    async recognize(png, opts = {}) {
      const r = await scheduler.addJob(
        'recognize',
        png,
        { pdfTextOnly: true, ...(opts.deskew ? { rotateAuto: true } : {}) },
        { blocks: true, text: true, pdf: true }
      )
      return {
        words: wordsFromBlocks(r.data.blocks),
        confidence: r.data.confidence,
        text: r.data.text,
        pdf: new Uint8Array(r.data.pdf ?? []),
        skew: r.data.rotateRadians ?? 0
      }
    },
    terminate: () => scheduler.terminate()
  }
}
