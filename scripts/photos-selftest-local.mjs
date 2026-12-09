/**
 * Перевірка фото товарів на ЦЬОМУ комп’ютері (PGlite у пам’яті, Railway не зачіпається):
 * збереження, видалення товару → фото позначене непотрібним → стирається; фото в іншому товарі — лишається;
 * прибрали фото з товару — так само; фото знову в товарі — позначка знімається.
 * Фото, якого на сервері немає, а в товарі є, — у списку «немає» (пристрої відправлять його знову); з резервної копії —
 * лише те, що є в товарі. Прибирання службових таблиць (server/housekeeping.js).
 * Запуск: node scripts/photos-selftest-local.mjs
 */
import { PGlite } from '@electric-sql/pglite'
import { PGLiteSocketServer } from '@electric-sql/pglite-socket'
import { createHash } from 'node:crypto'

const PORT = 55437
const db = await PGlite.create()
const server = new PGLiteSocketServer({ db, port: PORT, host: '127.0.0.1', maxConnections: 30 })
await server.start()
process.env.DATABASE_URL = `postgres://postgres:postgres@127.0.0.1:${PORT}/postgres`

const { migrate, pool } = await import('../server/db.js')
const auth = await import('../server/auth.js')
// реєстрація тепер чекає код з пошти: локально (MAIL_DEV_ECHO) код приходить у відповіді — одразу підтверджуємо
process.env.MAIL_DEV_ECHO = '1'
const emailAuth = await import('../server/email-auth.js')
const signup = async (body) => {
  const challenge = await auth.register(body)
  return emailAuth.verifyCode({ ticket: challenge.ticket, code: challenge.devCode })
}
const sync = await import('../server/sync.js')
const { housekeep } = await import('../server/housekeeping.js')
const photos = await import('../server/photos.js')
await migrate()

