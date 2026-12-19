/**
 * Значки ярликів EBox (public/site.webmanifest → shortcuts; власник 2026-12-18: «Ступень 1, потом 2»): «Продаж», «Прихід», «Борги» —
 * довге натискання на значок EBox на Android (і правий клік у Windows, якщо EBox встановлено з Chrome).
 * Той самий квадрат «Бриз», що й у значка (scripts/make-icon.cjs), з білим малюнком lucide посередині.
 * Робить: public/shortcut-sale.png, shortcut-receipt.png, shortcut-debts.png (192×192).
 * Запуск: npx electron scripts/make-shortcut-icons.cjs
 */
const { app, BrowserWindow } = require('electron')
const fs = require('node:fs')
const path = require('node:path')

// lucide: shopping-cart, package-plus, wallet (як у src/components — lucide-react)
const ICONS = {
  sale: '<path d="m2.05 2.05 1.099-.028a1 1 0 0 1 1.008.815l2.69 14.347A1 1 0 0 0 7.83 18H18"/><path d="M4.563 5h16.435a1 1 0 0 1 .981 1.204l-1.026 6.226A2 2 0 0 1 18.962 14H6.25"/><circle cx="18" cy="20" r="2"/><circle cx="8" cy="20" r="2"/>',
  receipt: '<path d="M12 22V12"/><path d="M16 17h6"/><path d="M19 14v6"/><path d="M21 10.535V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.729l7 4a2 2 0 0 0 2 .001l1.675-.955"/><path d="M3.29 7 12 12l8.71-5"/><path d="m7.5 4.27 8.997 5.148"/>',
  debts: '<path d="M19 7V4a1 1 0 0 0-1-1H5a2 2 0 0 0 0 4h15a1 1 0 0 1 1 1v4h-3a2 2 0 0 0 0 4h3a1 1 0 0 0 1-1v-2a1 1 0 0 0-1-1"/><path d="M3 5v14a2 2 0 0 0 2 2h15a1 1 0 0 0 1-1v-4"/>',
}
const mark = (icon) =>
  `<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#4cc3ff"/><stop offset="1" stop-color="#2b63f0"/></linearGradient></defs><rect width="32" height="32" rx="9" fill="url(#g)"/><g transform="translate(7 7) scale(0.75)" fill="none" stroke="#ffffff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${icon}</g>`
const page = (inner, size) =>
  `<!doctype html><html><body style="margin:0;background:transparent"><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" width="${size}" height="${size}" style="display:block">${inner}</svg></body></html>`

async function render(inner, size) {
  const win = new BrowserWindow({ width: size, height: size, show: false, transparent: true, frame: false, useContentSize: true, webPreferences: { offscreen: true } })
  await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(page(inner, size))}`)
  await new Promise((r) => setTimeout(r, 300))
  const image = await win.webContents.capturePage({ x: 0, y: 0, width: size, height: size })
  win.destroy()
  return image.resize({ width: size, height: size, quality: 'best' }).toPNG()
}

app.on('window-all-closed', () => {})
app.whenReady().then(async () => {
  const root = path.join(__dirname, '..')
  for (const [name, icon] of Object.entries(ICONS)) {
    const rel = `public/shortcut-${name}.png`
    fs.writeFileSync(path.join(root, rel), await render(mark(icon), 192))
    console.log('saved', rel)
  }
  app.quit()
})
