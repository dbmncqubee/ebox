/**
 * Після `vite build`: dist/web-manifest.json — список файлів інтерфейсу для оновлення програми
 * для Windows без установника. { id, builtAt, shell, version, files: [{ path, size, sha256 }] }
 *   id     — відбиток усього вмісту (змінився хоч один файл — новий id);
 *   shell  — потрібна версія «оболочки» програми (package.json → desktopShell): підіймати, коли
 *            інтерфейс починає використовувати нове з electron/ (window.ebox…), інакше стара
 *            програма отримала б інтерфейс, якому чогось бракує.
 * Збирає й підписує scripts/deploy.mjs на комп’ютері власника, тож маніфест є й на сервері: /web-manifest.json.
 */
const crypto = require('crypto')
const fs = require('fs')
const path = require('path')

const root = path.join(__dirname, '..')
const dist = path.join(root, 'dist')
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
const NAME = 'web-manifest.json'

function walk(dir) {
  const out = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) out.push(...walk(full))
    else out.push(full)
  }
  return out
}

const files = walk(dist)
  .map((full) => path.relative(dist, full).split(path.sep).join('/'))
  .filter((rel) => rel !== NAME)
  .sort()
  .map((rel) => {
    const data = fs.readFileSync(path.join(dist, rel))
    return { path: rel, size: data.length, sha256: crypto.createHash('sha256').update(data).digest('hex') }
  })

const id = crypto
  .createHash('sha256')
  .update(files.map((f) => `${f.path}:${f.sha256}`).join('\n'))
  .digest('hex')
  .slice(0, 16)

const manifest = { id, builtAt: new Date().toISOString(), shell: pkg.desktopShell ?? 1, version: pkg.version, files }
// підпис (electron/update-sign.cjs): програма бере інтерфейс лише заверений нашим ключем; без ключа — не підписуємо
const { webPayload, webSigned } = require('../electron/update-sign.cjs')
const { KEY_FILE, sign } = require('./sign-key.cjs')
const signature = sign(webPayload(manifest))
if (signature) {
  manifest.signature = signature
  if (!webSigned(manifest)) throw new Error(`web-manifest: підпис не пасує до відкритого ключа в electron/update-sign.cjs (${KEY_FILE})`)
}
fs.writeFileSync(path.join(dist, NAME), JSON.stringify(manifest))
console.log(
  `web-manifest: ${id} · ${files.length} файлів · ${(files.reduce((a, f) => a + f.size, 0) / 1048576).toFixed(1)} МБ · shell ${manifest.shell} · ${signature ? 'підписано' : `БЕЗ ПІДПИСУ (немає ${KEY_FILE})`}`
)
