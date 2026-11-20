/**
 * ЗАСТАРІЛО (2026-11-20): установник тепер у базі — npm run upload:desktop (scripts/upload-desktop.cjs).
 * Цей скрипт лишився лише для запасного шляху «з папки updates/» (server.js, якщо в базі випуску немає).
 * Опублікувати оновлення програми для Windows: release/EBox-Setup-<версія>.exe → updates/ і
 * updates/latest.json { version, file, size, sha512, date }. Старі установники з updates/ прибираємо.
 * Далі `railway up -s ebox-web -c` — і всі встановлені EBox побачать оновлення (/desktop/latest.json).
 * Запуск: npm run release:desktop (збирає й публікує); версія — з package.json (підніміть її перед випуском).
 */
const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')

const root = path.join(__dirname, '..')
const { version } = require(path.join(root, 'package.json'))
const file = `EBox-Setup-${version}.exe`
const source = path.join(root, 'release', file)
const out = path.join(root, 'updates')

if (!fs.existsSync(source)) {
  console.error(`Немає ${source} — спершу npm run dist:win`)
  process.exit(1)
}
fs.mkdirSync(out, { recursive: true })
for (const name of fs.readdirSync(out)) {
  if (/^EBox-Setup-.*\.exe$/.test(name) && name !== file) fs.rmSync(path.join(out, name))
}
fs.copyFileSync(source, path.join(out, file))
const data = fs.readFileSync(source)
const latest = {
  version,
  file,
  size: data.length,
  sha512: crypto.createHash('sha512').update(data).digest('base64'),
  date: new Date().toISOString(),
}
fs.writeFileSync(path.join(out, 'latest.json'), JSON.stringify(latest, null, 2))
console.log(`updates/latest.json → ${version} (${Math.round(data.length / 1048576)} МБ)`)
