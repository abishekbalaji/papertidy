import { copyFileSync, existsSync, mkdtempSync, rmSync } from 'node:fs'
import { cpus, tmpdir } from 'node:os'
import { join } from 'node:path'
import Tesseract from 'tesseract.js'
import type { Recognizer } from '@engine/batch/pipeline'
import { BUNDLED_LANGUAGES, wordsFromBlocks } from '@shared/text/ocr'
import { BUILT, HERE } from './runtime'

/**
 * Text recognition in plain Node (M18, S76): tesseract.js's Node workers
 * (worker_threads), LSTM only, with PaperTidy's bundled models read from local
 * files (rule 7). Built, the worker script and models sit beside the CLI;
 * from source, the models are gathered into a temporary folder (tesseract.js
 * takes one folder for every language).
 */

export const CLI_LANGUAGES = BUNDLED_LANGUAGES.map((l) => l.code)

function modelFolder(langs: readonly string[]): { dir: string; clean: () => void } {
  if (BUILT) return { dir: join(HERE, 'lang'), clean: () => undefined }
  const dir = mkdtempSync(join(tmpdir(), 'papertidy-tessdata-'))
  for (const lang of langs) {
    const from = join(
      HERE,
      '..',
      '..',
      'node_modules',
      '@tesseract.js-data',
      lang,
      '4.0.0_best_int',
      `${lang}.traineddata.gz`
    )
    if (existsSync(from)) copyFileSync(from, join(dir, `${lang}.traineddata.gz`))
  }
  return {
    dir,
    clean: () => {
      rmSync(dir, { recursive: true, force: true })
    }
  }
}

/** A pool of up to `max` workers (never more than the pages, nor than the CPUs less one). */
export async function nodeRecognizer(langs: readonly string[], pages: number, max = 4): Promise<Recognizer> {
  const unknown = langs.filter((l) => !CLI_LANGUAGES.includes(l))
  if (unknown.length > 0)
    throw new Error(`Unknown OCR language: ${unknown.join(', ')} (bundled: ${CLI_LANGUAGES.join(', ')})`)
  const size = Math.max(1, Math.min(max, pages, cpus().length - 1))
  const models = modelFolder(langs)
  const scheduler = Tesseract.createScheduler()
  try {
    const workers = await Promise.all(
      Array.from({ length: size }, () =>
        Tesseract.createWorker([...langs], Tesseract.OEM.LSTM_ONLY, {
          ...(BUILT ? { workerPath: join(HERE, 'tesseract-worker.cjs') } : {}),
          langPath: models.dir,
          cacheMethod: 'none',
          gzip: true
        })
      )
    )
    for (const w of workers) {
      await w.setParameters({ user_defined_dpi: '300' })
      scheduler.addWorker(w)
    }
  } catch (err) {
    models.clean()
    await scheduler.terminate()
    throw err
  }
  return {
    size,
    async recognize(png, opts) {
      const r = await scheduler.addJob(
        'recognize',
        Buffer.from(png),
        { pdfTextOnly: true, ...(opts.deskew ? { rotateAuto: true } : {}) },
        { blocks: true, text: true, pdf: true }
      )
      return {
        words: wordsFromBlocks(r.data.blocks),
        confidence: r.data.confidence,
        pdf: new Uint8Array(r.data.pdf ?? []),
        skew: r.data.rotateRadians ?? 0
      }
    },
    async terminate() {
      await scheduler.terminate()
      models.clean()
    }
  }
}
