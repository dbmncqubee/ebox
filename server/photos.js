/**
 * Фото товарів — окремими файлами (рішення власника 2026-11-18), а не data-URL у записі товару:
 * записи легкі, синхронізація швидка, сховище браузера не переповнюється.
 *
 *   POST /api/photos          — тіло: стиснене фото (WebP чи JPEG до 400 КБ — EBox сам робить WebP до 800px) → { id } (sha256).
 *                               Те саме фото вдруге — той самий id, нічого не дублюється.
 *   GET  /api/photos/<id>     — фото (без входу: адреса — 64 знаки sha256, вгадати неможливо; кешується назавжди,
 *                               бо вміст за id не змінюється). Так <img> працює і на сайті, і в програмі для Windows.
 *   POST /api/photos/fetch    — { url } → байти фото з інтернету (стовпець «Фото» з посиланнями в Excel).
 *                               Сервер качає сам (браузер не може через CORS); лише http/https і ЛИШЕ публічні
 *                               адреси (не локальна мережа, не 127.0.0.1, не внутрішні адреси Railway), до 10 МБ, 15 с.
 *   POST /api/photos/missing  — { ids } → { missing }: яких із цих фото на сервері НЕМАЄ. Пристрій, у якого вони лежать,
 *                               відправляє їх знову (lib/photos.js healServerPhotos) — так сервер сам повертає загублене.
 *   POST /api/photos/restore  — з ключем адміністратора (як завантаження програми): байти загубленого фото з резервної
 *                               копії (scripts/restore-photos.cjs) → зберегти, якщо таке фото є в товарі (id = sha256 вмісту);
 *   POST /api/photos/restore/missing — з тим самим ключем: { ids } → { missing }.
 * У товарі (lib/photos.js на пристрої) фото — рядок «ph:<id>»; старі data-URL переводяться у файли автоматично.
 *
 * Видалення (рішення власника 2026-11-18; 2026-12-04: «если товар удаляется не нужно фото держать на сервере»; 2026-12-09:
 * «удаленный товар сразу удалять его фото»): видалили товар або прибрали фото з товару — фото, якого більше немає в ЖОДНОМУ
 * товарі, стирається з сервера одразу, у тій самій транзакції (server/sync.js → dropUnused). А якщо пристрій, який був без
 * інтернету, ще має його в товарі, — він відправить його знову (POST /api/photos/missing).
 * Фото, завантажене, але так і не додане до товару (перервали завантаження з Excel), стирається через добу.
 */
import { createHash } from 'node:crypto'
import dns from 'node:dns'
import http from 'node:http'
import https from 'node:https'
import net from 'node:net'

import { ApiError } from './auth.js'
import { pool } from './db.js'
import { overLimit } from './login-guard.js'

export const PHOTO_MAX = 3 * 1024 * 1024
// фото товару з EBox: WebP до 800px з якістю 0,7 — зазвичай 30–120 КБ; більше 350 КБ EBox сам перестискає (lib/image.js,
// lib/photo-worker.js). 400 КБ — межа (аудит безпеки 2026-12-09, власник: «размер сам подбери оптимальный но маленький»)
export const UPLOAD_MAX = 400 * 1024
// фото в одному товарі (власник 2026-12-09: «не больше 8 фото на 1 товар»); кількість товарів не обмежена
export const PRODUCT_PHOTOS_MAX = 8
// завантажень фото однієї людини за годину: імпорт тисяч товарів з Excel іде далі наступної години (пристрій повторить сам)
const UPLOADS_PER_HOUR = 3000
const FETCH_MAX = 10 * 1024 * 1024
const FETCH_TIMEOUT = 15000
const ID_RE = /^[0-9a-f]{64}$/

/** Вид зображення за першими байтами (а не за тим, що назвав клієнт). */
export function imageType(buf) {
  if (buf.length < 12) return null
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg'
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png'
  if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'image/webp'
  if (buf.toString('ascii', 0, 4) === 'GIF8') return 'image/gif'
  return null
}

/** Байти тіла запиту (не JSON), не більше max. */
export function readRaw(req, max = PHOTO_MAX) {
  return new Promise((resolve, reject) => {
    let size = 0
    const chunks = []
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > max) {
        reject(new ApiError(413, 'Фото завелике — максимум 3 МБ', { code: 'PHOTO_TOO_BIG' }))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks)))
    req.on('error', reject)
  })
}

