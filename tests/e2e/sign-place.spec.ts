import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { fixture } from '../support/fixtures'
import { launchApp } from './launch'

let app: ElectronApplication
let win: Page
let doc: string

test.afterEach(async () => {
  await app.close().catch(() => undefined)
})

/** Opens a fixture with one drawn signature (200 × 50) and one set of initials in the library, and Fill & Sign. */
async function open(): Promise<void> {
  app = await launchApp({ args: [fixture('simple').path] })
  win = await app.firstWindow()
  await win.setViewportSize({ width: 1200, height: 900 })
  await expect(win.getByTestId('page-indicator')).toBeVisible()
  await win.waitForFunction(() => window.__papertidyTest?.activeDoc() != null)
  doc = (await win.evaluate(() => window.__papertidyTest?.activeDoc())) ?? ''
  await win.evaluate(async () => {
    const zigzag = {
      type: 'strokes' as const,
      width: 200,
      height: 50,
      strokes: [
        [
          [5, 45],
          [50, 5],
          [100, 45],
          [150, 5],
          [195, 45]
        ] as [number, number][]
      ],
      color: [0, 0, 0.8],
      lineWidth: 3
    }
    await window.papertidy.signatures.add('signature', 'draw', zigzag)
    await window.papertidy.signatures.add('initials', 'draw', {
      ...zigzag,
      width: 60,
      height: 30,
      strokes: [
        [
          [5, 25],
          [30, 5],
          [55, 25]
        ]
      ]
    })
  })
  await app.evaluate(({ Menu }) => {
    ;(Menu.getApplicationMenu()?.getMenuItemById('view-fill-sign')?.click as () => void)()
  })
  await expect(win.getByTestId('fill-sign-toolbar')).toBeVisible()
}

type A = {
  id: number
  type: string
  rect: readonly [number, number, number, number]
  signature?: { kind: string; rotation: number; aspect: number }
}
const signatures = (): Promise<A[]> =>
  win.evaluate(async (id) => {
    const r = await window.__papertidyTest?.pageAnnotations(id, 0)
    return r?.ok ? r.value.filter((a) => a.signature) : []
  }, doc)
const edit = () => win.evaluate((id) => window.__papertidyTest?.edit(id), doc)

async function screen(x: number, y: number): Promise<{ x: number; y: number }> {
  const slot = await win.locator('[data-testid="page-slot"][data-page="0"]').boundingBox()
  const zoom = (await win.evaluate((id) => window.__papertidyTest?.viewer(id)?.zoom, doc)) ?? 1
  const s = (zoom * 4) / 3
  return { x: (slot?.x ?? 0) + x * s, y: (slot?.y ?? 0) + y * s }
}

async function pick(kind: 'signature' | 'initials'): Promise<void> {
  await win.getByTestId('sign-menu').click()
  await win.locator(`[data-testid="sig-entry"][data-kind="${kind}"]`).click()
  await expect(win.getByTestId('sign-menu')).toHaveAttribute('aria-pressed', 'true')
  await expect(win.getByTestId('sign-menu-content')).toHaveCount(0)
}

const near = (a: number, b: number, tol = 1.5): boolean => Math.abs(a - b) <= tol

test('pick a signature: a ghost follows the pointer; a click places it there, 150 pt wide, selected', async () => {
  await open()
  await pick('signature')
  const at = await screen(300, 500)
  await win.mouse.move(at.x - 40, at.y - 40)
  await win.mouse.move(at.x, at.y, { steps: 4 })
  await expect(win.getByTestId('signature-ghost')).toBeVisible()
  await win.mouse.click(at.x, at.y)
  await expect.poll(async () => (await signatures()).length).toBe(1)
  const [s] = await signatures()
  expect(s?.signature).toMatchObject({ kind: 'signature', rotation: 0 })
  const [x0 = 0, y0 = 0, x1 = 0, y1 = 0] = s?.rect ?? []
  expect(near(x1 - x0, 150) && near(y1 - y0, 37.5)).toBe(true)
  expect(near((x0 + x1) / 2, 300) && near((y0 + y1) / 2, 500)).toBe(true)
  expect(await edit()).toMatchObject({ undoLabel: 'Add Signature' })
  await expect(win.getByTestId('signature-ghost')).toHaveCount(0)
  await expect(win.getByTestId('tool-select')).toHaveAttribute('aria-pressed', 'true')
  await expect(win.getByTestId('annot-selection')).toHaveCount(1)
  await expect(win.getByTestId('handle-rotate')).toBeVisible()

  // Initials go in smaller, and stay on the page near its edge.
  await pick('initials')
  const edge = await screen(610, 300)
  await win.mouse.click(edge.x, edge.y)
  await expect.poll(async () => (await signatures()).length).toBe(2)
  const ini = (await signatures()).find((a) => a.signature?.kind === 'initials')
  expect(ini?.rect.map((v) => Math.round(v))).toEqual([552, 285, 612, 315])
})

