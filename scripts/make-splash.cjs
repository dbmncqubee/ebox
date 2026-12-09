/**
 * Заставка установника (build/splash.bmp) — показується одразу, поки установник розпаковується.
 * Запуск: node_modules/electron/dist/electron.exe scripts/make-splash.cjs  (робить npm run dist:win)
 * Малюємо одразу в масштабі 125 % (550×275 пікселів): установник «знає про масштаб»
 * (scripts/patch-portable.cjs), тож Windows картинку не розтягує — вона чітка.
 * 24-бітний BMP (лише такий приймає установник).
 */
const { app, BrowserWindow } = require('electron')
const fs = require('fs')
const path = require('path')

const SCALE = 1.25
const W = 440
const H = 220
const { version } = require('../package.json')
const LOGO =
  '<svg viewBox="0 0 32 32" width="64" height="64"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#4cc3ff"/><stop offset="1" stop-color="#2b63f0"/></linearGradient></defs><rect width="32" height="32" rx="9" fill="url(#g)"/><ellipse cx="11.26" cy="13.63" rx="3.26" ry="4.15" fill="#ffffff"/><ellipse cx="21.33" cy="13.63" rx="3.26" ry="4.15" fill="#ffffff"/><circle cx="12.15" cy="14.52" r="1.78" fill="#0b1a3a"/><circle cx="22.22" cy="14.52" r="1.78" fill="#0b1a3a"/><path d="M11.26 21.93Q16.3 26.07 21.33 21.93" fill="none" stroke="#ffffff" stroke-width="1.78" stroke-linecap="round"/></svg>'
const HTML = `<!doctype html><html><head><meta charset="utf-8"><style>
  * { margin: 0; box-sizing: border-box; }
  html, body { width: ${W}px; height: ${H}px; overflow: hidden; }
  body {
    background: #09090b; color: #fafafa;
    border: 1px solid #27272a; font-family: 'Segoe UI Variable Display', 'Segoe UI', system-ui, sans-serif;
    display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 16px;
    -webkit-font-smoothing: antialiased;
  }
  .row { display: flex; align-items: center; gap: 16px; }
  .name { font-size: 28px; font-weight: 700; letter-spacing: -0.025em; }
  .sub { color: #a1a1aa; font-size: 14px; display: flex; align-items: center; gap: 8px; }
  .dot { width: 8px; height: 8px; border-radius: 50%; background: #5aa9ff; }
  .ver { position: absolute; bottom: 16px; color: #71717a; font-size: 12px; }
</style></head><body>
  <div class="row">${LOGO}<span class="name">EBox</span></div>
  <div class="sub"><span class="dot"></span>Готуємо встановлення…</div>
  <div class="ver">Версія ${version}</div>
</body></html>`

function toBmp(image) {
  const { width, height } = image.getSize()
  const bgra = image.toBitmap()
  const rowSize = Math.ceil((width * 3) / 4) * 4
  const size = 54 + rowSize * height
  const out = Buffer.alloc(size)
  out.write('BM', 0)
  out.writeUInt32LE(size, 2)
  out.writeUInt32LE(54, 10)
  out.writeUInt32LE(40, 14)
  out.writeInt32LE(width, 18)
  out.writeInt32LE(height, 22) // знизу вгору
  out.writeUInt16LE(1, 26)
  out.writeUInt16LE(24, 28)
  out.writeUInt32LE(rowSize * height, 34)
  for (let y = 0; y < height; y++) {
    const row = 54 + (height - 1 - y) * rowSize
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4
      out[row + x * 3] = bgra[i]
      out[row + x * 3 + 1] = bgra[i + 1]
      out[row + x * 3 + 2] = bgra[i + 2]
    }
  }
  return out
}

app.whenReady().then(async () => {
  const w = Math.round(W * SCALE)
  const h = Math.round(H * SCALE)
  const win = new BrowserWindow({ width: w, height: h, show: false, useContentSize: true, webPreferences: { offscreen: true, zoomFactor: SCALE } })
  await win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(HTML))
  await new Promise((r) => setTimeout(r, 600))
  let image = await win.webContents.capturePage({ x: 0, y: 0, width: w, height: h })
  if (image.getSize().width !== w) image = image.resize({ width: w, height: h, quality: 'best' })
  const file = path.join(__dirname, '..', 'build', 'splash.bmp')
  fs.writeFileSync(file, toBmp(image))
  console.log('splash', image.getSize(), file)
  app.quit()
})
