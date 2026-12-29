import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { launchApp, makeTempDir, stubDialogs } from './launch'

test('userData follows --user-data-dir', async () => {
  const userData = makeTempDir('papertidy-ud-')
  const app = await launchApp({ userDataDir: userData })
  try {
    expect(await app.evaluate(({ app: a }) => a.getPath('userData'))).toBe(userData)
  } finally {
    await app.close()
  }
})

test('settings persist across restarts', async () => {
  const userData = makeTempDir('papertidy-ud-')
  const first = await launchApp({ userDataDir: userData })
  const win1 = await first.firstWindow()
  expect(await win1.evaluate(() => window.papertidy.settings.get())).toMatchObject({ keepBackupOnSave: true })
  await win1.evaluate(() => window.papertidy.settings.update({ theme: 'dark', keepBackupOnSave: false }))
  await first.close()

  const second = await launchApp({ userDataDir: userData })
  const win2 = await second.firstWindow()
  expect(await win2.evaluate(() => window.papertidy.settings.get())).toMatchObject({
    theme: 'dark',
    keepBackupOnSave: false
  })
  await second.close()
})

test('open → read → save writes atomically with .bak and records a recent file', async () => {
  const dir = makeTempDir('papertidy-files-')
  const pdf = join(dir, 'doc.pdf')
  writeFileSync(pdf, '%PDF-1.7 original')

  const app = await launchApp()
  try {
    const win = await app.firstWindow()
    await stubDialogs(app, { open: [pdf] })

    const handles = await win.evaluate(() => window.papertidy.files.openDialog())
    expect(handles).toHaveLength(1)
    const handle = handles[0]
    if (!handle) throw new Error('no handle')
    expect(handle.name).toBe('doc.pdf')

    const text = await win.evaluate(
      async (id) => new TextDecoder().decode(await window.papertidy.files.read(id)),
      handle.id
    )
    expect(text).toBe('%PDF-1.7 original')

    const result = await win.evaluate(
      (id) => window.papertidy.files.save(id, new TextEncoder().encode('%PDF-1.7 edited').buffer),
      handle.id
    )
    expect(result).toMatchObject({ ok: true, backupPath: `${pdf}.bak` })
    expect(readFileSync(pdf, 'utf8')).toBe('%PDF-1.7 edited')
    expect(readFileSync(`${pdf}.bak`, 'utf8')).toBe('%PDF-1.7 original')

    const recent = await win.evaluate(() => window.papertidy.recent.list())
    expect(recent.map((r) => r.name)).toEqual(['doc.pdf'])
  } finally {
    await app.close()
  }
})

test('save as: a chosen path is granted, then written (".pdf" added when missing)', async () => {
  const dir = makeTempDir('papertidy-files-')
  const app = await launchApp()
  try {
    const win = await app.firstWindow()
    await stubDialogs(app, { save: join(dir, 'copy') })
    const result = await win.evaluate(async () => {
      const h = await window.papertidy.files.chooseSavePath(null, 'saveAs')
      if (!h) return null
      return {
        name: h.name,
        save: await window.papertidy.files.save(h.id, new TextEncoder().encode('%PDF copy').buffer)
      }
    })
    expect(result).toMatchObject({ name: 'copy.pdf', save: { ok: true, backupPath: null } })
    expect(readFileSync(join(dir, 'copy.pdf'), 'utf8')).toBe('%PDF copy')
  } finally {
    await app.close()
  }
})

test('the renderer cannot reach files it was not granted', async () => {
  const dir = makeTempDir('papertidy-files-')
  const notRecent = join(dir, 'other.pdf')
  writeFileSync(notRecent, '%PDF')

  const app = await launchApp()
  try {
    const win = await app.firstWindow()
    const outcome = await win.evaluate(async (notRecent) => {
      const readUnknown = await window.papertidy.files.read('not-a-real-id').then(
        () => 'read',
        () => 'rejected'
      )
      const save = await window.papertidy.files.save('not-a-real-id', new ArrayBuffer(1))
      const recent = await window.papertidy.files.openRecent(notRecent)
      const dropped = await window.papertidy.files.grantDropped(new File(['x'], 'x.txt'))
      return { readUnknown, saveOk: save.ok, recent, dropped }
    }, notRecent)
    expect(outcome.readUnknown).toBe('rejected')
    expect(outcome.saveOk).toBe(false)
    expect(outcome.recent).toBeNull()
    expect(outcome.dropped).toBeNull()
  } finally {
    await app.close()
  }
})