let failed = 0
const check = (name, ok) => {
  if (!ok) failed++
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}`)
}

const reg = await signup({ lastName: 'Тест', firstName: 'Фото', email: `ph${Date.now()}@t.test`, password: 'Test12345!' })
const who = { user: reg.user }
const nid = 'n' + Date.now()
const jpg = (text) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from('ebox-test-photo-' + text)])
const a = (await photos.savePhoto(who, jpg('a'))).id
const b = (await photos.savePhoto(who, jpg('b'))).id
const c = (await photos.savePhoto(who, jpg('c'))).id
// на сервері — лише стиснені: WebP чи JPEG до 400 КБ (EBox сам робить WebP до 800px); PNG / GIF / завеликий — ні
const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('png-test-bytes')])
const webp = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBPVP8 test')])
const refused = (buf) => photos.savePhoto(who, buf).then(() => null, (err) => err.status)
check('PNG не приймається (415): спершу стиснути в EBox', (await refused(png)) === 415)
check('GIF не приймається (415)', (await refused(Buffer.from('GIF89a-test-bytes'))) === 415)
check('JPEG більше 400 КБ не приймається (413)', (await refused(Buffer.concat([jpg('big'), Buffer.alloc(400 * 1024)]))) === 413)
check('WebP приймається', /^[0-9a-f]{64}$/.test((await photos.savePhoto(who, webp)).id))
await pool.query('DELETE FROM photos WHERE mime = $1', ['image/webp'])
const state = async (id) => (await pool.query('SELECT unused_since FROM photos WHERE id = $1', [id])).rows[0]
let op = 0
const put = (id, refs) => ({ opId: `o${op++}`, type: 'put', collection: 'products', id, data: { id, networkId: nid, name: id, photos: refs.map((r) => 'ph:' + r) } })
const del = (id) => ({ opId: `o${op++}`, type: 'delete', collection: 'products', id })

await sync.push(who, { ops: [{ opId: `o${op++}`, type: 'put', collection: 'networks', id: nid, data: { id: nid, ownerId: reg.user.id, memberIds: [], name: 'М', stores: [], warehouses: [] } }] })
let r = await sync.push(who, { ops: [put('p1', [a, b]), put('p2', [b])] })
check('товари з фото збережено', r.applied.length === 2)
check('фото в товарах — не позначені', !(await state(a)).unused_since && !(await state(b)).unused_since)

// власник 2026-12-09: «удаленный товар сразу удалять его фото»
r = await sync.push(who, { ops: [del('p1')] })
check('видалили товар → фото A стерто одразу', !(await state(a)))
check('фото B ще в іншому товарі → лишилося', Boolean(await state(b)))
r = await sync.push(who, { ops: [put('p3', [b]), put('p2', [])] })
check('прибрали фото з товару, а воно є в іншому → лишилося', Boolean(await state(b)))
r = await sync.push(who, { ops: [put('p3', [])] })
check('прибрали з останнього товару → B стерто одразу', !(await state(b)))
await photos.savePhoto(who, jpg('b')) // B потрібне далі
r = await sync.push(who, { ops: [put('p3', [b])] })
check('C (ще не додане до товару, менше доби) — лишилося', (await photos.sweepPhotos()) === 0 && Boolean(await state(c)))
await pool.query("UPDATE photos SET created_at = now() - interval '2 days' WHERE id = $1", [b])
await pool.query("UPDATE photos SET created_at = now() - interval '25 hours' WHERE id = $1", [c])
check('через добу: C (так і не додане до товару) стерто', (await photos.sweepPhotos()) === 1 && !(await state(c)))
check('B у товарі — лишилося, хоч і старе', Boolean(await state(b)))

// до 8 фото в товарі (власник 2026-12-09); старий товар, де їх уже більше, — не ламається
const refs = (n) => Array.from({ length: n }, (_, i) => createHash('sha256').update('many-' + i).digest('hex'))
r = await sync.push(who, { ops: [put('p8', refs(8))] })
check('8 фото в товарі — так', r.applied.length === 1 && r.rejected.length === 0, r.rejected)
r = await sync.push(who, { ops: [put('p8', refs(9))] })
check('9 фото — ні (пристрій отримує товар із сервера)', r.rejected[0]?.code === 'FORBIDDEN' && r.rejected[0].record?.data?.photos?.length === 8, r.rejected)
const ten = { photos: refs(10) }
const allows = (old, next) => { try { photos.checkPhotoCount(old, { photos: next }); return true } catch { return false } }
check('старий товар з 10 фото: як є і менше — так, більше — ні', allows(ten, refs(10)) && allows(ten, refs(9)) && !allows(ten, refs(11)) && !allows(null, refs(9)))

// ---------- фото, якого на сервері немає, а в товарі є ----------
const sha = (buf) => createHash('sha256').update(buf).digest('hex')
const [d, f] = ['d', 'f'].map((t) => jpg('lost-' + t))
const [dId, fId] = [d, f].map(sha)
await sync.push(who, { ops: [put('p4', [dId, fId])] })
check('фото лише в товарі (на сервері немає) — у списку «немає»', (await photos.missingPhotos({ ids: [b, dId, 'не-id'] })).missing.join() === dId)

// відповідь, як у server/api.js
const ask = async (id) => {
  const out = { status: 0, bytes: null }
  await photos.sendPhoto({ headers: {} }, { writeHead: (status) => (out.status = status), end: (bytes) => (out.bytes = bytes) }, id, {})
  return out
}
check('фото, якого немає, — 404 одразу (без походів на інші сервери)', (await ask(dId)).status === 404)
const got = await ask(b)
check('фото, яке є, — віддається', got.status === 200 && Buffer.compare(Buffer.from(got.bytes), jpg('b')) === 0)

// з резервної копії (ключ адміністратора; scripts/restore-photos.cjs)
const back = await photos.restorePhoto(f)
check('фото з резервної копії, яке є в товарі, — збережено під своїм id', back.id === fId && back.saved && Boolean(await state(fId)))
check('те саме вдруге — нічого не дублюється', (await photos.restorePhoto(f)).saved === false)
check('фото, якого немає в жодному товарі, сервер не бере', await photos.restorePhoto(jpg('чуже')).then(() => false, (err) => err.code === 'PHOTO_UNUSED'))

// ---------- прибирання службових таблиць ----------
await pool.query("INSERT INTO ops (op_id, applied_at) VALUES ('old-op', now() - interval '91 days'), ('new-op', now() - interval '89 days')")
const inv = (id, expires, used) =>
  pool.query("INSERT INTO invites (hash, id, network_id, created_by, expires_at, used_at) VALUES ($1, $1, $2, 'x', now() + $3::interval, $4::timestamptz)", [id, nid, expires, used])
await inv('i-expired-long', '-31 days', null)
await inv('i-expired-recent', '-1 day', null)
await inv('i-active', '7 days', null)
await inv('i-used-long', '-40 days', new Date(Date.now() - 31 * 864e5).toISOString())
await inv('i-used-recent', '7 days', new Date().toISOString())
const done = await housekeep()
const left = async (table, col) => (await pool.query(`SELECT ${col} AS id FROM ${table} ORDER BY 1`)).rows.map((row) => row.id).join()
check('ops: старші за 90 днів стерто, новіші лишилися', done.ops === 1 && !(await left('ops', 'op_id')).includes('old-op') && (await left('ops', 'op_id')).includes('new-op'))
check('запрошення: прострочені >30 днів і використані >30 днів тому стерто', done.invites === 2 && (await left('invites', 'id')) === 'i-active,i-expired-recent,i-used-recent')

await pool.end()
await server.stop()
await db.close()
console.log(failed ? `\n${failed} перевірок НЕ пройдено` : '\nУсі перевірки фото пройдено')
process.exit(failed ? 1 : 0)
