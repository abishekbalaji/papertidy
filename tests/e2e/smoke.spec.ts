import { expect, test } from '@playwright/test'
import { launchApp } from './launch'

test('main window opens and renders the app shell', { tag: '@smoke' }, async () => {
  const app = await launchApp()
  try {
    const win = await app.firstWindow()
    await expect(win.getByTestId('app-title')).toHaveText('PaperTidy')
    expect(await win.title()).toBe('PaperTidy')
  } finally {
    await app.close()
  }
})
