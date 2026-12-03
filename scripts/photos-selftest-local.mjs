/**
 * Перевірка фото товарів на ЦЬОМУ комп’ютері (PGlite у пам’яті, Railway не зачіпається):
 * збереження, видалення товару → фото позначене непотрібним → стирається; фото в іншому товарі — лишається;
 * прибрали фото з товару — так само; фото знову в товарі — позначка знімається.
 * Переїзд (2026-12-03): фото, якого на сервері немає, а в товарі є, — береться зі «старого сервера» (тут — підставний, на
 * цьому ж комп’ютері) лише якщо це справді воно (sha256 = id); «яких фото немає» — для пристроїв, що відправлять їх знову.
 * Запуск: node scripts/photos-selftest-local.mjs
 */
import { PGlite } from '@electric-sql/pglite'
import { PGLiteSocketServer } from '@electric-sql/pglite-socket'
import { createHash } from 'node:crypto'
import http from 'node:http'

const PORT = 55437
const db = await PGlite.create()
const server = new PGLiteSocketServer({ db, port: PORT, host: '127.0.0.1', maxConnections: 30 })
await server.start()
process.env.DATABASE_URL = `postgres://postgres:postgres@127.0.0.1:${PORT}/postgres`
// «старий сервер» для перевірки переїзду — підставний, на цьому комп’ютері
const OLD_PORT = 55438
const oldPhotos = new Map() // id → байти
let oldAsked = 0
const oldServer = http.createServer((req, res) => {
  oldAsked++
  const bytes = oldPhotos.get(req.url.split('/').pop())
  if (!bytes || !req.headers['x-ebox-photo-pull']) return res.writeHead(404).end('немає')
  res.writeHead(200, { 'Content-Type': 'image/jpeg' }).end(bytes)
})
await new Promise((resolve) => oldServer.listen(OLD_PORT, '127.0.0.1', resolve))
process.env.PHOTO_SOURCE = `http://127.0.0.1:${OLD_PORT}/`

const { migrate, pool } = await import('../server/db.js')
const auth = await import('../server/auth.js')
const sync = await import('../server/sync.js')
const photos = await import('../server/photos.js')
await migrate()

