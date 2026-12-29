import * as Comlink from 'comlink'
import type * as Mupdf from 'mupdf'
import { Engine } from '@engine/engine'
import { classifyError } from '@engine/core/errors'
import { loadMupdf } from '@engine/core/load-mupdf'
import { flattenAnnotations } from '@engine/annotations/flatten'
import {
  extractDocument,
  interleaveDocuments,
  mergeDocuments,
  nUpDocument,
  planBySize,
  planParts,
  type Assembled
} from '@engine/pages/assemble'
import { saveOutput } from '@engine/core/output'
import { addImagePage, blankPdf } from '@engine/pages/create'
import { extractImages, pageImage, pagePixels } from '@engine/export/images'
import { buildModel } from '@engine/export/model'
import { modelToMarkdown } from '@engine/export/markdown'
import { modelToHtml } from '@engine/export/html'
import { modelToDocx } from '@engine/export/docx'
import { compareDocuments } from '@engine/compare/compare'
import { exportComparison } from '@engine/compare/export'
import { headingBookmarks } from '@engine/structure/headings'
import { printPage } from '@engine/pages/print'
import { runSteps, StepError } from '@engine/batch/pipeline'
import { sanitizeStep, type ActionStep } from '@shared/automation/actions'
import { writePrintLayerConfig } from '@engine/structure/layers'
import { loadFont } from '@engine/content/fonts'
import { MAX_BLANK_PAGES, PAPER } from '@shared/convert/convert'
import { applySecurity, SecurityError } from '@engine/document/security'
import { analyzeSize } from '@engine/optimize/analyze'
import { LOSSLESS_WRITE } from '@engine/optimize/lossless'
import { optimizeDocument } from '@engine/optimize/optimize'
import { engineError } from '@engine/core/errors'
import { openSource } from '@engine/core/source'
import { contentBounds } from '@engine/pages/crop'
import { compilePatterns, dedupeHits, findInLines } from '@engine/redaction/patterns'
import { redactDocument } from '@engine/redaction/verify-redaction'
import { pagesWithoutText, renderForOcr, writeOcrResults } from '@engine/text/ocr'
import { extractLines } from '@engine/text/text'
import { MAX_HITS, type PatternHit } from '@shared/redaction/redact-patterns'
import { mupdfModule, provideMupdf } from '@engine/annotations/annotations'
import { addBackground, addPageText, addWatermark, removeDecorations } from '@engine/content/decorations'
import type { MupdfModule } from '@engine/engine'
import type { JobWorkerApi } from './api'
import type { EngineResult } from '@shared/engine-types'

// Long-running jobs (OCR, compression, redaction apply, batch) land here in
// later modules. Jobs receive document bytes and return new bytes.

let mupdf: MupdfModule | undefined
/** The document an OCR job works on (one job per worker). */
let ocrDoc: Mupdf.PDFDocument | null = null
let ocrPassword: string | undefined
/** The document a Pages as Images job renders (one job per worker). */
let rasterDoc: Mupdf.PDFDocument | null = null
/** M17: the copy being printed (its layer config rewritten to the print states). */
let printDoc: Mupdf.PDFDocument | null = null

/** Which image (0-based) couldn't be read. */
class ImageError extends Error {
  constructor(readonly index: number) {
    super('image')
  }
}

