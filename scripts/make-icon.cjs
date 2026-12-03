/**
 * Значок EBox — салатовий заокруглений квадрат з легким переходом #c6f43c → #b6e82a (акцент програми; рішення власника
 * 2026-12-03; до того — помаранчевий #f97316 → #f7632c з білою «E») без окантовки
 * і майже чорна «E» (#0c0c0d) лініями. Той самий малюнок — у public/favicon.svg,
 * components/app-logo.jsx, electron/setup.html, electron/titlebar.html, scripts/make-splash.cjs.
 * Робить: build/icon.png (512), electron/icon.png, build/icon.ico + electron/icon.ico + public/favicon.ico
 * (16…256, PNG усередині), public/apple-touch-icon.png (180, без прозорих кутів — iOS заокруглює сам).
 * Запуск: npx electron scripts/make-icon.cjs
 */
const { app, BrowserWindow } = require('electron')
const fs = require('node:fs')
const path = require('node:path')

const MARK =
  '<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#c6f43c"/><stop offset="1" stop-color="#b6e82a"/></linearGradient></defs><rect width="32" height="32" rx="9" fill="url(#g)"/><path d="M11.5 9.5h9M11.5 16h7M11.5 22.5h9M11.5 9.5v13" fill="none" stroke="#0c0c0d" stroke-width="2.5" stroke-linecap="round"/>'
const TOUCH = '<defs><linearGradient id="t" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#c6f43c"/><stop offset="1" stop-color="#b6e82a"/></linearGradient></defs><rect width="32" height="32" fill="url(#t)"/><path d="M11.5 9.5h9M11.5 16h7M11.5 22.5h9M11.5 9.5v13" fill="none" stroke="#0c0c0d" stroke-width="2.5" stroke-linecap="round"/>'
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

function ico(pngs) {
  const head = Buffer.alloc(6 + 16 * pngs.length)
  head.writeUInt16LE(0, 0)
  head.writeUInt16LE(1, 2)
  head.writeUInt16LE(pngs.length, 4)
  let offset = head.length
  pngs.forEach(([size, png], i) => {
    const e = 6 + 16 * i
    head.writeUInt8(size >= 256 ? 0 : size, e)
    head.writeUInt8(size >= 256 ? 0 : size, e + 1)
    head.writeUInt16LE(1, e + 4)
    head.writeUInt16LE(32, e + 6)
    head.writeUInt32LE(png.length, e + 8)
    head.writeUInt32LE(offset, e + 12)
    offset += png.length
  })
  return Buffer.concat([head, ...pngs.map(([, png]) => png)])
}

app.on('window-all-closed', () => {})
app.whenReady().then(async () => {
  const root = path.join(__dirname, '..')
  const write = (rel, data) => {
    fs.writeFileSync(path.join(root, rel), data)
    console.log('saved', rel)
  }
  const big = await render(MARK, 512)
  write('build/icon.png', big)
  write('electron/icon.png', big)
  const sizes = []
  for (const size of [16, 24, 32, 48, 64, 128, 256]) sizes.push([size, await render(MARK, size)])
  const icon = ico(sizes)
  write('build/icon.ico', icon)
  write('electron/icon.ico', icon)
  write('public/favicon.ico', icon)
  write('public/apple-touch-icon.png', await render(TOUCH, 180))
  app.quit()
})
