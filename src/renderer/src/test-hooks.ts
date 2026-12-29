import type { EngineHost } from './engine-host/engine-host'
import type { CommandBus } from './state/commands'
import type { DocumentController } from './state/documents'
import type { RecoveryAutosaver } from './state/recovery'
import type {} from './test-hooks-types'
import { useDocuments } from './state/documents'
import { annotSelection } from './viewer/annotations/annotation-store'
import { selection, useSelection } from './viewer/selection/selection'
import { edits } from './state/edits'
import { typedSignature } from './viewer/sign/typed'
import { createOcrPool } from './ocr/ocr-pool'
import { setOcrPageDelay } from './ocr/run-ocr'
import { setOptimizeDelay } from './viewer/optimize/optimize'
import { fontBytes } from './viewer/content/font-source'
import { charPoint, viewerDebug } from './viewer/viewer-debug'

export function installTestHooks(
  host: EngineHost,
  docs: DocumentController,
  commands: CommandBus,
  autosaver: RecoveryAutosaver
): void {
  if (!window.papertidy.testHooks) return
  const crashed: string[] = []
  host.onCrash((docId) => crashed.push(docId))
  window.__papertidyTest = {
    open: (docId, bytes, password) => host.open(docId, bytes, password),
    async render(docId, page, scale, rotation = 0) {
      const t0 = performance.now()
      const r = await host.renderPage(docId, page, scale, rotation)
      if (!r.ok) return r
      const { width, height, renderMs, bitmap } = r.value
      bitmap.close()
      return { ok: true, value: { width, height, renderMs, totalMs: performance.now() - t0 } }
    },
    search: (docId, needle, from, to) => host.searchPages(docId, needle, from, to),
    close: (docId) => {
      host.close(docId)
    },
    pageSizes: (docId) => host.pageSizes(docId),
    pageAnnotations: (docId, page) => host.pageAnnotations(docId, page),
    pageFields: (docId, page) => host.pageFields(docId, page),
    contentObjects: (docId, page) => host.contentObjects(docId, page),
    pageLinks: (docId, page) => host.pageLinks(docId, page),
    outline: (docId) => host.outline(docId),
    exhaustMemory: (docId) => host.exhaustMemory(docId),
    stats: () => host.stats(),
    crashes: () => [...crashed],
    devicePixelRatio: () => window.devicePixelRatio,
    viewer: (docId) => viewerDebug(docId),
    charPoint: (docId, page, line, char, edge) => charPoint(docId, page, line, char, edge),
    clearPage: (docId, page, delayMs = 0) =>
      commands.runDestructive(docId, 'Clear Page', (bytes, signal) =>
        host.runJob((api) => api.testClearPage(bytes, docs.passwordOf(docId), page, delayMs), signal)
      ),
    run: (docId, cmd) => commands.run(docId, cmd),
    undo: (docId) => commands.undo(docId),
    redo: (docId) => commands.redo(docId),
    openNew: (name, bytes) => docs.openNew(name, bytes),
    recoveryTick: () => autosaver.tick(),
    annotSelection: () => {
      const { docId, page, ids } = annotSelection.get()
      return { docId, page, ids: [...ids] }
    },
    activeDoc: () => useDocuments.getState().activeId,
    textSelection: () => {
      const { docId } = useSelection.getState()
      const r = docId ? selection.range(docId) : null
      return r ? { docId, from: r[0].page, to: r[1].page } : null
    },
    edit: (docId) => edits.get(docId),
    canvasPixel(x, y) {
      const canvas = document.querySelector<HTMLCanvasElement>('[data-testid="viewer-canvas"]')
      const ctx = canvas?.getContext('2d')
      if (!ctx) return null
      const d = ctx.getImageData(x, y, 1, 1).data
      return [d[0] ?? 0, d[1] ?? 0, d[2] ?? 0, d[3] ?? 0]
    },
    async fontBytes(ref) {
      const b = await fontBytes(ref)
      return b ? { length: b.length, head: [...b.subarray(0, 4)] } : null
    },
    setOcrPageDelay,
    setOptimizeDelay,
    async ocrPngs(pngs, workers) {
      const t0 = performance.now()
      const pool = await createOcrPool(['eng'], workers)
      try {
        const out = await Promise.all(pngs.map((p) => pool.recognize(new Uint8Array(p))))
        return {
          texts: out.map((o) => o.text),
          confidences: out.map((o) => o.confidence),
          size: pool.size,
          ms: performance.now() - t0
        }
      } finally {
        await pool.terminate()
      }
    },
    async typedSignature(text, font) {
      const pic = await typedSignature(text, font, '#1a237e')
      const bitmap = await createImageBitmap(
        new Blob([pic.png as Uint8Array<ArrayBuffer>], { type: 'image/png' })
      )
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
      const ctx = canvas.getContext('2d')
      if (!ctx) throw new Error('no 2D canvas')
      ctx.drawImage(bitmap, 0, 0)
      const d = ctx.getImageData(0, 0, bitmap.width, bitmap.height).data
      let ink = 0
      for (let i = 3; i < d.length; i += 4) if ((d[i] ?? 0) > 0) ink++
      return { width: pic.width, height: pic.height, bytes: pic.png.length, ink }
    }
  }
}