/** POST /api/photos: зберегти фото → { id }. */
export async function savePhoto(who, buf) {
  const mime = imageType(buf)
  if (!mime) throw new ApiError(400, 'Це не фото: підходять JPG, PNG, WebP або GIF', { code: 'NOT_IMAGE' })
  // на сервері — лише стиснені фото (власник 2026-12-05: «фото на сервере занимали очень мало места… даже если мы загружаем
  // пнг или джепг»): EBox сам робить з будь-якого файлу WebP до 800px (lib/photo-worker.js); PNG, GIF чи величезний файл
  // означають, що фото не пройшло стискання, — не приймаємо (перестиснути тут не можна: id фото — sha256 вмісту на пристрої)
  if (mime !== 'image/webp' && mime !== 'image/jpeg') {
    throw new ApiError(415, 'Фото має бути стиснене EBox (WebP чи JPEG). Додайте його в товар ще раз', { code: 'PHOTO_NOT_COMPRESSED' })
  }
  if (buf.length > UPLOAD_MAX) throw new ApiError(413, 'Фото не стиснене — додайте його в товар ще раз', { code: 'PHOTO_TOO_BIG' })
  // 429 — пристрій лишає фото в черзі й надішле пізніше (lib/photos.js uploadOne → 'later')
  if (overLimit(`photo-up:${who.user.id}`, UPLOADS_PER_HOUR, 60 * 60 * 1000)) {
    throw new ApiError(429, 'Забагато фото за годину — решту надішлемо пізніше', { code: 'TOO_MANY_REQUESTS' })
  }
  const id = createHash('sha256').update(buf).digest('hex')
  await pool.query(
    'INSERT INTO photos (id, mime, bytes, size, owner_id) VALUES ($1, $2, $3, $4, $5) ON CONFLICT (id) DO NOTHING',
    [id, mime, buf, buf.length, who.user.id]
  )
  return { id }
}

/** GET /api/photos/<id>: віддати фото (або 404). */
export async function sendPhoto(req, res, id, cors) {
  const { rows } = ID_RE.test(id) ? await pool.query('SELECT mime, bytes FROM photos WHERE id = $1', [id]) : { rows: [] }
  if (!rows[0]) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', ...cors })
    res.end('Фото не знайдено')
    return
  }
  const bytes = Buffer.from(rows[0].bytes)
  res.writeHead(200, {
    'Content-Type': rows[0].mime,
    'Content-Length': bytes.length,
    'Cache-Control': 'public, max-age=31536000, immutable',
    'X-Content-Type-Options': 'nosniff',
    ...cors,
  })
  res.end(bytes)
}

/** Фото є в якомусь (не видаленому) товарі? */
async function inProduct(id) {
  const { rows } = await pool.query(
    `SELECT 1 FROM records r WHERE r.collection = 'products' AND NOT r.deleted AND r.data->'photos' ? $1 LIMIT 1`,
    ['ph:' + id]
  )
  return rows.length > 0
}

/**
 * POST /api/photos/restore (ключ адміністратора): фото з резервної копії → на сервер. Зберігаємо лише те, що є в
 * якомусь товарі (id — sha256 вмісту, тож під чужим id нічого не запишеться, а зайвого сервер не візьме). → { id, saved }
 */
export async function restorePhoto(buf) {
  const mime = imageType(buf)
  if (!mime) throw new ApiError(400, 'Це не фото: підходять JPG, PNG, WebP або GIF', { code: 'NOT_IMAGE' })
  const id = createHash('sha256').update(buf).digest('hex')
  if (!(await inProduct(id))) throw new ApiError(400, 'Цього фото немає в жодному товарі', { code: 'PHOTO_UNUSED' })
  const { rowCount } = await pool.query('INSERT INTO photos (id, mime, bytes, size) VALUES ($1, $2, $3, $4) ON CONFLICT (id) DO NOTHING', [id, mime, buf, buf.length])
  return { id, saved: rowCount > 0 }
}

/** POST /api/photos/missing { ids } → { missing }: яких із цих фото на сервері немає (пристрій відправить їх знову). */
export async function missingPhotos(body) {
  const ids = [...new Set((Array.isArray(body?.ids) ? body.ids : []).filter((id) => typeof id === 'string' && ID_RE.test(id)))].slice(0, 5000)
  if (!ids.length) return { missing: [] }
  const { rows } = await pool.query('SELECT id FROM photos WHERE id = ANY($1)', [ids])
  const have = new Set(rows.map((row) => row.id))
  return { missing: ids.filter((id) => !have.has(id)) }
}

/* ---------- фото за посиланням (Excel) ---------- */

