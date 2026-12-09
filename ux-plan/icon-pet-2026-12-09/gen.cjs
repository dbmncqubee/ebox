/**
 * Варіанти значка-«вихованця» EBox (власник 2026-12-09: «оставь обязательно этого чувачка, будет как питомец программы»).
 * Малює кожен варіант PNG-ами точних розмірів (як вони підуть у .ico / favicon) — out/<варіант>-<розмір>.png.
 * Запуск: node_modules/electron/dist/electron.exe ux-plan/icon-pet-2026-12-09/gen.cjs
 */
const { app, BrowserWindow } = require('electron')
const fs = require('node:fs')
const path = require('node:path')

const grad = (id) =>
  `<defs><linearGradient id="${id}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#4cc3ff"/><stop offset="1" stop-color="#2b63f0"/></linearGradient></defs>`
const PUPIL = '#0b1a3a'

// Як зараз — біла «E»
const NOW = `${grad('g')}<rect width="32" height="32" rx="9" fill="url(#g)"/><path d="M11.5 9.5h9M11.5 16h7M11.5 22.5h9M11.5 9.5v13" fill="none" stroke="#fff" stroke-width="2.5" stroke-linecap="round"/>`

// A — як у відео: той самий персонаж, перенесений у квадрат 32 без змін пропорцій
const A = `${grad('g')}<rect width="32" height="32" rx="9" fill="url(#g)"/>
<ellipse cx="11.26" cy="13.63" rx="3.26" ry="4.15" fill="#fff"/><ellipse cx="21.33" cy="13.63" rx="3.26" ry="4.15" fill="#fff"/>
<circle cx="12.15" cy="14.52" r="1.78" fill="${PUPIL}"/><circle cx="22.22" cy="14.52" r="1.78" fill="${PUPIL}"/>
<path d="M11.26 21.93Q16.3 26.07 21.33 21.93" fill="none" stroke="#fff" stroke-width="1.78" stroke-linecap="round"/>`

// B — крупніше обличчя: більші очі й зіниці, товща усмішка — щоб читалось у 16–32 px
const B = `${grad('g')}<rect width="32" height="32" rx="9" fill="url(#g)"/>
<ellipse cx="10.75" cy="13" rx="4" ry="5" fill="#fff"/><ellipse cx="21.25" cy="13" rx="4" ry="5" fill="#fff"/>
<circle cx="11.85" cy="14.2" r="2.3" fill="${PUPIL}"/><circle cx="22.35" cy="14.2" r="2.3" fill="${PUPIL}"/>
<path d="M10.75 21.75Q16 26.5 21.25 21.75" fill="none" stroke="#fff" stroke-width="2.5" stroke-linecap="round"/>`

// C 16 px — окремо намальований по пікселях (сітка 16): око 4×5, зіниця 2×2, усмішка 1,5
const C16 = `${grad('g')}<rect width="16" height="16" rx="4.5" fill="url(#g)"/>
<rect x="3" y="4" width="4" height="5" rx="2" fill="#fff"/><rect x="9" y="4" width="4" height="5" rx="2" fill="#fff"/>
<rect x="5" y="6" width="2" height="2" rx="0.6" fill="${PUPIL}"/><rect x="11" y="6" width="2" height="2" rx="0.6" fill="${PUPIL}"/>
<path d="M4.75 11Q8 13.6 11.25 11" fill="none" stroke="#fff" stroke-width="1.5" stroke-linecap="round"/>`
// C 24 px — теж по пікселях (сітка 24)
const C24 = `${grad('g')}<rect width="24" height="24" rx="6.75" fill="url(#g)"/>
<rect x="5" y="6" width="6" height="7" rx="3" fill="#fff"/><rect x="13" y="6" width="6" height="7" rx="3" fill="#fff"/>
<rect x="7.5" y="8.5" width="3" height="3" rx="1.5" fill="${PUPIL}"/><rect x="15.5" y="8.5" width="3" height="3" rx="1.5" fill="${PUPIL}"/>
<path d="M7.5 16.5Q12 20 16.5 16.5" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round"/>`

const VARIANTS = {
  now: { 32: NOW },
  a: { 32: A },
  b: { 32: B },
  c: { 16: C16, 24: C24, 32: B },
}
const SIZES = [16, 20, 24, 28, 32, 48, 64, 128, 256]

function svgFor(variant, size) {
  const v = VARIANTS[variant]
  const grid = v[size] ? size : 32
  return { grid, inner: v[size] || v[32] }
}

async function render(inner, grid, size) {
  const html = `<!doctype html><html><body style="margin:0;background:transparent"><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${grid} ${grid}" width="${size}" height="${size}" style="display:block">${inner}</svg></body></html>`
  const win = new BrowserWindow({ width: size, height: size, show: false, transparent: true, frame: false, useContentSize: true, webPreferences: { offscreen: true } })
  await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`)
  await new Promise((r) => setTimeout(r, 250))
  const image = await win.webContents.capturePage({ x: 0, y: 0, width: size, height: size })
  win.destroy()
  return image.resize({ width: size, height: size, quality: 'best' }).toPNG()
}

app.on('window-all-closed', () => {})
app.whenReady().then(async () => {
  const out = path.join(__dirname, 'out')
  fs.mkdirSync(out, { recursive: true })
  for (const variant of Object.keys(VARIANTS)) {
    for (const size of SIZES) {
      const { grid, inner } = svgFor(variant, size)
      fs.writeFileSync(path.join(out, `${variant}-${size}.png`), await render(inner, grid, size))
    }
    const { inner } = svgFor(variant, 32)
    fs.writeFileSync(path.join(out, `${variant}.svg`), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">${inner}</svg>`)
    console.log('done', variant)
  }
  app.quit()
})
