/**
 * Фото товарів — окремими файлами (рішення власника 2026-11-18), а не data-URL у записі товару:
 * записи легкі, синхронізація швидка, сховище браузера не переповнюється.
 *
 *   POST /api/photos          — тіло: байти фото (JPG / PNG / WebP / GIF, до 3 МБ) → { id } (sha256 вмісту).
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
 * Видалення (рішення власника 2026-11-18): видалили товар або прибрали фото з товару — фото, якого більше немає
 * в ЖОДНОМУ товарі, позначається unused_since (server/sync.js → markUnused) і стирається з сервера через 7 днів
 * (sweepPhotos — під час запуску й кожні 6 годин). 7 днів — щоб пристрій, який був без інтернету (до 168 год), не
 * лишився з товаром без фото; знову з’явилося в товарі — позначка знімається (markUsed). Фото, завантажене, але так
 * і не додане до товару (перервали завантаження з Excel), стирається так само — через 7 днів після завантаження.
 */
import { createHash } from 'node:crypto'
import dns from 'node:dns'
import http from 'node:http'
import https from 'node:https'
import net from 'node:net'

import { ApiError } from './auth.js'
import { pool } from './db.js'

export const PHOTO_MAX = 3 * 1024 * 1024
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
  const id = createHash('sha256').update(buf).digest('hex')
  await pool.query(
    'INSERT INTO photos (id, mime, bytes, size, owner_id) VALUES ($1, $2, $3, $4, $5) ON CONFLICT (id) DO NOTHING',
    [id, mime, buf, buf.length, who.user.id]
  )
  return { id }
}