/** Публічна адреса інтернету? (не локальна мережа, не петля, не службові діапазони) */
export function isPublicAddress(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number)
    if (a === 0 || a === 10 || a === 127 || a >= 224) return false
    if (a === 169 && b === 254) return false
    if (a === 172 && b >= 16 && b <= 31) return false
    if (a === 192 && b === 168) return false
    if (a === 100 && b >= 64 && b <= 127) return false // CGNAT
    if (a === 198 && (b === 18 || b === 19)) return false
    if (a === 192 && b === 0) return false
    return true
  }
  if (net.isIPv6(ip)) {
    // розгортаємо у 8 груп: «::ffff:7f00:1» (так new URL записує ::ffff:127.0.0.1) і «::ffff:127.0.0.1» — та сама адреса
    // (аудит 2026-12-06: шістнадцятковий запис IPv4 в IPv6 обходив перевірку й пускав на внутрішні адреси сервера)
    const g = expandV6(ip)
    if (!g) return false
    const zeros = (n) => g.slice(0, n).every((x) => x === 0)
    // ::ffff:a.b.c.d (IPv4 в IPv6) — перевіряємо як IPv4
    if (zeros(5) && g[5] === 0xffff) return isPublicAddress(`${g[6] >> 8}.${g[6] & 255}.${g[7] >> 8}.${g[7] & 255}`)
    if (zeros(6)) return false // ::, ::1, старий «::a.b.c.d»
    if (zeros(4) && g[4] === 0xffff && g[5] === 0) return false // ::ffff:0:a.b.c.d
    if (g[0] === 0x2002) return false // 6to4 — IPv4 всередині
    if (g[0] === 0x64 && g[1] === 0xff9b) return false // NAT64
    if (g[0] === 0x2001 && g[1] === 0xdb8) return false
    if ((g[0] & 0xffc0) === 0xfe80 || (g[0] & 0xfe00) === 0xfc00 || (g[0] & 0xff00) === 0xff00) return false
    return true
  }
  return false
}

/** IPv6 → 8 чисел (null — не IPv6); враховує «::» і IPv4 у кінці. */
function expandV6(ip) {
  let text = ip.toLowerCase().split('%')[0]
  const v4 = text.match(/(\d+)\.(\d+)\.(\d+)\.(\d+)$/)
  if (v4) {
    const [a, b, c, d] = v4.slice(1).map(Number)
    text = text.slice(0, -v4[0].length) + ((a << 8) | b).toString(16) + ':' + ((c << 8) | d).toString(16)
  }
  const [head, tail] = text.split('::')
  const left = head ? head.split(':') : []
  const right = tail ? tail.split(':') : []
  const fill = text.includes('::') ? 8 - left.length - right.length : 0
  const parts = [...left, ...Array(Math.max(0, fill)).fill('0'), ...right]
  if (parts.length !== 8) return null
  const out = parts.map((p) => parseInt(p, 16))
  return out.every((n) => Number.isInteger(n) && n >= 0 && n <= 0xffff) ? out : null
}

const blocked = () => new ApiError(400, 'Посилання на фото недоступне', { code: 'PHOTO_URL' })

// DNS-перевірка під час самого з’єднання (а не окремо до нього) — підмінити адресу між перевіркою й запитом не вийде
function safeLookup(hostname, options, callback) {
  dns.lookup(hostname, { ...options, all: true }, (err, addresses) => {
    if (err) return callback(err)
    if (!addresses.length || addresses.some((a) => !isPublicAddress(a.address))) return callback(blocked())
    if (options.all) return callback(null, addresses)
    callback(null, addresses[0].address, addresses[0].family)
  })
}

function getOnce(target) {
  return new Promise((resolve, reject) => {
    const lib = target.protocol === 'https:' ? https : http
    const req = lib.get(
      target,
      {
        lookup: safeLookup,
        timeout: FETCH_TIMEOUT,
        headers: { 'User-Agent': 'Mozilla/5.0 (compatible; EBox)', Accept: 'image/*' },
      },
      (res) => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          res.resume()
          return resolve({ redirect: new URL(res.headers.location, target) })
        }
        if (res.statusCode !== 200) {
          res.resume()
          return reject(new ApiError(400, `Фото за посиланням не відкривається (${res.statusCode})`, { code: 'PHOTO_URL' }))
        }
        let size = 0
        const chunks = []
        res.on('data', (chunk) => {
          size += chunk.length
          if (size > FETCH_MAX) {
            req.destroy()
            reject(new ApiError(400, 'Фото за посиланням завелике (більше 10 МБ)', { code: 'PHOTO_URL' }))
            return
          }
          chunks.push(chunk)
        })
        res.on('end', () => resolve({ buf: Buffer.concat(chunks) }))
        res.on('error', reject)
      }
    )
    req.on('timeout', () => req.destroy(new ApiError(400, 'Фото за посиланням не завантажилося вчасно', { code: 'PHOTO_URL' })))
    req.on('error', (err) => reject(err instanceof ApiError ? err : new ApiError(400, 'Фото за посиланням не відкривається', { code: 'PHOTO_URL' })))
  })
}