test('the rotation handle turns it (Shift: 15° steps); resizing keeps the turn; undo', async () => {
  await open()
  await pick('signature')
  const at = await screen(300, 400)
  await win.mouse.click(at.x, at.y)
  await expect(win.getByTestId('handle-rotate')).toBeVisible()
  const h = await win.getByTestId('handle-rotate').boundingBox()
  if (!h) throw new Error('no handle')
  // From above the centre round to its right: a quarter turn clockwise (a little short, snapped).
  await win.keyboard.down('Shift')
  await win.mouse.move(h.x + h.width / 2, h.y + h.height / 2)
  await win.mouse.down()
  await win.mouse.move(at.x + 40, at.y - 40, { steps: 5 })
  await win.mouse.move(at.x + 120, at.y + 6, { steps: 5 })
  await expect(win.getByTestId('rotate-preview')).toBeVisible()
  await win.mouse.up()
  await win.keyboard.up('Shift')
  await expect.poll(async () => (await signatures())[0]?.signature?.rotation).toBe(90)
  const [s] = await signatures()
  const [x0 = 0, y0 = 0, x1 = 0, y1 = 0] = s?.rect ?? []
  // 150 × 37.5 turned about (300, 400).
  expect(near(x1 - x0, 37.5) && near(y1 - y0, 150)).toBe(true)
  expect(near((x0 + x1) / 2, 300) && near((y0 + y1) / 2, 400)).toBe(true)
  expect(await edit()).toMatchObject({ undoLabel: 'Rotate Signature' })

  // Bigger by the bottom-right corner: still turned, still in proportion.
  // The handles follow the turn a moment after the document does.
  const turned = await screen(x1, y1)
  await expect
    .poll(async () => {
      const b = await win.getByTestId('handle-se').boundingBox()
      return b ? Math.hypot(b.x + b.width / 2 - turned.x, b.y + b.height / 2 - turned.y) : Infinity
    })
    .toBeLessThan(8)
  const corner = await win.getByTestId('handle-se').boundingBox()
  if (!corner) throw new Error('no corner')
  await win.mouse.move(corner.x + corner.width / 2, corner.y + corner.height / 2)
  await win.mouse.down()
  await win.mouse.move(corner.x + 40, corner.y + 120, { steps: 5 })
  await win.mouse.up()
  await expect.poll(async () => ((await signatures())[0]?.rect[3] ?? 0) - y1).toBeGreaterThan(20)
  const [r] = await signatures()
  expect(r?.signature?.rotation).toBe(90)
  const [rx0 = 0, ry0 = 0, rx1 = 0, ry1 = 0] = r?.rect ?? []
  expect(Math.abs((ry1 - ry0) / (rx1 - rx0) - 4)).toBeLessThan(0.05)

  await win.evaluate((id) => window.__papertidyTest?.undo(id), doc)
  await win.evaluate((id) => window.__papertidyTest?.undo(id), doc)
  await expect.poll(async () => (await signatures())[0]?.signature?.rotation).toBe(0)
})

test('Esc leaves the Sign tool without placing anything', async () => {
  await open()
  await pick('signature')
  const at = await screen(300, 400)
  await win.mouse.move(at.x, at.y, { steps: 3 })
  await expect(win.getByTestId('signature-ghost')).toBeVisible()
  await win.keyboard.press('Escape')
  await expect(win.getByTestId('tool-select')).toHaveAttribute('aria-pressed', 'true')
  await win.mouse.move(at.x + 20, at.y + 20, { steps: 3 })
  await expect(win.getByTestId('signature-ghost')).toHaveCount(0)
  expect(await signatures()).toHaveLength(0)
})
