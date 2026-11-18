/**
 * Значок EBox (build/icon.png 512×512; electron/icon.png — його копія для вікна): зелений квадрат із
 * заокругленими кутами (#65A30D, як акцент програми) і біла «E». Малює сам Electron.
 * Запуск: npx electron scripts/make-icon.cjs
 */
const { app, BrowserWindow } = require('electron')
const fs = require('node:fs')
const path = require('node:path')

const html = (size) => `<!doctype html><html><body style="margin:0;background:transparent">
<div style="width:${size}px;height:${size}px;border-radius:${size * 0.22}px;background:#65a30d;display:flex;align-items:center;justify-content:center;
font:700 ${size * 0.62}px 'Segoe UI',system-ui,sans-serif;color:#fff;line-height:1">E</div></body></html>`

app.whenReady().then(async () => {
  const root = path.join(__dirname, '..')
  for (const [size, out] of [[512, 'build/icon.png']]) {
    const win = new BrowserWindow({ width: size, height: size, show: false, transparent: true, frame: false, useContentSize: true, webPreferences: { offscreen: true } })
    await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html(size))}`)
    await new Promise((r) => setTimeout(r, 300))
    const image = await win.webContents.capturePage({ x: 0, y: 0, width: size, height: size })
    fs.mkdirSync(path.join(root, path.dirname(out)), { recursive: true })
    fs.writeFileSync(path.join(root, out), image.resize({ width: size, height: size }).toPNG())
    win.destroy()
    console.log('saved', out)
  }
  app.quit()
})