/** GET /api/photos/<id>: віддати фото (або 404). Немає тут, але є в товарі, — спершу шукаємо на старому сервері (pullPhoto). */
export async function sendPhoto(req, res, id, cors) {
  const { rows } = ID_RE.test(id) ? await pool.query('SELECT mime, bytes FROM photos WHERE id = $1', [id]) : { rows: [] }
  if (!rows[0] && ID_RE.test(id) && canPull(req) && (await inProduct(id))) {
    const pulled = await pullPhoto(id)
    if (pulled) rows.push(pulled)
  }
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

/* ---------- переїзд: фото зі старого сервера ---------- */

/*
 * Переїзд на новий сервер (2026-12-02): записи товарів переїхали, а фото лишились на старому. Товари показували порожні
 * квадрати, а пристрої без кінця питали фото, яких тут немає (власник 2026-12-03: «фото не завантажуються з сервера»).
 * Фото, якого тут немає, але воно є в товарі, беремо зі старого сервера (PHOTO_SOURCE), перевіряємо, що це саме воно
 * (sha256 вмісту = id), зберігаємо й далі віддаємо вже звідси:
 *   — одразу, коли фото вперше просять (sendPhoto);
 *   — усі разом у фоні після запуску (startPhotoRestore), щоб не залежати від того, хто що відкриє.
 * Працює лише на Railway (у розробці — тільки з PHOTO_SOURCE) і ніколи на самому старому сервері (не питає сам себе).
 * PHOTO_SOURCE='' — вимкнути: коли старий сервер видалять (до того всі його фото вже будуть тут).
 */
const OLD_SERVER = 'https://ebox-web-production.up.railway.app'
const onRailway = Object.keys(process.env).some((key) => key.startsWith('RAILWAY_'))
const PHOTO_SOURCE = (() => {
  const source = String(process.env.PHOTO_SOURCE ?? (onRailway ? OLD_SERVER : '')).trim().replace(/\/+$/, '')
  if (!source) return ''
  try {
    const host = new URL(source).host
    const self = [process.env.RAILWAY_PUBLIC_DOMAIN, process.env.RAILWAY_STATIC_URL].filter(Boolean).map((v) => String(v).replace(/^https?:\/\//, '').replace(/\/.*$/, ''))
    return self.includes(host) ? '' : source
  } catch {
    return ''
  }
})()
const PULL_HEADER = 'x-ebox-photo-pull'
const ABSENT_MS = 6 * 60 * 60 * 1000
const absent = new Map() // id → коли старий сервер сказав «немає» (6 годин не питаємо знову)
const pulling = new Map() // id → Promise: те саме фото одночасно просять кілька пристроїв — один запит до старого сервера
const noteAbsent = (id) => {
  if (absent.size > 200000) absent.clear()
  absent.set(id, Date.now())
}

/** Цей запит можна доповнити зі старого сервера? (сам запит «по фото» від іншого сервера — ні: інакше два сервери питали б один одного по колу) */
const canPull = (req) => Boolean(PHOTO_SOURCE) && !req?.headers?.[PULL_HEADER]

/** Фото є в якомусь (не видаленому) товарі? — чужі вигадані id до старого сервера не доходять. */
async function inProduct(id) {
  const { rows } = await pool.query(
    `SELECT 1 FROM records r WHERE r.collection = 'products' AND NOT r.deleted AND r.data->'photos' ? $1 LIMIT 1`,
    ['ph:' + id]
  )
  return rows.length > 0
}

/** Фото зі старого сервера → у базу → { mime, bytes } | null (немає там / не відповів / не те фото). */
function pullPhoto(id) {
  if (!PHOTO_SOURCE || !ID_RE.test(id)) return Promise.resolve(null)
  const at = absent.get(id)
  if (at && Date.now() - at < ABSENT_MS) return Promise.resolve(null)
  if (pulling.has(id)) return pulling.get(id)
  const job = (async () => {
    let response
    try {
      response = await fetch(`${PHOTO_SOURCE}/api/photos/${id}`, { headers: { [PULL_HEADER]: '1' }, signal: AbortSignal.timeout(FETCH_TIMEOUT) })
    } catch {
      return null // старий сервер не відповів — наступного разу
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => {})
      if (response.status === 404) noteAbsent(id)
      return null
    }
    let buf
    try {
      buf = Buffer.from(await response.arrayBuffer())
    } catch {
      return null
    }
    const mime = imageType(buf)
    // id фото — sha256 його вмісту: чужий чи зіпсований файл під цим id не збережеться
    if (!mime || buf.length > FETCH_MAX || createHash('sha256').update(buf).digest('hex') !== id) {
      noteAbsent(id)
      return null
    }
    await pool.query('INSERT INTO photos (id, mime, bytes, size) VALUES ($1, $2, $3, $4) ON CONFLICT (id) DO NOTHING', [id, mime, buf, buf.length])
    return { mime, bytes: buf }
  })().finally(() => pulling.delete(id))
  pulling.set(id, job)
  return job
}

// фото з товарів, яких немає в таблиці фото
const LOST = `SELECT DISTINCT substr(p.ref, 4) AS id
  FROM records r
  CROSS JOIN LATERAL jsonb_array_elements_text(CASE WHEN jsonb_typeof(r.data->'photos') = 'array' THEN r.data->'photos' ELSE '[]'::jsonb END) AS p(ref)
  WHERE r.collection = 'products' AND NOT r.deleted AND p.ref ~ '^ph:[0-9a-f]{64}$'
    AND NOT EXISTS (SELECT 1 FROM photos WHERE photos.id = substr(p.ref, 4))`

/** Після запуску: усі фото з товарів, яких тут немає, — зі старого сервера (по 4 одночасно). → { lost, found } */
export async function restorePhotos() {
  const { rows } = await pool.query(LOST)
  const queue = rows.map((row) => row.id)
  let found = 0
  const worker = async () => {
    while (queue.length) if (await pullPhoto(queue.shift())) found++
  }
  await Promise.all(Array.from({ length: 4 }, worker))
  return { lost: rows.length, found }
}

export function startPhotoRestore() {
  if (!PHOTO_SOURCE) return
  setTimeout(() => {
    restorePhotos()
      .then(({ lost, found }) => lost && console.log(`Фото: бракувало ${lost}, повернуто зі старого сервера ${found}; решту можуть відправити пристрої, на яких вони є`))
      .catch((err) => console.error('Фото: не вдалося повернути зі старого сервера', err))
  }, 20 * 1000).unref?.()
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
  absent.delete(id)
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
    const low = ip.toLowerCase()
    if (low === '::' || low === '::1') return false
    const mapped = low.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/)
    if (mapped) return isPublicAddress(mapped[1])
    if (/^(fe[89ab]|fc|fd|ff)/.test(low)) return false
    if (low.startsWith('64:ff9b:') || low.startsWith('2001:db8:')) return false
    return true
  }
  return false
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

/** У тій самій транзакції, що й зміна товару: фото без жодного товару — «не потрібне з цього часу». */
export async function markUnused(client, ids) {
  if (!ids.length) return
  await client.query(`UPDATE photos SET unused_since = now() WHERE id = ANY($1) AND unused_since IS NULL AND ${UNUSED}`, [ids])
}

/** Фото знову в товарі — позначку знімаємо. */
export async function markUsed(client, ids) {
  if (!ids.length) return
  await client.query('UPDATE photos SET unused_since = NULL WHERE id = ANY($1) AND unused_since IS NOT NULL', [ids])
}

/** Стерти фото, яких 7 днів немає в жодному товарі (і ще раз перевірити, що немає). → скільки стерто */
export async function sweepPhotos(days = 7) {
  const { rowCount } = await pool.query(
    `DELETE FROM photos WHERE COALESCE(unused_since, created_at) < now() - make_interval(days => $1) AND ${UNUSED}`,
    [days]
  )
  return rowCount
}

export function startPhotoSweep() {
  const run = () =>
    sweepPhotos()
      .then((count) => count && console.log(`Фото: стерто ${count} непотрібних`))
      .catch((err) => console.error('Фото: не вдалося прибрати непотрібні', err))
  setTimeout(run, 60 * 1000).unref?.()
  setInterval(run, 6 * 60 * 60 * 1000).unref?.()
}
