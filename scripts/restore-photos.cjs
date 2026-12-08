#!/usr/bin/env node
/**
 * Повернути на сервер загублені фото товарів із папки-резерву (переїзд сервера 2026-12-02: частини фото на новому
 * сервері не стало, а оригінали лишились на комп’ютері).
 *   node scripts/restore-photos.cjs <папка з фото> [адреса сайту]
 * Файли — будь-які назви; id фото сервер рахує сам (sha256 вмісту) і бере лише ті, що є в товарах. Спершу питає, яких
 * фото на сервері немає (за назвою файла = id, якщо вона така), і відправляє тільки їх, по 4 одночасно.
 * Ключ — .claude/photo-admin-token (той самий, що змінна PHOTO_ADMIN_TOKEN на Railway; окремий від ключа завантаження
 * програми; у git і на екран не потрапляє).
 */
const fs = require('fs')
const path = require('path')
const crypto = require('crypto')

const root = path.join(__dirname, '..')
const dir = process.argv[2]
const SERVER = (process.argv[3] || 'https://ebox.org.ua').replace(/\/+$/, '')
const tokenFile = path.join(root, '.claude', 'photo-admin-token')
if (!dir || !fs.existsSync(dir)) {
  console.error('Вкажіть папку з фото: node scripts/restore-photos.cjs <папка>')
  process.exit(1)
}
if (!fs.existsSync(tokenFile)) {
  console.error(`Немає ключа ${tokenFile}`)
  process.exit(1)
}
const auth = { Authorization: `Bearer ${fs.readFileSync(tokenFile, 'utf8').trim()}` }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))

async function call(route, body, headers) {
  for (let attempt = 1; ; attempt++) {
    let res
    try {
      res = await fetch(SERVER + route, { method: 'POST', headers: { ...auth, ...headers }, body, signal: AbortSignal.timeout(60000) })
    } catch (err) {
      if (attempt >= 6) throw err
      await wait(1000 * attempt * attempt)
      continue
    }
    const json = await res.json().catch(() => null)
    if (res.ok) return json
    if (res.status === 400) return { rejected: json?.error || 'відхилено' }
    if (res.status === 401 || res.status === 404 || attempt >= 6) throw new Error(`${route}: ${json?.error || 'HTTP ' + res.status}`)
    await wait(1000 * attempt * attempt)
  }
}

;(async () => {
  const files = fs.readdirSync(dir).filter((f) => /\.(jpe?g|png|webp|gif)$/i.test(f))
  // id — з назви файла, якщо це 64 знаки sha256; інакше рахуємо з вмісту
  const byId = new Map()
  for (const f of files) {
    const named = f.slice(0, 64)
    const id = /^[0-9a-f]{64}$/.test(named) ? named : crypto.createHash('sha256').update(fs.readFileSync(path.join(dir, f))).digest('hex')
    byId.set(id, f)
  }
  const ids = [...byId.keys()]
  console.log(`Фото в папці: ${ids.length}`)
  const missing = []
  for (let i = 0; i < ids.length; i += 2000) {
    const res = await call('/api/photos/restore/missing', JSON.stringify({ ids: ids.slice(i, i + 2000) }), { 'Content-Type': 'application/json' })
    missing.push(...(res?.missing ?? []))
  }
  console.log(`На сервері немає: ${missing.length}`)
  let saved = 0
  let rejected = 0
  let done = 0
  const queue = [...missing]
  const worker = async () => {
    while (queue.length) {
      const id = queue.shift()
      const res = await call('/api/photos/restore', fs.readFileSync(path.join(dir, byId.get(id))), { 'Content-Type': 'application/octet-stream' })
      if (res?.rejected) rejected++
      else saved++
      if (++done % 500 === 0) console.log(`… ${done} з ${missing.length}`)
    }
  }
  await Promise.all(Array.from({ length: 4 }, worker))
  console.log(`Готово: повернуто ${saved}${rejected ? `, сервер не взяв ${rejected} (таких фото немає в товарах)` : ''}`)
})().catch((err) => {
  console.error('Не вдалося:', err.message)
  process.exit(1)
})
