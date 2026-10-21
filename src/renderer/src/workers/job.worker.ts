import * as Comlink from 'comlink'
import { Engine } from '@engine/engine'
import { classifyError } from '@engine/errors'
import { loadMupdf } from '@engine/load-mupdf'
import { flattenAnnotations } from '@engine/flatten'
import type { MupdfModule } from '@engine/engine'
import type { JobWorkerApi } from './api'

// Long-running jobs (OCR, compression, redaction apply, batch) land here in
// later modules. Jobs receive document bytes and return new bytes.

let mupdf: MupdfModule | undefined

const api: JobWorkerApi = {
  async init(wasmModule) {
    mupdf = await loadMupdf({ wasmModule })
    mupdf.setLog(null)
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

Comlink.expose(api)
