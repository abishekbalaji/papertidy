import * as Comlink from 'comlink'
import { Engine, type MupdfModule } from '@engine/engine'
import { classifyError } from '@engine/core/errors'
import { loadMupdf } from '@engine/core/load-mupdf'
import type { ViewWorkerApi } from './api'

let engine: Engine | undefined
let mupdfModule: MupdfModule | undefined

function getEngine(): Engine {
  if (!engine) throw new Error('view worker not initialised')
  return engine
}

const api: ViewWorkerApi = {
  async init(wasmModule) {
    const mupdf = await loadMupdf({ wasmModule })
    mupdfModule = mupdf
    mupdf.setLog({
      warning: () => undefined,
      error: (m: string) => {
        console.warn('[mupdf]', m)
      }
    })
    engine = new Engine(mupdf)
  },

  open: (docId, bytes, password, startVersion) => getEngine().open(docId, bytes, password, startVersion),

  pageSize: (docId, pageIndex) => getEngine().pageSize(docId, pageIndex),
  pageSizes: (docId) => getEngine().pageSizes(docId),
  properties: (docId) => getEngine().properties(docId),
  authenticate: (docId, password) => getEngine().authenticate(docId, password),
  fonts: (docId, from, to) => getEngine().fonts(docId, from, to),
  pageLinks: (docId, pageIndex) => getEngine().pageLinks(docId, pageIndex),
  outline: (docId) => getEngine().outline(docId),
  pageText: (docId, pageIndex) => getEngine().pageText(docId, pageIndex),
  plainText: (docId, from, to) => getEngine().plainText(docId, from, to),
  searchText: (docId, query, options, from, to) => getEngine().searchText(docId, query, options, from, to),

  async renderPage(docId, pageIndex, scale, rotation, clip) {
    const t0 = performance.now()
    const r = getEngine().renderPage(docId, pageIndex, scale, rotation, clip)
    if (!r.ok) return r
    const { width, height, pixels } = r.value
    const bitmap = await createImageBitmap(new ImageData(pixels, width, height))
    const renderMs = performance.now() - t0
    return Comlink.transfer({ ok: true, value: { width, height, bitmap, renderMs } }, [bitmap])
  },

  async pagePng(docId, pageIndex, scale) {
    const r = getEngine().renderPage(docId, pageIndex, scale, 0)
    if (!r.ok) return r
    const { width, height, pixels } = r.value
    // Drawn and encoded here, so the window's thread never waits on it (M19 perf pass).
    const canvas = new OffscreenCanvas(width, height)
    const ctx = canvas.getContext('2d')
    if (!ctx) return { ok: false, error: { code: 'UNSUPPORTED', message: 'No 2D canvas in the worker.' } }
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, width, height)
    const page = new OffscreenCanvas(width, height)
    page.getContext('2d')?.putImageData(new ImageData(pixels, width, height), 0, 0)
    ctx.drawImage(page, 0, 0)
    const png = await (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer()
    return Comlink.transfer({ ok: true, value: png }, [png])
  },

  searchPages: (docId, needle, from, to, options) =>
    getEngine().searchPages(docId, needle, from, to, options),

  editState: (docId) => getEngine().editState(docId),
  apply: (docId, cmd) => getEngine().apply(docId, cmd),
  undo: (docId) => getEngine().undo(docId),
  redo: (docId) => getEngine().redo(docId),
  pageAnnotations: (docId, pageIndex) => getEngine().pageAnnotations(docId, pageIndex),
  annotationIndex: (docId, from, to) => getEngine().annotationIndex(docId, from, to),
  exportXfdf: (docId, href) => getEngine().exportXfdf(docId, href),
  copyAnnotations: (docId, page, ids) => getEngine().copyAnnotations(docId, page, ids),
  probe: (bytes, password) => getEngine().probe(bytes, password),
  pageLabels: (docId) => getEngine().pageLabels(docId),
  attachments: (docId) => getEngine().attachments(docId),
  layers: (docId) => getEngine().layers(docId),
  setLayerVisible: (docId, index, visible) => getEngine().setLayerVisible(docId, index, visible),
  attachmentBytes: (docId, ref) => {
    const r = getEngine().attachmentBytes(docId, ref)
    return r.ok ? Comlink.transfer(r, [r.value.buffer]) : r
  },
  pageFields: (docId, page) => getEngine().pageFields(docId, page),
  contentObjects: (docId, page) => getEngine().contentObjects(docId, page),
  textLineAt: (docId, page, x, y) => getEngine().textLineAt(docId, page, x, y),
  editableLinks: (docId, page) => getEngine().editableLinks(docId, page),
  missingGlyphs: (text, font, bytes) => getEngine().missingGlyphs(text, font, bytes),
  signatureCount: (docId) => getEngine().signatureCount(docId),
  formIndex: (docId) => getEngine().formIndex(docId),
  formInfo: (docId) => getEngine().formInfo(docId),
  signatures: (docId, roots) => getEngine().signatures(docId, roots),
  redactionMarks: (docId) => getEngine().redactionMarks(docId),
  prepareSignature(docId, target, details) {
    const r = getEngine().prepareSignature(docId, target, details)
    return r.ok ? Comlink.transfer(r, [r.value.buffer]) : r
  },
  formValues: (docId) => getEngine().formValues(docId),
  currentBytes(docId) {
    const r = getEngine().currentBytes(docId)
    return r.ok ? Comlink.transfer(r, [r.value.buffer]) : r
  },
  save(docId, mode) {
    const r = getEngine().save(docId, mode)
    return r.ok ? Comlink.transfer(r, [r.value.bytes.buffer]) : r
  },
  markSaved: (docId, position) => getEngine().markSaved(docId, position),
  markDirty: (docId) => getEngine().markDirty(docId),

  close: (docId) => {
    getEngine().close(docId)
  },

  exhaustMemory() {
    const mupdf = mupdfModule
    if (!mupdf) throw new Error('view worker not initialised')
    // Leak 64 MB pixmaps until the 2 GiB WASM heap runs out (S8).
    const leaked: unknown[] = []
    try {
      for (;;) leaked.push(new mupdf.Pixmap(mupdf.ColorSpace.DeviceRGB, [0, 0, 4096, 4096], true))
    } catch (err) {
      return { ok: false, error: classifyError(err, 'other') }
    }
  }
}

Comlink.expose(api)
