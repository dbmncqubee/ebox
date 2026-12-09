/**
 * Значок EBox — «вихованець» (власник 2026-12-09, варіант A «як у відео»): заокруглений квадрат з легким переходом «Бриз»
 * #4cc3ff → #2b63f0 без окантовки, два білі ока з темними зіницями (#0b1a3a) і біла усмішка. До того — біла «E».
 * Той самий малюнок — у public/favicon.svg, components/app-logo.jsx, electron/setup.html, electron/titlebar.html,
 * electron/crash.html, scripts/make-splash.cjs.
 * Робить: build/icon.png (512), electron/icon.png, build/icon.ico + electron/icon.ico + public/favicon.ico
 * (16…256, PNG усередині), public/apple-touch-icon.png (180, без прозорих кутів — iOS заокруглює сам),
 * public/mail-icon.png (84 — значок у листах, server/mail-templates.js, показується 28×28).
 * Запуск: npx electron scripts/make-icon.cjs
 */
const { app, BrowserWindow } = require('electron')
const fs = require('node:fs')
const path = require('node:path')

const MARK =
  '<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#4cc3ff"/><stop offset="1" stop-color="#2b63f0"/></linearGradient></defs><rect width="32" height="32" rx="9" fill="url(#g)"/><ellipse cx="11.26" cy="13.63" rx="3.26" ry="4.15" fill="#ffffff"/><ellipse cx="21.33" cy="13.63" rx="3.26" ry="4.15" fill="#ffffff"/><circle cx="12.15" cy="14.52" r="1.78" fill="#0b1a3a"/><circle cx="22.22" cy="14.52" r="1.78" fill="#0b1a3a"/><path d="M11.26 21.93Q16.3 26.07 21.33 21.93" fill="none" stroke="#ffffff" stroke-width="1.78" stroke-linecap="round"/>'
const TOUCH = '<defs><linearGradient id="t" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#4cc3ff"/><stop offset="1" stop-color="#2b63f0"/></linearGradient></defs><rect width="32" height="32" fill="url(#t)"/><ellipse cx="11.26" cy="13.63" rx="3.26" ry="4.15" fill="#ffffff"/><ellipse cx="21.33" cy="13.63" rx="3.26" ry="4.15" fill="#ffffff"/><circle cx="12.15" cy="14.52" r="1.78" fill="#0b1a3a"/><circle cx="22.22" cy="14.52" r="1.78" fill="#0b1a3a"/><path d="M11.26 21.93Q16.3 26.07 21.33 21.93" fill="none" stroke="#ffffff" stroke-width="1.78" stroke-linecap="round"/>'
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
  write('public/mail-icon.png', await render(MARK, 84))
  app.quit()
})
