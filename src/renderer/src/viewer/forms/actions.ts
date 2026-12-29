import { toast } from 'sonner'
import type { EngineHost } from '../../engine-host/engine-host'
import type { CommandBus } from '../../state/commands'
import type { DocumentController } from '../../state/documents'
import {
  FormDataError,
  readFormData,
  toFdf,
  toJson,
  toXfdf,
  type FormEntry
} from '@shared/document/form-data'
import { formUi } from './form-store'

/** Document > Reset Form: every field back to its default, as one undo step. */
export async function resetForm(commands: CommandBus, docId: string): Promise<void> {
  formUi.stopEditing()
  const r = await commands.run(docId, { kind: 'resetForm' })
  if (r.ok) toast.success('The form was reset. Ctrl+Z brings the values back.')
}

/**
 * Document > Flatten Form Fields: the fields become part of the page (as
 * they look now) and can't be filled any more. A destructive operation
 * (D-023): Ctrl+Z restores the snapshot.
 */
export async function flattenForm(
  host: EngineHost,
  docs: DocumentController,
  commands: CommandBus,
  docId: string
): Promise<void> {
  formUi.stopEditing()
  let count = 0
  const r = await commands.runDestructive(docId, 'Flatten Form', async (bytes, signal) => {
    const out = await host.runJob((api) => api.flattenForm(bytes, docs.passwordOf(docId)), signal)
    if (!out.ok) return out
    count = out.value.count
    return { ok: true, value: out.value.bytes }
  })
  if (r.ok)
    toast.success(
      count === 0
        ? 'There were no form fields to flatten.'
        : `Flattened ${count === 1 ? '1 field' : `${count} fields`} into the page.`
    )
}

/** File > Export Form Data: every field's value, as FDF, XFDF or JSON (the extension picked). */
export async function exportFormData(host: EngineHost, docId: string, fileName: string): Promise<void> {
  const values = await host.formValues(docId)
  if (!values.ok) {
    toast.error('Couldn\u2019t export the form data', { description: values.error.message })
    return
  }
  if (values.value.length === 0) {
    toast.message('This document has no form fields.')
    return
  }
  const base = fileName.replace(/\.pdf$/i, '')
  const target = await window.papertidy.files.chooseTextPath(`${base}.fdf`, 'formdata')
  if (!target) return
  const ext = target.name.toLowerCase().split('.').pop()
  const text =
    ext === 'json'
      ? toJson(values.value, fileName)
      : ext === 'xfdf' || ext === 'xml'
        ? toXfdf(values.value, fileName)
        : toFdf(values.value, fileName)
  const w = await window.papertidy.files.writeTextTo(target.id, text)
  if (!w.ok) toast.error('Couldn\u2019t export the form data', { description: w.message })
  else
    toast.success(
      `Exported ${values.value.length === 1 ? '1 field' : `${values.value.length} fields`} to ${target.name}`
    )
}

/** File > Import Form Data: values from FDF, XFDF or JSON by field name, as one undo step. */
export async function importFormData(host: EngineHost, commands: CommandBus, docId: string): Promise<void> {
  const file = await window.papertidy.files.openFormData()
  if (!file) return
  if ('error' in file) {
    toast.error('Couldn\u2019t import the form data', { description: file.error })
    return
  }
  let entries: FormEntry[]
  try {
    entries = readFormData(file.name, new Uint8Array(file.bytes))
  } catch (err) {
    toast.error('Couldn\u2019t import the form data', {
      description: err instanceof FormDataError ? err.message : 'PaperTidy couldn\u2019t read this file.'
    })
    return
  }
  const current = await host.formValues(docId)
  const known = new Set(current.ok ? current.value.map((v) => v.name) : [])
  const unknown = entries.filter((e) => !known.has(e.name)).map((e) => e.name)
  const matching = entries.filter((e) => known.has(e.name))
  if (matching.length === 0) {
    toast.error('Nothing to import', {
      description: `None of the ${entries.length} fields in ${file.name} are in this form.`
    })
    return
  }
  formUi.stopEditing()
  const r = await commands.run(docId, { kind: 'importFormData', entries: matching })
  if (!r.ok) return
  const more = unknown.length > 5 ? `, and ${unknown.length - 5} more` : ''
  toast.success(
    `Imported ${matching.length === 1 ? '1 field' : `${matching.length} fields`} from ${file.name}`,
    {
      ...(unknown.length > 0
        ? { description: `Not in this form: ${unknown.slice(0, 5).join(', ')}${more}.` }
        : {})
    }
  )
}
