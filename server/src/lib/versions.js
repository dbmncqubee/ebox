// Версії таблиць: будь-який запис (insert / update / delete) у таблицю через knex — і з маршрутів, і з імпорту, і з
// обміну з майданчиками — збільшує її версію. Так кеші (пошук, підсумки вигрузки) знають, що дані змінились, і нічого
// не треба не забути скинути вручну. Запис у транзакції збільшує версію одразу й ще раз на COMMIT / ROLLBACK: між ними
// хтось міг прочитати й закешувати старе.
import { db } from "../db.js";

const versions = new Map();
const dirty = new Map();                 // id транзакції → Set(таблиці, у які вона писала)
const WRITE = /^\s*(?:insert\s+into|update|delete\s+from)\s+[`"]?(\w+)[`"]?/i;
const bump = (table) => versions.set(table, (versions.get(table) || 0) + 1);

db.on("query", (q) => {
  const sql = q.sql || "";
  const m = WRITE.exec(sql);
  if (m) {
    bump(m[1]);
    if (q.__knexTxId) { if (!dirty.has(q.__knexTxId)) dirty.set(q.__knexTxId, new Set()); dirty.get(q.__knexTxId).add(m[1]); }
  } else if (q.__knexTxId && dirty.has(q.__knexTxId) && /^\s*(commit|rollback)/i.test(sql)) {
    for (const table of dirty.get(q.__knexTxId)) bump(table);
    dirty.delete(q.__knexTxId);
  }
});

// Відбиток версій кількох таблиць: змінився — дані в якійсь із них змінились
export const version = (...tables) => tables.map((t) => versions.get(t) || 0).join(".");