/** POST /api/photos/fetch { url } → { mime, buf }. */
export async function fetchPhoto(body) {
  let target
  try {
    target = new URL(String(body?.url ?? '').trim())
  } catch {
    throw new ApiError(400, 'Неправильне посилання на фото', { code: 'PHOTO_URL' })
  }
  for (let hop = 0; hop < 4; hop++) {
    if (target.protocol !== 'http:' && target.protocol !== 'https:') throw blocked()
    if (target.username || target.password) throw blocked()
    // адреса-число (http://10.0.0.1/…) — DNS не питають, перевіряємо одразу
    const host = target.hostname.replace(/^\[|\]$/g, '')
    if (net.isIP(host) && !isPublicAddress(host)) throw blocked()
    const result = await getOnce(target)
    if (result.redirect) {
      target = result.redirect
      continue
    }
    const mime = imageType(result.buf)
    if (!mime) throw new ApiError(400, 'За посиланням не фото', { code: 'NOT_IMAGE' })
    return { mime, buf: result.buf }
  }
  throw new ApiError(400, 'Забагато переадресацій за посиланням', { code: 'PHOTO_URL' })
}

/* ---------- видалення непотрібних фото ---------- */

const REF_RE = /^ph:[0-9a-f]{64}$/
/** «ph:…» зі списку фото товару → id. */
export const photoIds = (photos) => (Array.isArray(photos) ? photos : []).filter((p) => typeof p === 'string' && REF_RE.test(p)).map((p) => p.slice(3))

/** Фото, які були в старому товарі й немає в новому (null — товар видалено). */
export function droppedPhotos(oldData, newData) {
  const keep = new Set(photoIds(newData?.photos))
  return [...new Set(photoIds(oldData?.photos))].filter((id) => !keep.has(id))
}

// фото немає в жодному (не видаленому) товарі
const UNUSED = `NOT EXISTS (SELECT 1 FROM records r WHERE r.collection = 'products' AND NOT r.deleted AND r.data->'photos' ? ('ph:' || photos.id))`

/** У тій самій транзакції, що й зміна товару: фото без жодного товару — стерти одразу. */
export async function dropUnused(client, ids) {
  if (!ids.length) return
  await client.query(`DELETE FROM photos WHERE id = ANY($1) AND ${UNUSED}`, [ids])
}

/**
 * Більше 8 фото в товарі — ні. Старий товар, у якому їх уже більше (до 2026-12-09), лишається як є: додати не можна,
 * прибрати — можна.
 */
export function checkPhotoCount(old, data) {
  const count = Array.isArray(data?.photos) ? data.photos.length : 0
  const before = Array.isArray(old?.photos) ? old.photos.length : 0
  if (count > PRODUCT_PHOTOS_MAX && count > before) {
    // FORBIDDEN — пристрій отримає товар, як він є на сервері, і покаже відмову (server/sync.js)
    throw new ApiError(403, `У товарі може бути до ${PRODUCT_PHOTOS_MAX} фото`, { code: 'FORBIDDEN' })
  }
}

/** Фото знову в товарі — позначку знімаємо. */
export async function markUsed(client, ids) {
  if (!ids.length) return
  await client.query('UPDATE photos SET unused_since = NULL WHERE id = ANY($1) AND unused_since IS NOT NULL', [ids])
}

const UNUSED_HOURS = 1 // прибрали з товару чи видалили товар
const ORPHAN_HOURS = 24 // завантажене, але так і не додане до товару

/** Стерти фото, яких немає в жодному товарі (і ще раз перевірити, що немає). → скільки стерто */
export async function sweepPhotos({ unusedHours = UNUSED_HOURS, orphanHours = ORPHAN_HOURS } = {}) {
  const { rowCount } = await pool.query(
    `DELETE FROM photos
      WHERE (unused_since < now() - make_interval(hours => $1)
             OR (unused_since IS NULL AND created_at < now() - make_interval(hours => $2)))
        AND ${UNUSED}`,
    [unusedHours, orphanHours]
  )
  return rowCount
}

export function startPhotoSweep() {
  const run = () =>
    sweepPhotos()
      .then((count) => count && console.log(`Фото: стерто ${count} непотрібних`))
      .catch((err) => console.error('Фото: не вдалося прибрати непотрібні', err))
  setTimeout(run, 60 * 1000).unref?.()
  setInterval(run, 15 * 60 * 1000).unref?.()
}