let failed = 0
const check = (name, ok) => {
  if (!ok) failed++
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}`)
}

const reg = await auth.register({ lastName: 'Тест', firstName: 'Фото', email: `ph${Date.now()}@t.test`, password: 'Test12345!' })
const who = { user: reg.user }
const nid = 'n' + Date.now()
const jpg = (text) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from('ebox-test-photo-' + text)])
const a = (await photos.savePhoto(who, jpg('a'))).id
const b = (await photos.savePhoto(who, jpg('b'))).id
const c = (await photos.savePhoto(who, jpg('c'))).id
const state = async (id) => (await pool.query('SELECT unused_since FROM photos WHERE id = $1', [id])).rows[0]
let op = 0
const put = (id, refs) => ({ opId: `o${op++}`, type: 'put', collection: 'products', id, data: { id, networkId: nid, name: id, photos: refs.map((r) => 'ph:' + r) } })
const del = (id) => ({ opId: `o${op++}`, type: 'delete', collection: 'products', id })

await sync.push(who, { ops: [{ opId: `o${op++}`, type: 'put', collection: 'networks', id: nid, data: { id: nid, ownerId: reg.user.id, memberIds: [], name: 'М', stores: [], warehouses: [] } }] })
let r = await sync.push(who, { ops: [put('p1', [a, b]), put('p2', [b])] })
check('товари з фото збережено', r.applied.length === 2)
check('фото в товарах — не позначені', !(await state(a)).unused_since && !(await state(b)).unused_since)

r = await sync.push(who, { ops: [del('p1')] })
check('видалили товар → фото A позначене непотрібним', Boolean((await state(a)).unused_since))
check('фото B ще в іншому товарі → не позначене', !(await state(b)).unused_since)

r = await sync.push(who, { ops: [put('p2', [])] })
check('прибрали фото з товару → B позначене', Boolean((await state(b)).unused_since))

r = await sync.push(who, { ops: [put('p3', [b])] })
check('B знову в товарі → позначку знято', !(await state(b)).unused_since)

check('за 7 днів не стирається одразу', (await photos.sweepPhotos(7)) === 0 && Boolean(await state(a)))
await pool.query("UPDATE photos SET unused_since = now() - interval '8 days' WHERE id = $1", [a])
await pool.query("UPDATE photos SET created_at = now() - interval '8 days' WHERE id IN ($1, $2)", [b, c])
const swept = await photos.sweepPhotos(7)
check('через 7 днів: A (товар видалено) і C (не в жодному товарі) стерто', swept === 2 && !(await state(a)) && !(await state(c)))
check('B у товарі — лишилося, хоч і старе', Boolean(await state(b)))

// ---------- переїзд: фото зі старого сервера ----------
const sha = (buf) => createHash('sha256').update(buf).digest('hex')
const [d, e, f, g] = ['d', 'e', 'f', 'g'].map((t) => jpg('old-' + t))
const [dId, eId, fId, gId] = [d, e, f, g].map(sha)
oldPhotos.set(dId, d) // є на старому сервері
oldPhotos.set(eId, e)
oldPhotos.set(gId, jpg('зовсім інше фото')) // під цим id старий сервер віддає НЕ те фото
await sync.push(who, { ops: [put('p4', [dId, fId, gId]), put('p5', [eId])] })
check('фото лише в товарі (на сервері немає) — у списку «немає»', (await photos.missingPhotos({ ids: [b, dId, eId, 'не-id'] })).missing.join() === [dId, eId].join())

// відповідь, як у server/api.js
const ask = async (id, headers = {}) => {
  const out = { status: 0, bytes: null }
  await photos.sendPhoto({ headers }, { writeHead: (status) => (out.status = status), end: (bytes) => (out.bytes = bytes) }, id, {})
  return out
}
oldAsked = 0
let got = await ask(eId, { 'x-ebox-photo-pull': '1' })
check('запит «по фото» від іншого сервера далі не передаємо (два сервери не питають один одного по колу)', got.status === 404 && oldAsked === 0)
got = await ask(sha(jpg('ніде немає')))
check('фото, якого немає в жодному товарі, на старому сервері не шукаємо', got.status === 404 && oldAsked === 0)
got = await ask(eId)
check('фото з товару, якого тут немає, — зі старого сервера, і одразу збережене', got.status === 200 && Buffer.compare(got.bytes, e) === 0 && Boolean(await state(eId)))
oldAsked = 0
got = await ask(eId)
check('удруге — уже звідси, старий сервер не питаємо', got.status === 200 && oldAsked === 0)

const restored = await photos.restorePhotos()
check('після запуску: усе, чого бракує, — зі старого сервера (D є; F немає ніде; G — не те фото)', restored.lost === 3 && restored.found === 1 && Boolean(await state(dId)))
check('не те фото під чужим id не зберігається', !(await state(gId)) && !(await state(fId)))
oldAsked = 0
await photos.restorePhotos()
check('чого на старому сервері немає — 6 годин не питаємо знову', oldAsked === 0)
check('повернуті фото — у товарах, тож не позначені непотрібними', !(await state(dId)).unused_since && !(await state(eId)).unused_since)
check('після повернення в списку «немає» лише справді загублені', (await photos.missingPhotos({ ids: [dId, eId, fId] })).missing.join() === fId)

// з резервної копії (ключ адміністратора; scripts/restore-photos.cjs)
const back = await photos.restorePhoto(f)
check('фото з резервної копії, яке є в товарі, — збережено під своїм id', back.id === fId && back.saved && Boolean(await state(fId)))
check('те саме вдруге — нічого не дублюється', (await photos.restorePhoto(f)).saved === false)
check('фото, якого немає в жодному товарі, сервер не бере', await photos.restorePhoto(jpg('чуже')).then(() => false, (err) => err.code === 'PHOTO_UNUSED'))
await new Promise((resolve) => oldServer.close(resolve))

await pool.end()
await server.stop()
await db.close()
console.log(failed ? `\n${failed} перевірок НЕ пройдено` : '\nУсі перевірки фото пройдено')
process.exit(failed ? 1 : 0)
