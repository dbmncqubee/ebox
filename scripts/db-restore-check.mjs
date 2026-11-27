/**
 * Перевірка копії бази (scripts/db-backup.mjs): відновлює її в PostgreSQL у пам’яті (PGlite, нічого не зачіпає) зі схемою
 * самої програми (server/db.js → migrate), таблиці, яких у схемі вже немає, — за описом із копії; потім звіряє кількість
 * рядків і sha256 файлів, лічильник змін і читає дані так, як їх читає сервер (мережі, товари, залишки, фото).
 *
 *   node scripts/db-restore-check.mjs <папка копії>
 */
import { createHash } from 'node:crypto'
import { createReadStream, readFileSync } from 'node:fs'
import path from 'node:path'
import readline from 'node:readline'
import { createGunzip } from 'node:zlib'
import { PGlite } from '@electric-sql/pglite'
import { PGLiteSocketServer } from '@electric-sql/pglite-socket'

const dir = process.argv[2]
if (!dir) {
  console.error('Вкажіть папку копії')
  process.exit(2)
}
const manifest = JSON.parse(readFileSync(path.join(dir, 'manifest.json'), 'utf8'))
let failed = 0
const check = (name, ok, extra = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${extra ? ' — ' + extra : ''}`)
}

const db = await PGlite.create()
const PORT = 55471
const sockets = new PGLiteSocketServer({ db, port: PORT, host: '127.0.0.1', maxConnections: 4 })
await sockets.start()
process.env.DATABASE_URL = `postgres://postgres:postgres@127.0.0.1:${PORT}/postgres`
const { migrate, pool: appPool } = await import('../server/db.js')
await migrate()
// одне з’єднання на все відновлення; зовнішні ключі — вимкнено на час завантаження (порядок таблиць довільний, як у pg_restore)
const pool = await appPool.connect()
await pool.query("SET session_replication_role = 'replica'")

const typeOf = (c) => (c.type === 'ARRAY' ? `${c.udt.replace(/^_/, '')}[]` : c.type === 'USER-DEFINED' ? 'text' : c.type)

try {
  for (const [table, info] of Object.entries(manifest.tables)) {
    const sha = createHash('sha256').update(readFileSync(path.join(dir, info.file))).digest('hex')
    check(`${table}: файл цілий`, sha === info.sha256)
    const exists = (await pool.query("SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = $1", [table])).rows.length
    if (!exists) {
      await pool.query(`CREATE TABLE "${table}" (${info.columns.map((c) => `"${c.name}" ${typeOf(c)}`).join(', ')})`)
      console.log(`     (таблиці «${table}» немає в схемі програми — створено за копією)`)
    }
    const cols = info.columns.map((c) => c.name)
    const json = new Set(info.columns.filter((c) => c.type === 'json' || c.type === 'jsonb').map((c) => c.name))
    const conv = (row) =>
      cols.map((k) => {
        const v = row[k]
        if (v && typeof v === 'object' && typeof v.$b64 === 'string') return Buffer.from(v.$b64, 'base64')
        if (json.has(k) && v != null) return JSON.stringify(v)
        return v
      })
    let batch = []
    let n = 0
    const flush = async () => {
      if (!batch.length) return
      const params = []
      const values = batch.map((r) => `(${conv(r).map((v) => (params.push(v), `$${params.length}`)).join(', ')})`)
      await pool.query(`INSERT INTO "${table}" (${cols.map((c) => `"${c}"`).join(', ')}) VALUES ${values.join(', ')}`, params)
      n += batch.length
      batch = []
    }
    const lines = readline.createInterface({ input: createReadStream(path.join(dir, info.file)).pipe(createGunzip()), crlfDelay: Infinity })
    for await (const line of lines) {
      if (!line) continue
      batch.push(JSON.parse(line))
      if (batch.length >= (table === 'photos' || table === 'desktop_chunks' ? 5 : 200)) await flush()
    }
    await flush()
    const count = Number((await pool.query(`SELECT count(*) AS c FROM "${table}"`)).rows[0].c)
    check(`${table}: відновлено рядків ${count}`, count === info.rows && n === info.rows, count === info.rows ? '' : `у копії ${info.rows}`)
  }
  for (const [name, value] of Object.entries(manifest.sequences)) {
    await pool.query('SELECT setval($1, $2)', [name, Math.max(1, value)])
    const now = Number((await pool.query(`SELECT last_value FROM "${name}"`)).rows[0].last_value)
    check(`лічильник ${name} = ${value}`, now === Math.max(1, value))
  }
  // дані читаються так, як їх читає сервер
  const nets = (await pool.query("SELECT data FROM records WHERE collection = 'networks' AND NOT deleted")).rows
  const products = Number((await pool.query("SELECT count(*) AS c FROM records WHERE collection = 'products' AND NOT deleted")).rows[0].c)
  const stock = Number((await pool.query('SELECT count(*) AS c FROM stock')).rows[0].c)
  const photoBytes = Number((await pool.query('SELECT COALESCE(sum(length(bytes)), 0) AS b FROM photos')).rows[0].b)
  check(`мережі читаються (${nets.length}), у кожної є назва`, nets.every((r) => typeof r.data?.name === 'string'))
  console.log(`     товарів ${products}, рядків залишків ${stock}, фото ${(photoBytes / 1048576).toFixed(1)} МБ`)
  const bad = Number((await pool.query("SELECT count(*) AS c FROM photos WHERE encode(sha256(bytes), 'hex') <> id")).rows[0].c)
  check('фото: вміст збігається з id (sha256)', bad === 0, bad ? `пошкоджених ${bad}` : '')
} catch (err) {
  failed++
  console.error('Помилка відновлення:', err.message)
}
pool.release()
await appPool.end()
await sockets.stop()
await db.close()
console.log(failed ? `\n${failed} перевірок не пройшло` : `\nКопія від ${manifest.createdAt} відновлюється повністю`)
process.exit(failed ? 1 : 0)
