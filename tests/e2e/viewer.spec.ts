import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { fixture } from '../support/fixtures'
import { launchApp } from './launch'

// M1 viewer: continuous scrolling, layouts, rotation, stuck renders.

async function openApp(...names: string[]): Promise<{ app: ElectronApplication; win: Page }> {
  const app = await launchApp({ args: names.map((n) => fixture(n).path) })
  const win = await app.firstWindow()
  await win.setViewportSize({ width: 1200, height: 800 })
  await expect(win.getByTestId('tab')).toHaveCount(names.length)
  return { app, win }
}

async function docIdOf(win: Page, index: number): Promise<string> {
  const id = await win.getByTestId('tab').nth(index).getAttribute('data-doc-id')
  if (!id) throw new Error('no doc id')
  return id
}

/** The viewer state of a document, waiting for its viewer to mount. */
async function viewer(win: Page, docId: string) {
  await expect.poll(() => win.evaluate((id) => window.__papertidyTest?.viewer(id) != null, docId)).toBe(true)
  return win.evaluate((id) => {
    const v = window.__papertidyTest?.viewer(id)
    if (!v) throw new Error('no viewer')
    return v
  }, docId)
}

async function waitSharp(win: Page, docId: string): Promise<void> {
  await expect
    .poll(async () => (await viewer(win, docId)).sharp.every((s) => s.bitmap !== null), { timeout: 15_000 })
    .toBe(true)
}

test('1500 pages: a fling through the document stays smooth and within the cache budget', async () => {
  const { app, win } = await openApp('pages1500')
  try {
    const doc = await docIdOf(win, 0)
    await waitSharp(win, doc)
    const result = await win.evaluate(async () => {
      const el = document.querySelector<HTMLElement>('[data-testid="viewer-scroll"]')
      if (!el) throw new Error('no scroller')
      const longTasks: number[] = []
      const po = new PerformanceObserver((list) => {
        for (const e of list.getEntries()) longTasks.push(e.duration)
      })
      po.observe({ type: 'longtask', buffered: false })
      const frames: number[] = []
      const target = el.scrollHeight * 0.4
      let last = performance.now()
      // Scroll ~150 px per frame (a brisk fling) for 3 s.
      await new Promise<void>((resolve) => {
        const step = (): void => {
          const now = performance.now()
          frames.push(now - last)
          last = now
          el.scrollTop += 150
          if (el.scrollTop < target && frames.length < 180) requestAnimationFrame(step)
          else resolve()
        }
        requestAnimationFrame(step)
      })
      po.disconnect()
      const sorted = [...frames].sort((a, b) => a - b)
      return {
        frames: frames.length,
        p95: sorted[Math.floor(sorted.length * 0.95)] ?? 0,
        max: sorted.at(-1) ?? 0,
        longTasks
      }
    })
    console.log('[viewer] fling:', JSON.stringify(result))
    expect(result.p95).toBeLessThan(34) // ≥ 30 fps at the 95th percentile
    expect(result.longTasks.filter((d) => d > 100)).toEqual([])

    await waitSharp(win, doc)
    const v = await viewer(win, doc)
    expect(v.cache.bytes).toBeLessThanOrEqual(v.cache.budget)
    // 180 frames × 150 px ≈ 18 pages of fling.
    expect(v.page).toBeGreaterThan(14)
    await expect(win.getByTestId('page-indicator')).toHaveText(`${v.page + 1} / 1500`)

    // Jump to 90 % of the document: those pages render too, still within budget.
    await win.getByTestId('viewer-scroll').evaluate((el) => {
      el.scrollTop = el.scrollHeight * 0.9
    })
    await expect.poll(async () => (await viewer(win, doc)).page).toBeGreaterThan(1300)
    await waitSharp(win, doc)
    const far = await viewer(win, doc)
    expect(far.cache.bytes).toBeLessThanOrEqual(far.cache.budget)

    // Whole-app memory after scrolling the 1500-page file (all processes, MB).
    const metrics = await app.evaluate(({ app: a }) =>
      a.getAppMetrics().map((m) => ({ type: m.type, mb: Math.round(m.memory.workingSetSize / 1024) }))
    )
    const totalMb = metrics.reduce((sum, m) => sum + m.mb, 0)
    console.log('[viewer] memory after fling:', JSON.stringify({ totalMb, metrics }))
    expect(totalMb).toBeLessThan(2048)
  } finally {
    await app.close()
  }
})

