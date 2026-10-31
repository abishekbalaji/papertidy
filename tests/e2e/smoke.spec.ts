import { expect, test } from '@playwright/test'
import { launchApp } from './launch'

test('main window opens and renders the app shell', { tag: '@smoke' }, async () => {
  const app = await launchApp()
  try {
    const win = await app.firstWindow()
    await expect(win.getByTestId('app-title')).toHaveText('Folio')
    expect(await win.title()).toBe('Folio')
  } finally {
    await app.close()
  }
})
