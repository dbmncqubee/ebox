// Перевірка підпису КЕП НА СЕРВЕРІ (каса на сервері, NETWORKS-PLAN.md, етап 0) — на справжній ДПС, лише читання.
// На сервері з базою (DATABASE_URL, KEP_SECRET): node scripts/server-sign-selftest.mjs [email]
import { pool } from '../server/db.js'
import { runSignSelftest } from '../server/fiscal/selftest.js'

const result = await runSignSelftest({ email: process.argv[2] || null })
for (const line of result.lines) console.log(line)
await pool?.end().catch(() => {})
process.exit(result.ok ? 0 : 1)
