// База даних: MySQL на сервері, SQLite для розробки. Таблиці створюються самі під час запуску.
// Дата й час зберігаються рядком UTC «YYYY-MM-DD HH:MM:SS.mmm» (у MySQL — DATETIME(3)): однаково в обох базах,
// а порівняння рядків = порівняння часу.
import fs from "node:fs";
import path from "node:path";
import knexLib from "knex";
import { createRequire } from "node:module";
import { config } from "./config.js";

const isMysql = /^mysql/.test(config.DATABASE_URL);

function mysqlConnection(url) {
  const u = new URL(url.replace(/^mysql\+\w+:/, "mysql:"));
  return {
    host: u.hostname, port: Number(u.port || 3306),
    user: decodeURIComponent(u.username), password: decodeURIComponent(u.password),
    database: decodeURIComponent(u.pathname.replace(/^\//, "")),
    charset: "utf8mb4", timezone: "Z", dateStrings: true, supportBigNumbers: true, bigNumberStrings: true,
  };
}

if (!isMysql) {
  fs.mkdirSync(config.STORAGE_DIR, { recursive: true });
  // SQLite — лише для розробки (пакет better-sqlite3 необов'язковий); на сервері потрібна MySQL
  try { createRequire(import.meta.url).resolve("better-sqlite3"); }
  catch { console.error("Не задано DATABASE_URL (MySQL), а SQLite для розробки не встановлено (npm install better-sqlite3)."); process.exit(1); }
}

export const db = knexLib(isMysql ? {
  client: "mysql2",
  connection: mysqlConnection(config.DATABASE_URL),
  // хостинги закривають з'єднання, що простоюють: пул сам перевіряє й відкриває нові
  pool: { min: 0, max: 10, idleTimeoutMillis: 60000 },
} : {
  client: "better-sqlite3",
  connection: { filename: path.join(config.STORAGE_DIR, "app.db") },
  useNullAsDefault: true,
  pool: { afterCreate: (conn, done) => { conn.pragma("journal_mode = WAL"); conn.pragma("foreign_keys = ON"); done(); } },
});

// --- час ---
export function nowSql(d = new Date()) {
  return d.toISOString().replace("T", " ").replace("Z", "");
}
export function parseSql(s) {
  if (!s) return null;
  if (s instanceof Date) return s;
  return new Date(String(s).replace(" ", "T") + (/[zZ]|[+-]\d\d:?\d\d$/.test(String(s)) ? "" : "Z"));
}

// --- схема й оновлення бази: db/schema.js (таблиці), db/migrate.js (запуск) ---
export { migrate } from "./db/migrate.js";

// Невеликі помічники
export const bool = (v) => v === true || v === 1 || v === "1";
export async function insert(trx, table, row) {
  const res = await trx(table).insert(row);
  return Array.isArray(res) ? Number(res[0]) : Number(res);
}
