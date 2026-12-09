// Знімки дошки варіантів: ПК 1280 і телефон 375, на всю висоту. Запуск: electron.exe ux-plan/icon-pet-2026-12-09/shot.cjs
const { app, BrowserWindow } = require('electron')
const fs = require('node:fs')
const path = require('node:path')
app.on('window-all-closed', () => {})
app.whenReady().then(async () => {
  for (const [name, width] of [['pc', 1280], ['phone', 375]]) {
    const win = new BrowserWindow({ width, height: 800, show: false, useContentSize: true, webPreferences: { offscreen: true } })
    await win.loadFile(path.join(__dirname, 'board.html'))
    await new Promise((r) => setTimeout(r, 500))
    const height = await win.webContents.executeJavaScript('document.documentElement.scrollHeight')
    win.setContentSize(width, height)
    await new Promise((r) => setTimeout(r, 500))
    const image = await win.webContents.capturePage({ x: 0, y: 0, width, height })
    fs.writeFileSync(path.join(__dirname, `board-${name}.png`), image.toPNG())
    console.log(name, image.getSize())
    win.destroy()
  }
  app.quit()
})
