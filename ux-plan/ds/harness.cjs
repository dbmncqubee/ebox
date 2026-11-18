// Локальна перевірка прев’ю: tokens.css з tokens.json (спрощено) + bundle.css + preview.html → HTML-файли для Electron.
const fs = require('fs')
const path = require('path')
const P = path.join(__dirname, 'project')
const t = JSON.parse(fs.readFileSync(path.join(P, 'tokens.json'), 'utf8'))
const val = (v, th) => {
  const x = typeof v === 'string' ? v : v[th] ?? v.light
  return x.startsWith('{') ? `var(--${x.slice(1, -1)})` : x
}
let css = ''
for (const th of ['light', 'dark']) {
  css += `[data-theme="${th}"]{` + t.color.tokens.map((k) => `--${k.name}:${val(k.value, th)};`).join('') + t.shadow.tokens.map((k) => `--${k.name}:${k.value};`).join('') + '}\n'
}
const other = ['spacing', 'radius', 'size', 'opacity', 'duration'].flatMap((f) => t[f].tokens)
css += ':root{' + other.map((k) => `--${k.name}:${k.value};`).join('') + Object.entries(t.type.families).map(([k, v]) => `--font-${k}:${v};`).join('') + '}\n'
const bundle = fs.readFileSync(path.join(P, 'components/bundle.css'), 'utf8')
const outDir = path.join(__dirname, 'check')
fs.mkdirSync(outDir, { recursive: true })
for (const name of fs.readdirSync(path.join(P, 'components'))) {
  const f = path.join(P, 'components', name, 'preview.html')
  if (!fs.existsSync(f)) continue
  for (const th of ['light', 'dark']) {
    const body = fs.readFileSync(f, 'utf8').replace(/\/_blob\//g, 'https://claude.ai/_blob/')
    fs.writeFileSync(path.join(outDir, `${name}-${th}.html`), `<!doctype html><html data-theme="${th}"><head><meta charset="utf-8"><style>${css}${bundle}html,body{height:100%}</style></head><body>${body}</body></html>`)
  }
}
console.log('ok')
