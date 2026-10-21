import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { fixture } from '../support/fixtures'
import { launchApp } from './launch'

let app: ElectronApplication
let win: Page
let doc: string

test.afterEach(async () => {
  await app.close().catch(() => undefined)
})

async function open(name: string): Promise<void> {
  app = await launchApp({ args: [fixture(name).path] })
  win = await app.firstWindow()
  await win.setViewportSize({ width: 1200, height: 900 })
  await expect(win.getByTestId('page-indicator')).toBeVisible()
  await win.waitForFunction(() => window.__folioTest?.activeDoc() != null)
  doc = (await win.evaluate(() => window.__folioTest?.activeDoc())) ?? ''
  await win.evaluate(() => window.folio.settings.update({ annotationAuthor: 'Note Taker' }))
}

type A = {
  id: number
  type: string
  contents: string
  author: string
  inReplyTo: number | null
  rect: readonly [number, number, number, number]
}
const annots = (): Promise<A[]> =>
  win.evaluate(async (id) => {
    const r = await window.__folioTest?.pageAnnotations(id, 0)
    return r?.ok ? r.value : []
  }, doc)
const edit = () => win.evaluate((id) => window.__folioTest?.edit(id), doc)

async function screen(x: number, y: number): Promise<{ x: number; y: number }> {
  const slot = await win.locator('[data-testid="page-slot"][data-page="0"]').boundingBox()
  const zoom = (await win.evaluate((id) => window.__folioTest?.viewer(id)?.zoom, doc)) ?? 1
  const s = (zoom * 4) / 3
  return { x: (slot?.x ?? 0) + x * s, y: (slot?.y ?? 0) + y * s }
}

test('the note tool places a note with its pop-up open; the text is saved when you leave the box', async () => {
  await open('simple')
  await app.evaluate(({ Menu }) => {
    ;(Menu.getApplicationMenu()?.getMenuItemById('view-comment-toolbar')?.click as () => void)()
  })
  await win.getByTestId('tool-note').click()
  const at = await screen(400, 200)
  await win.mouse.click(at.x, at.y)
  await expect.poll(async () => (await annots()).length).toBe(1)
  const [note] = await annots()
  expect(note).toMatchObject({ type: 'Text', author: 'Note Taker' })
  expect(Math.abs((note?.rect[0] ?? 0) - 400)).toBeLessThan(1.5)
  await expect(win.getByTestId('note-popup')).toBeVisible()
  await expect(win.getByTestId('note-text')).toBeFocused()
  await win.getByTestId('note-text').pressSequentially('Remember this')
  // Typing in the note never reaches the page tools (h, p, …) or deletes the note.
  await win.getByTestId('note-text').press('Backspace')
  await win.getByTestId('note-text').pressSequentially('s')
  await win.getByTestId('note-text').blur()
  await expect.poll(async () => (await annots())[0]?.contents).toBe('Remember this')
  expect(await edit()).toMatchObject({ undoLabel: 'Edit Text' })
  await expect(win.getByTestId('tool-select')).toHaveAttribute('aria-pressed', 'true')
})

test('replies: add one in the pop-up, see the thread with review states, delete a reply', async () => {
  await open('foreignAnnots')
  const note = (await annots()).find((a) => a.type === 'Text' && a.inReplyTo === null)
  if (!note) throw new Error('fixture')
  const c = await screen((note.rect[0] + note.rect[2]) / 2, (note.rect[1] + note.rect[3]) / 2)
  await expect(win.locator(`[data-testid="annot"][data-annot-id="${note.id}"]`)).toBeAttached()
  await win.mouse.click(c.x, c.y)
  const popup = win.getByTestId('note-popup')
  await expect(popup).toBeVisible()
  await expect(win.getByTestId('note-text')).toHaveValue('Please review')
  await expect(win.getByTestId('note-reply')).toHaveCount(2)
  await expect(win.getByTestId('note-reply-state')).toHaveText('Status: Accepted')

  await win.getByTestId('note-reply-text').fill('Done, thanks')
  await win.getByRole('button', { name: 'Reply', exact: true }).click()
  await expect(win.getByTestId('note-reply')).toHaveCount(3)
  const replies = (await annots()).filter((a) => a.inReplyTo === note.id)
  expect(replies.map((r) => [r.author, r.contents]).at(-1)).toEqual(['Note Taker', 'Done, thanks'])
  expect(await edit()).toMatchObject({ undoLabel: 'Add Reply' })

  await win.getByTestId('note-reply').last().hover()
  await win.getByTestId('note-reply').last().getByRole('button', { name: 'Delete reply' }).click()
  await expect(win.getByTestId('note-reply')).toHaveCount(2)
  await win.keyboard.press('Control+Z')
  await expect(win.getByTestId('note-reply')).toHaveCount(3)
})