const api: JobWorkerApi = {
  async init(wasmModule) {
    mupdf = await loadMupdf({ wasmModule })
    mupdf.setLog(null)
    provideMupdf(mupdf)
  },

  roundTrip(bytes) {
    if (!mupdf) throw new Error('job worker not initialised')
    const check = new Engine(mupdf).open('job', bytes)
    if (!check.ok) return check
    try {
      const doc = mupdf.Document.openDocument(new Uint8Array(bytes), 'application/pdf').asPDF()
      if (!doc) return { ok: false, error: { code: 'NOT_A_PDF', message: "This file isn't a PDF document." } }
      try {
        const out = doc.saveToBuffer('garbage,compress').asUint8Array().slice()
        return Comlink.transfer({ ok: true, value: out.buffer }, [out.buffer])
      } finally {
        doc.destroy()
      }
    } catch (err) {
      return { ok: false, error: classifyError(err, 'other') }
    }
  },

  flattenAnnotations(bytes, password, selection) {
    if (!mupdf) throw new Error('job worker not initialised')
    try {
      const doc = mupdf.Document.openDocument(new Uint8Array(bytes), 'application/pdf').asPDF()
      if (!doc) return { ok: false, error: { code: 'NOT_A_PDF', message: "This file isn't a PDF document." } }
      try {
        if (password !== undefined) doc.authenticatePassword(password)
        const count = flattenAnnotations(doc, selection)
        const out = doc.saveToBuffer('garbage=1,compress').asUint8Array().slice()
        return Comlink.transfer({ ok: true, value: { bytes: out.buffer, count } }, [out.buffer])
      } finally {
        doc.destroy()
      }
    } catch (err) {
      return { ok: false, error: classifyError(err, 'other') }
    }
  },

  addWatermark(bytes, password, spec, fontBytes, image) {
    const src = openJobDoc(bytes, password)
    if (!src.ok) return src
    try {
      const pages = addWatermark(src.value, spec, fontBytes, image)
      const out = saveOutput(src.value, password)
      return Comlink.transfer({ ok: true, value: { bytes: out.buffer, pages } }, [out.buffer])
    } catch (err) {
      return { ok: false, error: classifyError(err, 'other') }
    } finally {
      src.value.destroy()
    }
  },

  addPageText(bytes, password, kind, spec, fontBytes) {
    const src = openJobDoc(bytes, password)
    if (!src.ok) return src
    try {
      const pages = addPageText(src.value, kind, spec, fontBytes)
      const out = saveOutput(src.value, password)
      return Comlink.transfer({ ok: true, value: { bytes: out.buffer, pages } }, [out.buffer])
    } catch (err) {
      return { ok: false, error: classifyError(err, 'other') }
    } finally {
      src.value.destroy()
    }
  },

  addBackground(bytes, password, spec, image) {
    const src = openJobDoc(bytes, password)
    if (!src.ok) return src
    try {
      const pages = addBackground(src.value, spec, image)
      const out = saveOutput(src.value, password)
      return Comlink.transfer({ ok: true, value: { bytes: out.buffer, pages } }, [out.buffer])
    } catch (err) {
      return { ok: false, error: classifyError(err, 'other') }
    } finally {
      src.value.destroy()
    }
  },

  removeDecorations(bytes, password, kind) {
    const src = openJobDoc(bytes, password)
    if (!src.ok) return src
    try {
      const pages = removeDecorations(src.value, kind)
      const out = saveOutput(src.value, password)
      return Comlink.transfer({ ok: true, value: { bytes: out.buffer, pages } }, [out.buffer])
    } catch (err) {
      return { ok: false, error: classifyError(err, 'other') }
    } finally {
      src.value.destroy()
    }
  },

  extractPages(bytes, password, pages) {
    const src = openJobDoc(bytes, password)
    if (!src.ok) return src
    try {
      const out = extractDocument(src.value, pages)
      try {
        const buf = saveOutput(out)
        return Comlink.transfer({ ok: true, value: buf.buffer }, [buf.buffer])
      } finally {
        out.destroy()
      }
    } catch (err) {
      return { ok: false, error: classifyError(err, 'other') }
    } finally {
      src.value.destroy()
    }
  },

  async splitDocument(bytes, password, plan, progress) {
    const src = openJobDoc(bytes, password)
    if (!src.ok) return src
    try {
      const total = src.value.countPages()
      let oversized: number[] = []
      let parts = planParts(src.value, plan)
      if (plan.mode === 'size') {
        const r = planBySize(src.value, plan.maxBytes, (done) => {
          void progress(done, total)
        })
        parts = r.parts
        oversized = r.oversized
      }
      const outputs = []
      let done = 0
      for (const part of parts) {
        const doc = extractDocument(src.value, part.pages)
        try {
          const buf = saveOutput(doc)
          outputs.push({ label: part.label, pages: part.pages.length, bytes: buf.buffer })
        } finally {
          doc.destroy()
        }
        done += part.pages.length
        if (plan.mode !== 'size') await progress(Math.min(done, total), total)
      }
      return Comlink.transfer(
        { ok: true as const, value: { parts: outputs, oversized } },
        outputs.map((o) => o.bytes)
      )
    } catch (err) {
      return { ok: false, error: classifyError(err, 'other') }
    } finally {
      src.value.destroy()
    }
  },

  probeFiles(files) {
    if (!mupdf) throw new Error('job worker not initialised')
    return files.map((f) => {
      const src = openSource(f.bytes, f.password)
      if (!src.ok) return { ok: false as const, error: engineError(src.code) }
      const pageCount = src.doc.countPages()
      src.doc.destroy()
      return { ok: true as const, value: { pageCount } }
    })
  },

  mergeDocuments(sources, progress) {
    if (!mupdf) throw new Error('job worker not initialised')
    try {
      return finish(
        mergeDocuments(sources, (n) => {
          void progress(n)
        })
      )
    } catch (err) {
      return { ok: false, error: classifyError(err, 'other') }
    }
  },

  interleaveDocuments(fronts, backs, reverseBacks) {
    if (!mupdf) throw new Error('job worker not initialised')
    try {
      return finish(interleaveDocuments(fronts, backs, reverseBacks))
    } catch (err) {
      return { ok: false, error: classifyError(err, 'other') }
    }
  },

  ocrOpen(bytes, password) {
    const src = openJobDoc(bytes, password)
    if (!src.ok) return src
    ocrDoc?.destroy()
    ocrDoc = src.value
    ocrPassword = password
    try {
      return { ok: true, value: { pageCount: ocrDoc.countPages(), withoutText: pagesWithoutText(ocrDoc) } }
    } catch (err) {
      return { ok: false, error: classifyError(err, 'other') }
    }
  },

  ocrRender(page, opts) {
    if (!ocrDoc) return { ok: false, error: engineError('NO_SUCH_DOCUMENT') }
    if (!Number.isInteger(page) || page < 0 || page >= ocrDoc.countPages())
      return { ok: false, error: engineError('NO_SUCH_PAGE') }
    try {
      const p = ocrDoc.loadPage(page)
      try {
        const r = renderForOcr(p, opts)
        const png = r.png.buffer as ArrayBuffer
        return Comlink.transfer(
          { ok: true as const, value: { png, width: r.width, height: r.height, dpi: r.dpi } },
          [png]
        )
      } finally {
        p.destroy()
      }
    } catch (err) {
      return { ok: false, error: classifyError(err, 'other') }
    }
  },

  ocrWrite(results, fontPdf, force) {
    if (!ocrDoc) return { ok: false, error: engineError('NO_SUCH_DOCUMENT') }
    try {
      const layers = writeOcrResults(ocrDoc, results, new Uint8Array(fontPdf), force)
      const out = saveOutput(ocrDoc, ocrPassword)
      return Comlink.transfer({ ok: true as const, value: { bytes: out.buffer, layers } }, [out.buffer])
    } catch (err) {
      return { ok: false, error: classifyError(err, 'other') }
    }
  },

  redactDocument(bytes, password, request, progress) {
    try {
      const r = redactDocument(new Uint8Array(bytes), password, request, (done, total) => {
        void progress(done, total)
      })
      const out = r.bytes.buffer as ArrayBuffer
      return Comlink.transfer({ ok: true, value: { bytes: out, report: r.report } }, [out])
    } catch (err) {
      if (err instanceof Error && err.message === 'MARKS_PRESENT')
        return {
          ok: false,
          error: {
            code: 'UNSUPPORTED',
            message: 'Apply or remove the redaction marks first: removing hidden text would apply them too.'
          }
        }
      return { ok: false, error: classifyError(err, 'other') }
    }
  },

  async exportDocument(bytes, password, format, fallbackTitle, progress) {
    const src = openJobDoc(bytes, password)
    if (!src.ok) return src
    try {
      const model = buildModel(src.value, { images: format !== 'md' }, (done, total) => {
        void progress(done, total)
      })
      const enc = new TextEncoder()
      const out =
        format === 'md'
          ? enc.encode(modelToMarkdown(model, fallbackTitle))
          : format === 'html'
            ? enc.encode(modelToHtml(model, fallbackTitle))
            : await modelToDocx(model, fallbackTitle)
      const buf = out.buffer as ArrayBuffer
      return Comlink.transfer({ ok: true as const, value: buf }, [buf])
    } catch (err) {
      return { ok: false, error: classifyError(err, 'other') }
    } finally {
      src.value.destroy()
    }
  },

  rasterOpen(bytes, password) {
    const src = openJobDoc(bytes, password)
    if (!src.ok) return src
    rasterDoc?.destroy()
    rasterDoc = src.value
    return { ok: true, value: rasterDoc.countPages() }
  },

  async rasterPage(page, format, options) {
    if (!rasterDoc) return { ok: false, error: engineError('NO_SUCH_DOCUMENT') }
    if (!Number.isInteger(page) || page < 0 || page >= rasterDoc.countPages())
      return { ok: false, error: engineError('NO_SUCH_PAGE') }
    const dpi = Math.min(1200, Math.max(36, Math.round(options.dpi)))
    const quality = Math.min(100, Math.max(10, Math.round(options.quality)))
    const p = rasterDoc.loadPage(page)
    try {
      let out: Uint8Array
      if (format === 'webp') {
        const { width, height, rgba } = pagePixels(p, dpi)
        const canvas = new OffscreenCanvas(width, height)
        const ctx = canvas.getContext('2d')
        if (!ctx) return { ok: false, error: engineError('UNSUPPORTED') }
        ctx.putImageData(new ImageData(new Uint8ClampedArray(rgba), width, height), 0, 0)
        const blob = await canvas.convertToBlob({ type: 'image/webp', quality: quality / 100 })
        out = new Uint8Array(await blob.arrayBuffer())
      } else out = pageImage(p, format, { dpi, quality })
      const buf = out.buffer as ArrayBuffer
      return Comlink.transfer({ ok: true as const, value: buf }, [buf])
    } catch (err) {
      return { ok: false, error: classifyError(err, 'other') }
    } finally {
      p.destroy()
    }
  },

  extractImages(bytes, password, progress) {
    const src = openJobDoc(bytes, password)
    if (!src.ok) return src
    try {
      const r = extractImages(src.value, (done, total) => {
        void progress(done, total)
      })
      const images = r.images.map((im) => ({
        page: im.page,
        ext: im.ext,
        bytes: im.bytes.buffer as ArrayBuffer
      }))
      return Comlink.transfer(
        { ok: true as const, value: { images, inline: r.inline, failed: r.failed } },
        images.map((im) => im.bytes)
      )
    } catch (err) {
      return { ok: false, error: classifyError(err, 'other') }
    } finally {
      src.value.destroy()
    }
  },

  compareDocuments(old, oldPassword, neu, newPassword, progress) {
    const a = openJobDoc(old, oldPassword)
    if (!a.ok) return a
    const b = openJobDoc(neu, newPassword)
    if (!b.ok) {
      a.value.destroy()
      return b
    }
    try {
      const result = compareDocuments(a.value, b.value, (stage, done, total) => {
        void progress(stage, done, total)
      })
      return Comlink.transfer(
        { ok: true as const, value: result },
        result.visual.map((v) => v.cells.buffer as ArrayBuffer)
      )
    } catch (err) {
      return { ok: false, error: classifyError(err, 'other') }
    } finally {
      a.value.destroy()
      b.value.destroy()
    }
  },

  exportComparison(neu, newPassword, result, options, fonts) {
    const src = openJobDoc(neu, newPassword)
    if (!src.ok) return src
    try {
      if (!src.value.hasPermission('annotate'))
        return {
          ok: false,
          error: {
            code: 'PERMISSION_DENIED',
            message:
              'The new version’s security settings don’t allow annotations, so the changes can’t be marked on it.'
          }
        }
      const out = exportComparison(
        src.value,
        result,
        options,
        loadFont({ kind: 'bundled', id: 'noto-sans' }, fonts.regular),
        loadFont({ kind: 'bundled', id: 'noto-sans-bold' }, fonts.bold),
        newPassword
      )
      return Comlink.transfer(
        { ok: true as const, value: { bytes: out.bytes.buffer, summaryPages: out.summaryPages } },
        [out.bytes.buffer]
      )
    } catch (err) {
      return { ok: false, error: classifyError(err, 'other') }
    } finally {
      src.value.destroy()
    }
  },

  headingBookmarks(bytes, password, options, progress) {
    const src = openJobDoc(bytes, password)
    if (!src.ok) return src
    try {
      const n = src.value.countPages()
      const from = Math.min(Math.max(0, Math.floor(options.from)), n)
      const to = Math.min(Math.max(from, Math.floor(options.to)), n)
      const depth = options.depth === 1 || options.depth === 2 ? options.depth : 3
      return {
        ok: true,
        value: headingBookmarks(src.value, { from, to, depth }, (done, total) => {
          void progress(done, total)
        })
      }
    } catch (err) {
      return { ok: false, error: classifyError(err, 'other') }
    } finally {
      src.value.destroy()
    }
  },

  async runSteps(bytes, password, steps, info, hooks) {
    // Steps come over Comlink: checked again here.
    const checked = steps.map(sanitizeStep)
    if (checked.some((s) => s === null)) return { ok: false, error: engineError('BAD_VALUE') }
    const ctx = {
      fileName: info.fileName,
      date: info.date,
      passwords: info.passwords,
      bates: info.bates,
      fontBytes: async (ref: Parameters<typeof hooks.fontBytes>[0]) => {
        const b = await hooks.fontBytes(ref)
        return b ? new Uint8Array(b) : undefined
      },
      recognizer: async (languages: readonly string[], pages: number) => {
        const size = await hooks.ocrStart(languages, pages)
        return {
          size,
          recognize: async (png: Uint8Array, opts: { readonly deskew: boolean }) => {
            const r = await hooks.recognize(png.slice().buffer, opts.deskew)
            return { ...r, pdf: new Uint8Array(r.pdf) }
          },
          terminate: () => hooks.ocrEnd()
        }
      },
      progress: (text: string) => {
        void hooks.progress(text)
      },
      cancelled: () => false
    }
    try {
      const out = await runSteps(new Uint8Array(bytes), password, checked as ActionStep[], ctx)
      const buf = out.bytes.slice().buffer
      return Comlink.transfer(
        { ok: true as const, value: { bytes: buf, notes: out.notes, bates: ctx.bates } },
        [buf]
      )
    } catch (err) {
      if (err instanceof StepError) return { ok: false, error: { code: 'UNKNOWN', message: err.message } }
      return { ok: false, error: classifyError(err, 'other') }
    }
  },

  printOpen(bytes, password, layers) {
    const src = openJobDoc(bytes, password)
    if (!src.ok) return src
    let doc = src.value
    try {
      if (!doc.hasPermission('print'))
        return {
          ok: false,
          error: {
            code: 'PERMISSION_DENIED',
            message:
              'This document’s security settings don’t allow printing. Unlock it with its permissions password first.'
          }
        }
      const lowRes = !doc.hasPermission('print-hq')
      // MuPDF reads the layer configuration when a document opens: rewrite it, then reopen.
      if (writePrintLayerConfig(doc, new Map(layers))) {
        const again = openJobDoc(doc.saveToBuffer('').asUint8Array().slice().buffer, password)
        if (!again.ok) return again
        doc.destroy()
        doc = again.value
      }
      printDoc?.destroy()
      printDoc = doc
      return { ok: true, value: { pages: doc.countPages(), lowRes } }
    } catch (err) {
      doc.destroy()
      return { ok: false, error: classifyError(err, 'other') }
    }
  },

  printPage(page, options) {
    if (!printDoc) return { ok: false, error: engineError('NO_SUCH_DOCUMENT') }
    if (!Number.isInteger(page) || page < 0 || page >= printDoc.countPages())
      return { ok: false, error: engineError('NO_SUCH_PAGE') }
    const p = printDoc.loadPage(page)
    try {
      const out = printPage(p, {
        annotations: options.annotations,
        forms: options.forms,
        grayscale: options.grayscale,
        dpi: options.dpi === null ? null : Math.min(600, Math.max(72, Math.round(options.dpi)))
      })
      if (out.kind === 'png') {
        const buf = out.png.buffer as ArrayBuffer
        return Comlink.transfer({ ok: true as const, value: out }, [buf])
      }
      return { ok: true, value: out }
    } catch (err) {
      return { ok: false, error: classifyError(err, 'other') }
    } finally {
      p.destroy()
    }
  },

  blankPdf(size, landscape, count) {
    if (!(size in PAPER) || !Number.isInteger(count) || count < 1 || count > MAX_BLANK_PAGES)
      return { ok: false, error: engineError('BAD_VALUE') }
    try {
      const out = blankPdf(size, landscape, count)
      return Comlink.transfer({ ok: true as const, value: out.buffer as ArrayBuffer }, [
        out.buffer as ArrayBuffer
      ])
    } catch (err) {
      return { ok: false, error: classifyError(err, 'other') }
    }
  },

  imagesToPdf(inputs, options, progress) {
    const M = mupdfModule()
    const doc = new M.PDFDocument()
    try {
      inputs.forEach((input, i) => {
        try {
          addImagePage(doc, input, options)
        } catch {
          throw new ImageError(i)
        }
        void progress(i + 1, inputs.length)
      })
      const out = doc.saveToBuffer('compress').asUint8Array().slice()
      return Comlink.transfer({ ok: true as const, value: out.buffer }, [out.buffer])
    } catch (err) {
      if (err instanceof ImageError)
        return { ok: false, error: { code: 'BAD_IMAGE', message: `Image ${err.index + 1} can’t be read.` } }
      return { ok: false, error: classifyError(err, 'other') }
    } finally {
      doc.destroy()
    }
  },

  analyzeSize(bytes, password) {
    const src = openJobDoc(bytes, password)
    if (!src.ok) return src
    try {
      return { ok: true, value: analyzeSize(src.value, bytes.byteLength) }
    } catch (err) {
      return { ok: false, error: classifyError(err, 'other') }
    } finally {
      src.value.destroy()
    }
  },

  optimizeDocument(bytes, password, options, progress) {
    try {
      const r = optimizeDocument(new Uint8Array(bytes), password, options, (stage, done, total) => {
        void progress(stage, done, total)
      })
      const out = r.bytes.buffer as ArrayBuffer
      return Comlink.transfer({ ok: true, value: { bytes: out, report: r.report } }, [out])
    } catch (err) {
      return { ok: false, error: classifyError(err, 'other') }
    }
  },

  setSecurity(bytes, password, spec) {
    try {
      const out = applySecurity(new Uint8Array(bytes), password, spec)
      return Comlink.transfer({ ok: true as const, value: out.buffer as ArrayBuffer }, [
        out.buffer as ArrayBuffer
      ])
    } catch (err) {
      if (err instanceof SecurityError) return { ok: false, error: engineError(err.code) }
      return { ok: false, error: classifyError(err, 'other') }
    }
  },

  rewriteLossless(bytes, password) {
    const src = openJobDoc(bytes, password)
    if (!src.ok) return src
    try {
      // A fresh document nothing has touched: safe to garbage-collect directly (D-003).
      const out = src.value.saveToBuffer(LOSSLESS_WRITE).asUint8Array().slice()
      return Comlink.transfer({ ok: true as const, value: out.buffer }, [out.buffer])
    } catch (err) {
      return { ok: false, error: classifyError(err, 'other') }
    } finally {
      src.value.destroy()
    }
  },

  async findPatterns(bytes, password, patterns, progress) {
    let compiled
    try {
      compiled = compilePatterns(patterns)
    } catch (err) {
      const i = Number(String(err instanceof Error ? err.message : err).split(':')[1] ?? 0)
      return { ok: false, error: { code: 'BAD_VALUE', message: `Search pattern ${i + 1} isn’t valid.` } }
    }
    const src = openJobDoc(bytes, password)
    if (!src.ok) return src
    try {
      const hits: PatternHit[] = []
      const total = src.value.countPages()
      for (let i = 0; i < total && hits.length < MAX_HITS; i++) {
        const page = src.value.loadPage(i)
        try {
          findInLines(extractLines(page), i, compiled, hits)
        } finally {
          page.destroy()
        }
        if (i % 10 === 9 || i === total - 1) await progress(i + 1, total)
      }
      return { ok: true, value: { hits: dedupeHits(hits), truncated: hits.length >= MAX_HITS } }
    } catch (err) {
      return { ok: false, error: classifyError(err, 'other') }
    } finally {
      src.value.destroy()
    }
  },

  async contentBounds(bytes, password, pages, progress) {
    const src = openJobDoc(bytes, password)
    if (!src.ok) return src
    try {
      const out: (readonly [number, number, number, number] | null)[] = []
      for (const [i, p] of pages.entries()) {
        out.push(p >= 0 && p < src.value.countPages() ? contentBounds(src.value.loadPage(p)) : null)
        if (i % 10 === 9) await progress(i + 1)
      }
      return { ok: true, value: out }
    } catch (err) {
      return { ok: false, error: classifyError(err, 'other') }
    } finally {
      src.value.destroy()
    }
  },

  nUpDocument(bytes, password, options) {
    const src = openJobDoc(bytes, password)
    if (!src.ok) return src
    try {
      const out = nUpDocument(src.value, options)
      try {
        const buf = saveOutput(out)
        return Comlink.transfer({ ok: true as const, value: buf.buffer }, [buf.buffer])
      } finally {
        out.destroy()
      }
    } catch (err) {
      return { ok: false, error: classifyError(err, 'other') }
    } finally {
      src.value.destroy()
    }
  },

  flattenForm(bytes, password) {
    const src = openJobDoc(bytes, password)
    if (!src.ok) return src
    try {
      let count = 0
      for (let p = 0; p < src.value.countPages(); p++) count += src.value.loadPage(p).getWidgets().length
      // Widgets only: annotations stay annotations (S26).
      src.value.bake(false, true)
      const out = src.value.saveToBuffer('garbage=1,compress').asUint8Array().slice()
      return Comlink.transfer({ ok: true as const, value: { bytes: out.buffer, count } }, [out.buffer])
    } catch (err) {
      return { ok: false, error: classifyError(err, 'other') }
    } finally {
      src.value.destroy()
    }
  },

  async testClearPage(bytes, password, page, delayMs) {
    if (!mupdf) throw new Error('job worker not initialised')
    if (delayMs > 0) await new Promise((r) => setTimeout(r, delayMs))
    try {
      const doc = mupdf.Document.openDocument(new Uint8Array(bytes), 'application/pdf').asPDF()
      if (!doc) return { ok: false, error: { code: 'NOT_A_PDF', message: "This file isn't a PDF document." } }
      try {
        if (password !== undefined) doc.authenticatePassword(password)
        doc.findPage(page).put('Contents', doc.addStream('', doc.newDictionary()))
        // Same options as Engine.save's full rewrite.
        const out = doc.saveToBuffer('garbage=1,compress').asUint8Array().slice()
        return Comlink.transfer({ ok: true, value: out.buffer }, [out.buffer])
      } finally {
        doc.destroy()
      }
    } catch (err) {
      return { ok: false, error: classifyError(err, 'other') }
    }
  }
}

