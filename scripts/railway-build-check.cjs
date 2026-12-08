/**
 * Збірка на Railway (railway.json → buildCommand). Інтерфейс НЕ перезбираємо: dist/ приходить готовим і підписаним з
 * комп’ютера, що випускає (scripts/deploy.mjs). Перезбірка на сервері дала б інші байти, ніж підписані, і програми для
 * Windows перестали б брати нові версії інтерфейсу. Тут лише перевіряємо, що dist/ на місці й підписаний — інакше
 * збірка падає, і Railway лишає попередню робочу версію сайту.
 */
const fs = require('node:fs')
const path = require('node:path')

const dist = path.join(__dirname, '..', 'dist')
const fail = (why) => {
  console.error(`railway-build-check: ${why}. Викладайте через node scripts/deploy.mjs`)
  process.exit(1)
}

if (!fs.existsSync(path.join(dist, 'index.html'))) fail('немає dist/index.html')
let manifest
try {
  manifest = JSON.parse(fs.readFileSync(path.join(dist, 'web-manifest.json'), 'utf8'))
} catch {
  fail('немає dist/web-manifest.json')
}
if (typeof manifest.signature !== 'string' || !manifest.signature) fail('dist/web-manifest.json без підпису')
const missing = manifest.files.filter((f) => !fs.existsSync(path.join(dist, ...f.path.split('/'))))
if (missing.length) fail(`у dist/ бракує ${missing.length} файлів (${missing[0].path}…)`)
console.log(`railway-build-check: інтерфейс ${manifest.id} (${manifest.files.length} файлів), підписаний`)
