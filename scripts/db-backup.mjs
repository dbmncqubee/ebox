/**
 * Повна копія бази EBox (усі таблиці й лічильник змін) у папку — без pg_dump, через бібліотеку pg.
 * Знімок узгоджений: усе читається в одній транзакції REPEATABLE READ (продажі під час копіювання не розірвуть дані).
 *
 *   DATABASE_URL=… node scripts/db-backup.mjs <папка>
 *
 * У папці: manifest.json (версія сервера, таблиці, стовпці й типи, кількість рядків, sha256 файлів, значення лічильників)
 * і <таблиця>.jsonl.gz — рядок JSON на запис (bytea — { "$b64": … }). Перевірка відновлення — scripts/db-restore-check.mjs.
 * Адресу бази НЕ друкує й не пише у файли.
 */
import { createHash } from 'node:crypto'
import { createWriteStream, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { createGzip } from 'node:zlib'
import pg from 'pg'

const url = process.env.DATABASE_URL
const out = process.argv[2]
if (!url || !out) {
  console.error('Потрібно: DATABASE_URL у змінних і папка для копії аргументом')
  process.exit(2)
}
mkdirSync(out, { recursive: true })

const local = /localhost|127\.0\.0\.1/.test(url)
const client = new pg.Client({ connectionString: url, ssl: local ? false : { rejectUnauthorized: false }, statement_timeout: 0 })
await client.connect()
const started = Date.now()

const toJson = (row) => {
  const o = {}
  for (const [k, v] of Object.entries(row)) o[k] = Buffer.isBuffer(v) ? { $b64: v.toString('base64') } : v instanceof Date ? v.toISOString() : v
  return JSON.stringify(o)
}

function writeLines(file) {
  const gz = createGzip({ level: 6 })
  const stream = createWriteStream(file)
  gz.pipe(stream)
  return {
    write: (line) => new Promise((resolve) => (gz.write(line + '\n') ? resolve() : gz.once('drain', resolve))),
    end: () => new Promise((resolve, reject) => {
      stream.on('finish', resolve).on('error', reject)
      gz.end()
    }),
  }
}

try {
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY')
  const version = (await client.query('SHOW server_version')).rows[0].server_version
  const tables = (await client.query("SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY table_name")).rows.map((r) => r.table_name)
  const sequences = {}
  for (const { sequencename } of (await client.query("SELECT sequencename FROM pg_sequences WHERE schemaname = 'public'")).rows) {
    sequences[sequencename] = Number((await client.query(`SELECT last_value FROM "${sequencename}"`)).rows[0].last_value)
  }
  const manifest = { createdAt: new Date().toISOString(), server: version, sequences, tables: {} }
  for (const table of tables) {
    const columns = (
      await client.query(
        "SELECT column_name AS name, data_type AS type, udt_name AS udt, is_nullable = 'YES' AS nullable FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1 ORDER BY ordinal_position",
        [table]
      )
    ).rows
    const file = `${table}.jsonl.gz`
    const w = writeLines(path.join(out, file))
    await client.query(`DECLARE c NO SCROLL CURSOR FOR SELECT * FROM "${table}"`)
    let rows = 0
    for (;;) {
      const batch = (await client.query('FETCH 500 FROM c')).rows
      if (!batch.length) break
      for (const row of batch) await w.write(toJson(row))
      rows += batch.length
    }
    await client.query('CLOSE c')
    await w.end()
    const sha256 = createHash('sha256').update(readFileSync(path.join(out, file))).digest('hex')
    manifest.tables[table] = { file, rows, columns, sha256 }
    console.log(`${table}: ${rows}`)
  }
  await client.query('COMMIT')
  writeFileSync(path.join(out, 'manifest.json'), JSON.stringify(manifest, null, 2))
  console.log(`Готово за ${Math.round((Date.now() - started) / 1000)} с: ${tables.length} таблиць, сервер ${version}`)
} catch (err) {
  console.error('Помилка копії:', err.message)
  process.exitCode = 1
} finally {
  await client.end()
}
