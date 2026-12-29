import * as Comlink from 'comlink'
import { toast } from 'sonner'
import type { EngineHost } from '../../engine-host/engine-host'
import { edits } from '../../state/edits'
import type { DocumentController } from '../../state/documents'
import { withProgress } from '../../state/progress'
import { thresholdFor } from '@shared/compare/compare'
import { fontBytes } from '../content/font-source'
import type { RenderService } from '../render-service'
import { compare } from './compare-store'

/** What to compare on one side: bytes captured now, so later edits can't make the view disagree. */
export interface CompareInput {
  readonly name: string
  readonly bytes: Uint8Array
  readonly password?: string
}

let next = 1

const copy = (b: Uint8Array): ArrayBuffer => b.slice().buffer

const STAGE = { read: 'Reading pages', text: 'Lining up pages', visual: 'Comparing pages' } as const

/**
 * Compares two inputs in a job (progress and Cancel), then opens both as
 * hidden documents for the side-by-side view.
 */
export async function runCompare(
  host: EngineHost,
  render: RenderService,
  old: CompareInput,
  neu: CompareInput
): Promise<void> {
  const r = await withProgress('Comparing…', (signal, report) => {
    let shown = ''
    const progress = (stage: keyof typeof STAGE, done: number, total: number): void => {
      const text = `${STAGE[stage]}… ${total > 0 ? Math.floor((done / total) * 100) : 0}%`
      if (text !== shown) report((shown = text))
    }
    return host.runJob(
      (api) =>
        api.compareDocuments(
          copy(old.bytes),
          old.password,
          copy(neu.bytes),
          neu.password,
          Comlink.proxy(progress)
        ),
      signal
    )
  })
  if (!r.ok) {
    if (r.error.code !== 'CANCELLED')
      toast.error('Couldn’t compare the documents', { description: r.error.message })
    return
  }
  const n = next++
  const oldId = `compare-${n}-old`
  const newId = `compare-${n}-new`
  const [a, b] = await Promise.all([
    host.open(oldId, copy(old.bytes), old.password, 1),
    host.open(newId, copy(neu.bytes), neu.password, 1)
  ])
  if (!a.ok || !b.ok) {
    host.close(oldId)
    host.close(newId)
    const e = a.ok ? (b.ok ? null : b.error) : a.error
    toast.error('Couldn’t show the comparison', { description: e?.message ?? '' })
    return
  }
  closeCompare(host, render)
  compare.show({
    old: { name: old.name, docId: oldId },
    new: { name: neu.name, docId: newId },
    result: r.value,
    newBytes: neu.bytes,
    ...(neu.password ? { newPassword: neu.password } : {})
  })
}

/** Leaves the comparison and frees its hidden documents. */
export function closeCompare(host: EngineHost, render: RenderService): void {
  const s = compare.get().session
  if (!s) return
  for (const id of [s.old.docId, s.new.docId]) {
    render.scheduler.setWanted(id, [], 'compare')
    render.forgetDoc(id)
    host.close(id)
  }
  compare.hide()
}

/** Document > Compare with Saved Version: the file as opened or last saved against the document now. */
export async function compareWithSaved(
  host: EngineHost,
  render: RenderService,
  docs: DocumentController,
  docId: string
): Promise<void> {
  const tab = docs.tab(docId)
  const saved = docs.fileBytes(docId)
  if (!tab || tab.untitled || !saved) {
    toast.message('This document hasn’t been saved yet', {
      description: 'Save it first, or compare it with another PDF.'
    })
    return
  }
  if (!edits.isDirty(docId)) {
    toast.message('Nothing to compare', { description: 'The document has no unsaved changes.' })
    return
  }
  const now = await host.currentBytes(docId)
  if (!now.ok) {
    toast.error('Couldn’t compare the documents', { description: now.error.message })
    return
  }
  const password = docs.passwordOf(docId)
  const name = tab.handle.name
  await runCompare(
    host,
    render,
    { name: `${name} (saved)`, bytes: new Uint8Array(saved), ...(password ? { password } : {}) },
    { name: `${name} (now)`, bytes: now.value, ...(password ? { password } : {}) }
  )
}

/**
 * Export Annotated PDF (M15): the new version with the changes marked, after
 * a summary, opened as a new unsaved tab; the comparison closes.
 */
export async function exportComparison(
  host: EngineHost,
  render: RenderService,
  docs: DocumentController
): Promise<void> {
  const { session: s, sensitivity } = compare.get()
  if (!s) return
  const [regular, bold] = await Promise.all([
    fontBytes({ kind: 'bundled', id: 'noto-sans' }),
    fontBytes({ kind: 'bundled', id: 'noto-sans-bold' })
  ])
  if (!regular || !bold) {
    toast.error('Couldn’t export the comparison', { description: 'PaperTidy’s own font couldn’t be loaded.' })
    return
  }
  const r = await withProgress('Marking the changes…', (signal) =>
    host.runJob(
      (api) =>
        api.exportComparison(
          copy(s.newBytes),
          s.newPassword,
          s.result,
          { oldName: s.old.name, newName: s.new.name, threshold: thresholdFor(sensitivity) },
          { regular, bold }
        ),
      signal
    )
  )
  if (!r.ok) {
    if (r.error.code !== 'CANCELLED')
      toast.error('Couldn’t export the comparison', { description: r.error.message })
    return
  }
  const base = s.new.name.replace(/ \((now|saved)\)$/, '').replace(/\.pdf$/i, '')
  closeCompare(host, render)
  await docs.openNew(`${base}-comparison.pdf`, r.value.bytes)
}
