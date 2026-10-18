import * as Comlink from 'comlink'
import { Engine } from '@engine/engine'
import { classifyError } from '@engine/errors'
import { loadMupdf } from '@engine/load-mupdf'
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
  }
}

Comlink.expose(api)