/** Saves an assembled document, or says which source failed and why. */
function finish(r: Assembled): EngineResult<ArrayBuffer> {
  if (!r.ok) {
    const e = engineError(r.code)
    return { ok: false, error: { ...e, message: `“${r.source}”: ${e.message}` } }
  }
  try {
    const out = saveOutput(r.doc)
    return Comlink.transfer({ ok: true as const, value: out.buffer }, [out.buffer])
  } finally {
    r.doc.destroy()
  }
}

/** Opens a job's input (bytes of an open document, so a password is the one it was opened with). */
function openJobDoc(
  bytes: ArrayBuffer,
  password: string | undefined
):
  | { ok: true; value: Mupdf.PDFDocument }
  | { ok: false; error: { code: 'NOT_A_PDF' | 'UNKNOWN'; message: string } } {
  if (!mupdf) throw new Error('job worker not initialised')
  try {
    const doc = mupdf.Document.openDocument(new Uint8Array(bytes), 'application/pdf').asPDF()
    if (!doc) return { ok: false, error: { code: 'NOT_A_PDF', message: "This file isn't a PDF document." } }
    if (password !== undefined && doc.needsPassword()) doc.authenticatePassword(password)
    return { ok: true, value: doc }
  } catch (err) {
    return {
      ok: false,
      error: { code: 'UNKNOWN', message: err instanceof Error ? err.message : String(err) }
    }
  }
}

Comlink.expose(api)