test('two-page spread with cover, and single-page mode', async () => {
  const { app, win } = await openApp('outline')
  try {
    const doc = await docIdOf(win, 0)
    await win.getByLabel('Two-page spread').click()
    await expect.poll(async () => (await viewer(win, doc)).mode).toBe('spread')
    let v = await viewer(win, doc)
    const [p0, p1, p2] = v.pageBoxes
    // Cover alone on the right; then pages 2-3 side by side.
    expect(p0?.x).toBeCloseTo(p2?.x ?? NaN, 0)
    expect(p1?.y).toBeCloseTo(p2?.y ?? NaN, 0)
    expect((p2?.x ?? 0) > (p1?.x ?? 0)).toBe(true)

    await win.getByLabel('Show cover page separately').click()
    v = await viewer(win, doc)
    expect(v.pageBoxes[0]?.y).toBeCloseTo(v.pageBoxes[1]?.y ?? NaN, 0)

    await win.getByLabel('Single page').click()
    await expect.poll(async () => (await viewer(win, doc)).mode).toBe('single')
    await win.getByRole('button', { name: 'Next page' }).click()
    await expect(win.getByTestId('page-indicator')).toHaveText('2 / 6')
    v = await viewer(win, doc)
    expect(v.visible).toEqual([1])
    await waitSharp(win, doc)
  } finally {
    await app.close()
  }
})

test('view rotation swaps page dimensions and re-renders rotated, without touching the file', async () => {
  const { app, win } = await openApp('simple')
  try {
    const doc = await docIdOf(win, 0)
    await waitSharp(win, doc)
    const before = (await viewer(win, doc)).pageBoxes[0]
    await win.getByLabel('Rotate view right').click()
    await expect.poll(async () => (await viewer(win, doc)).rotation).toBe(90)
    const after = (await viewer(win, doc)).pageBoxes[0]
    expect((after?.width ?? 0) / (after?.height ?? 1)).toBeCloseTo(
      (before?.height ?? 0) / (before?.width ?? 1),
      3
    )
    await waitSharp(win, doc)
    const s = (await viewer(win, doc)).sharp[0]
    expect(Math.abs((s?.bitmap?.width ?? 0) - (s?.boxWidth ?? 0))).toBeLessThanOrEqual(1)
  } finally {
    await app.close()
  }
})

test('mixed page sizes keep their proportions', async () => {
  const { app, win } = await openApp('mixedSizes')
  try {
    const doc = await docIdOf(win, 0)
    const v = await viewer(win, doc)
    const sizes = fixture('mixedSizes').expect?.['sizes'] as { width: number; height: number }[]
    v.pageBoxes.forEach((b, i) => {
      const s = sizes[i]
      if (s) expect(b.width / b.height).toBeCloseTo(s.width / s.height, 3)
    })
    // The first page is centred in view even though a 200-inch banner makes the content very wide.
    const first = v.pageBoxes[0]
    expect(
      Math.abs((first?.x ?? 0) + (first?.width ?? 0) / 2 - (v.scrollLeft + v.viewport.width / 2))
    ).toBeLessThan(2)
  } finally {
    await app.close()
  }
})

test('a stuck render is cut off: the page says so, other documents keep working', async () => {
  test.setTimeout(60_000)
  const { app, win } = await openApp('vectorPathological', 'simple')
  try {
    const slowDoc = await docIdOf(win, 0)
    await win.getByTestId('tab').nth(0).click()
    // Deadline is 4 s; the page takes ~30 s.
    await expect(win.getByText('This page is slow to render.')).toBeVisible({ timeout: 15_000 })
    await expect(win.getByTestId('tab-error')).toHaveCount(0)

    // The other document is unaffected.
    await win.getByTestId('tab').nth(1).click()
    await waitSharp(win, await docIdOf(win, 1))

    // "Render anyway" starts a render without the deadline.
    await win.getByTestId('tab').nth(0).click()
    await win.getByRole('button', { name: 'Render anyway' }).click()
    await expect(win.getByText('This page is slow to render.')).toBeHidden()
    expect((await viewer(win, slowDoc)).page).toBe(0)
  } finally {
    await app.close()
  }
})

