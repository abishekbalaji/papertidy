import { copyFileSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { provideMupdf } from '../../src/engine/annotations/annotations'
import { loadMupdf } from '../../src/engine/core/load-mupdf'
import { verifySignatures } from '../../src/engine/signing/verify-signatures'
import { fixture } from '../support/fixtures'
import { launchApp, makeTempDir, stubDialogs } from './launch'

// Signing with a Digital ID (M9): draw a box or use an empty field, the Sign
// dialog, Save As, and the document reopened from the signed file.

let app: ElectronApplication
let win: Page

test.afterEach(async () => {
  await app.close().catch(() => undefined)
})

async function open(path: string): Promise<void> {
  app = await launchApp({ args: [path] })
  win = await app.firstWindow()
  await win.setViewportSize({ width: 1200, height: 900 })
  await expect(win.getByTestId('page-indicator')).toBeVisible()
  await win.waitForFunction(() => window.__papertidyTest?.activeDoc() != null)
}

/** A copy of a fixture in a fresh folder, so signing can overwrite it. */
function copyOf(name: string): string {
  const dir = makeTempDir('papertidy-e2e-sign-')
  const path = join(dir, fixture(name).file)
  copyFileSync(fixture(name).path, path)
  return path
}

async function menu(id: string): Promise<void> {
  await app.evaluate(({ Menu }, itemId) => {
    ;(Menu.getApplicationMenu()?.getMenuItemById(itemId)?.click as () => void)()
  }, id)
}

async function drag(fx: number, fy: number, dx: number, dy: number): Promise<void> {
  const box = async () => win.getByTestId('page-slot').first().boundingBox()
  await expect.poll(async () => (await box()) !== null).toBe(true)
  const slot = await box()
  if (!slot) throw new Error('no page')
  const x = slot.x + slot.width * fx
  const y = slot.y + slot.height * fy
  await win.mouse.move(x, y)
  await win.mouse.down()
  await win.mouse.move(x + dx, y + dy, { steps: 5 })
  await win.mouse.up()
}

async function verify(path: string): Promise<Awaited<ReturnType<typeof verifySignatures>>> {
  const mupdf = await loadMupdf()
  mupdf.setLog(null)
  provideMupdf(mupdf)
  return verifySignatures(new Uint8Array(readFileSync(path)), [])
}

test('no Digital ID yet: create one in the Sign dialog, draw a box, sign over the file (with a .bak)', async () => {
  const path = copyOf('simple')
  const original = readFileSync(path)
  await open(path)
  await menu('doc-sign-certificate')
  await drag(0.15, 0.55, 260, 70)
  const dlg = win.getByTestId('sign-dialog')
  await expect(dlg).toBeVisible()
  await expect(dlg.getByTestId('sign-no-ids')).toBeVisible()
  await expect(dlg.getByTestId('sign-explain')).toContainText('added to the end of the file')
  await dlg.getByTestId('sign-create-id').click()
  const create = win.getByTestId('create-id-dialog')
  await create.getByTestId('id-name').fill('Grace Hopper')
  await create.getByTestId('id-pass').fill('cobol-1959')
  await create.getByTestId('id-pass2').fill('cobol-1959')
  await create.getByTestId('id-create').click()
  await expect(create).toHaveCount(0)
  await expect(dlg.getByTestId('sign-id')).toContainText('Grace Hopper')
  await dlg.getByTestId('sign-location').fill('Arlington')
  await stubDialogs(app, { save: path })
  await dlg.getByTestId('sign-submit').click()
  await expect(dlg).toHaveCount(0)
  // Reopened from the signed file: the bar shows the signature; the document is clean.
  await expect(win.getByTestId('signature-bar')).toContainText('Signed by Grace Hopper')
  const doc = (await win.evaluate(() => window.__papertidyTest?.activeDoc())) ?? ''
  expect(await win.evaluate((id) => window.__papertidyTest?.edit(id).dirty, doc)).toBe(false)

  const signed = readFileSync(path)
  // Incremental: the original file is untouched at the start; the old file is the .bak.
  expect(signed.subarray(0, original.length).equals(original)).toBe(true)
  expect(readdirSync(join(path, '..')).some((f) => f.endsWith('.bak'))).toBe(true)
  const [f] = await verify(path)
  expect(f?.signed).toMatchObject({
    signerName: 'Grace Hopper',
    reason: 'I approve this document',
    location: 'Arlington',
    integrity: 'intact',
    coversWholeFile: true
  })
})

test('click an empty signature field: passphrase asked, a saved signature drawn in the box', async () => {
  await open(fixture('forms').path)
  // An ID whose passphrase this session doesn't know, and a saved (M7) signature.
  await win.evaluate(async () => {
    const id = await window.papertidy.identities.create({
      name: 'Ada Lovelace',
      email: 'ada@example.com',
      organization: '',
      years: 2,
      passphrase: 'engine-1843',
      remember: false
    })
    await window.papertidy.identities.forget(id.id)
    await window.papertidy.signatures.add('signature', 'draw', {
      type: 'strokes',
      width: 200,
      height: 60,
      strokes: [
        [
          [10, 30],
          [60, 5],
          [120, 55],
          [190, 20]
        ]
      ],
      color: [0, 0, 0.8],
      lineWidth: 3
    })
  })
  const field = win.getByRole('button', { name: /signature field: sign with a Digital ID/ })
  await expect(field).toBeVisible()
  await field.click()
  const dlg = win.getByTestId('sign-dialog')
  await expect(dlg).toContainText('The signature field on page 1')
  await dlg.getByTestId('sign-picture').selectOption({ index: 1 })
  await dlg.getByTestId('sign-pass').fill('wrong')
  await dlg.getByTestId('sign-submit').click()
  await expect(dlg.getByTestId('sign-error')).toHaveText('The passphrase is wrong.')
  await dlg.getByTestId('sign-pass').fill('engine-1843')
  const out = join(makeTempDir('papertidy-e2e-sign-'), 'signed-form.pdf')
  await stubDialogs(app, { save: out })
  await dlg.getByTestId('sign-submit').click()
  await expect(win.getByTestId('signature-bar')).toContainText('Signed by Ada Lovelace')
  // The tab now shows the new file; the field is signed and no longer clickable.
  await expect(win.getByRole('tab', { name: /signed-form\.pdf/ })).toBeVisible()
  await expect(field).toHaveCount(0)
  const [f] = await verify(out)
  expect(f).toMatchObject({ name: 'signature', signed: { signerName: 'Ada Lovelace', integrity: 'intact' } })
})

test('Esc cancels drawing; cancelling the Save As writes nothing', async () => {
  const path = copyOf('simple')
  const original = readFileSync(path)
  await open(path)
  await menu('doc-sign-certificate')
  // The menu command reaches the renderer asynchronously: wait until drawing is on.
  await expect(win.getByText('Drag a box where the signature goes')).toBeVisible()
  await win.keyboard.press('Escape')
  await drag(0.15, 0.55, 200, 60)
  await expect(win.getByTestId('sign-dialog')).toHaveCount(0)
  await win.evaluate(() =>
    window.papertidy.identities.create({
      name: 'Grace Hopper',
      email: '',
      organization: '',
      years: 1,
      passphrase: 'cobol-1959',
      remember: false
    })
  )
  await menu('doc-sign-certificate')
  await drag(0.15, 0.55, 200, 60)
  await app.evaluate(({ dialog }) => {
    dialog.showSaveDialog = () => Promise.resolve({ canceled: true, filePath: '' })
  })
  await win.getByTestId('sign-submit').click()
  await expect(win.getByTestId('sign-dialog')).toHaveCount(0)
  await expect(win.getByTestId('signature-bar')).toHaveCount(0)
  expect(readFileSync(path).equals(original)).toBe(true)
})
