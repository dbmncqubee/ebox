/**
 * Перевірка фото товарів на ЦЬОМУ комп’ютері (PGlite у пам’яті, Railway не зачіпається):
 * збереження, видалення товару → фото позначене непотрібним → стирається; фото в іншому товарі — лишається;
 * прибрали фото з товару — так само; фото знову в товарі — позначка знімається.
 * Запуск: node scripts/photos-selftest-local.mjs
 */
import { PGlite } from '@electric-sql/pglite'
import { PGLiteSocketServer } from '@electric-sql/pglite-socket'

const PORT = 55437
const db = await PGlite.create()
const server = new PGLiteSocketServer({ db, port: PORT, host: '127.0.0.1', maxConnections: 30 })
await server.start()
process.env.DATABASE_URL = `postgres://postgres:postgres@127.0.0.1:${PORT}/postgres`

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

await pool.end()
await server.stop()
await db.close()
console.log(failed ? `\n${failed} перевірок НЕ пройдено` : '\nУсі перевірки фото пройдено')
process.exit(failed ? 1 : 0)
