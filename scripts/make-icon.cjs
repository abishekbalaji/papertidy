// Renders build/icon.svg (M20, D-043) into the PNGs electron-builder wants:
// build/icon.png (1024 px; electron-builder makes the Windows .ico and the
// macOS .icns from it) and build/icons/<n>x<n>.png for Linux.
//
// Chromium draws the SVG (MuPDF's WASM build has no SVG reader): a hidden
// window of Electron itself paints it onto a canvas at each size, so small
// sizes are drawn, not shrunk. `pnpm icon` after changing the SVG; the PNGs
// are committed, so builds don't need it.
const { app, BrowserWindow } = require('electron')
const { mkdirSync, readFileSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')

const root = join(__dirname, '..')
const SIZES = [16, 24, 32, 48, 64, 128, 256, 512, 1024]

app.whenReady().then(async () => {
  try {
    const svg = readFileSync(join(root, 'build', 'icon.svg'), 'utf8')
    const win = new BrowserWindow({ show: false, webPreferences: { sandbox: true } })
    await win.loadURL('about:blank')
    const pngs = await win.webContents.executeJavaScript(`(async () => {
      const img = new Image()
      img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(${JSON.stringify(svg)})
      await img.decode()
      const out = {}
      for (const n of ${JSON.stringify(SIZES)}) {
        const c = document.createElement('canvas')
        c.width = n
        c.height = n
        const ctx = c.getContext('2d')
        ctx.imageSmoothingQuality = 'high'
        ctx.drawImage(img, 0, 0, n, n)
        out[n] = c.toDataURL('image/png').split(',')[1]
      }
      return out
    })()`)
    mkdirSync(join(root, 'build', 'icons'), { recursive: true })
    for (const n of SIZES) {
      const png = Buffer.from(pngs[n], 'base64')
      writeFileSync(join(root, 'build', 'icons', `${n}x${n}.png`), png)
      if (n === 1024) writeFileSync(join(root, 'build', 'icon.png'), png)
    }
    process.stdout.write('Icons written to build/\n')
    app.exit(0)
  } catch (err) {
    process.stderr.write(`${err && err.stack ? err.stack : String(err)}\n`)
    app.exit(1)
  }
})