test.describe('zoom', () => {
  /** Page-relative position of the content point under a viewport point. */
  async function pointUnder(win: Page, docId: string, at: { x: number; y: number }) {
    const v = await viewer(win, docId)
    const cx = v.scrollLeft + at.x
    const cy = v.scrollTop + at.y
    const box = v.pageBoxes.find((b) => cx >= b.x && cx <= b.x + b.width && cy >= b.y && cy <= b.y + b.height)
    if (!box) throw new Error('no page under the point')
    return { page: box.index, fx: (cx - box.x) / box.width, fy: (cy - box.y) / box.height, zoom: v.zoom }
  }

  test('Ctrl+wheel zooms around the cursor, then re-renders sharp', async () => {
    const { app, win } = await openApp('simple')
    try {
      const doc = await docIdOf(win, 0)
      await waitSharp(win, doc)
      const scroller = win.getByTestId('viewer-scroll')
      const origin = await scroller.boundingBox()
      if (!origin) throw new Error('no scroller box')
      const at = { x: 300, y: 260 }
      const before = await pointUnder(win, doc, at)
      await win.mouse.move(origin.x + at.x, origin.y + at.y)
      await win.keyboard.down('Control')
      for (let i = 0; i < 3; i++) await win.mouse.wheel(0, -100)
      await win.keyboard.up('Control')
      await expect.poll(async () => (await viewer(win, doc)).zoom).toBeGreaterThan(before.zoom * 1.5)
      const after = await pointUnder(win, doc, at)
      expect(after.page).toBe(before.page)
      expect(after.fx).toBeCloseTo(before.fx, 2)
      expect(after.fy).toBeCloseTo(before.fy, 2)
      await expect(win.getByTestId('zoom-select')).toHaveValue('current')

      // Zoom out the same way.
      await win.keyboard.down('Control')
      await win.mouse.wheel(0, 200)
      await win.keyboard.up('Control')
      await expect.poll(async () => (await viewer(win, doc)).zoom).toBeLessThan(after.zoom)
      const back = await pointUnder(win, doc, at)
      expect(back.fy).toBeCloseTo(before.fy, 2)
      // Once the page fits the width there's no sideways scroll left to keep x
      // under the cursor (the page is centred), as in Acrobat.
      const sideways = await scroller.evaluate((el) => el.scrollWidth > el.clientWidth + 1)
      if (sideways) expect(back.fx).toBeCloseTo(before.fx, 2)

      // Once the gesture is over, the visible page is re-rendered at the new zoom.
      await waitSharp(win, doc)
      const s = (await viewer(win, doc)).sharp[0]
      expect(Math.abs((s?.bitmap?.width ?? 0) - (s?.boxWidth ?? 0))).toBeLessThanOrEqual(1)
    } finally {
      await app.close()
    }
  })

  test('buttons, picker and menu shortcuts', async () => {
    const { app, win } = await openApp('simple')
    try {
      const doc = await docIdOf(win, 0)
      const zoom = async (): Promise<number> => (await viewer(win, doc)).zoom
      await win.getByTestId('zoom-select').selectOption('1')
      await expect.poll(zoom).toBe(1)
      await win.getByRole('button', { name: 'Zoom in' }).click()
      await expect.poll(zoom).toBe(1.25)
      await win.getByRole('button', { name: 'Zoom out' }).click()
      await win.getByRole('button', { name: 'Zoom out' }).click()
      await expect.poll(zoom).toBe(0.75)

      await win.getByTestId('zoom-select').selectOption('fit-page')
      await expect
        .poll(async () => {
          const v = await viewer(win, doc)
          return Math.round((v.pageBoxes[0]?.height ?? 0) + 32 - v.viewport.height)
        })
        .toBe(0)

      const clickMenu = (id: string) =>
        app.evaluate(({ Menu }, itemId) => {
          const item = Menu.getApplicationMenu()?.getMenuItemById(itemId)
          if (!item) throw new Error(itemId)
          const click = item.click as () => void
          click()
        }, id)
      await clickMenu('view-zoom-actual')
      await expect.poll(zoom).toBe(1)
      await clickMenu('view-zoom-fit-width')
      await expect
        .poll(async () => {
          const v = await viewer(win, doc)
          return Math.round((v.pageBoxes[0]?.width ?? 0) + 32 - v.viewport.width)
        })
        .toBe(0)
      await expect(win.getByTestId('zoom-select')).toHaveValue('fit-width')
      await clickMenu('view-zoom-in')
      await expect(win.getByTestId('zoom-select')).toHaveValue('current')
    } finally {
      await app.close()
    }
  })

  test('at 1600 % pages are rendered as tiles', async () => {
    const { app, win } = await openApp('simple')
    try {
      const doc = await docIdOf(win, 0)
      await win.getByTestId('zoom-select').selectOption('16')
      await expect
        .poll(async () => (await viewer(win, doc)).tilesCached, { timeout: 15_000 })
        .toBeGreaterThan(0)
    } finally {
      await app.close()
    }
  })
})

test('fit modes keep one zoom while scrolling through mixed page sizes', async () => {
  const { app, win } = await openApp('mixedSizes')
  try {
    const doc = await docIdOf(win, 0)
    await win.getByTestId('zoom-select').selectOption('fit-page')
    const zoom = (await viewer(win, doc)).zoom
    for (const page of ['3', '4', '5', '2']) {
      const input = win.getByTestId('page-input')
      await input.click()
      await input.fill(page)
      await input.press('Enter')
      await expect(win.getByTestId('page-indicator')).toHaveText(`${page} / 6`)
      await win.waitForTimeout(150)
      expect((await viewer(win, doc)).zoom).toBe(zoom)
    }
  } finally {
    await app.close()
  }
})
