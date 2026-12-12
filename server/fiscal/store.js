/**
 * Сховище каси на сервері: стан кас (нумерація, офлайн сесія) і офлайн документи (до передачі в ДПС).
 * Postgres (таблиці fiscal_registers, fiscal_docs — server/db.js) з кешем стану в пам'яті, або лише
 * пам'ять (createMemoryStore — для перевірок без бази).
 *
 * Інтерфейс: loadState(id) → стан | null; saveState(id, fiscal, state); putDoc(record); getDoc(key);
 * deleteDocs(keys); listStates() → [{ registrarId, state }] (для фонової передачі офлайн документів); hasLocal(id, localNum) —
 * офлайн документ з цим локальним номером ще чекає передачі (server/cash-pending.js).
 */
import { pool } from '../db.js'

export function createMemoryStore() {
  const states = new Map()
  const docs = new Map()
  return {
    async loadState(id) {
      return states.has(id) ? structuredClone(states.get(id)) : null
    },
    async saveState(id, _fiscal, state) {
      states.set(id, structuredClone(state))
    },
    async putDoc(record) {
      docs.set(record.key, { ...record, bytes: new Uint8Array(record.bytes) })
    },
    async getDoc(key) {
      return docs.get(key) ?? null
    },
    async deleteDocs(keys) {
      keys.forEach((key) => docs.delete(key))
    },
    async hasLocal(id, localNum) {
      return [...docs.values()].some((d) => d.registrarId === id && Number(d.localNum) === Number(localNum))
    },
    async listStates() {
      return [...states].map(([registrarId, state]) => ({ registrarId, state: structuredClone(state) }))
    },
  }
}

export function createPgStore() {
  const cache = new Map() // registrarId → стан (усі зміни йдуть через цей процес, у черзі каси)
  return {
    async loadState(id) {
      if (cache.has(id)) return structuredClone(cache.get(id))
      const { rows } = await pool.query('SELECT state FROM fiscal_registers WHERE registrar_id = $1', [id])
      const state = rows[0]?.state ?? null
      if (state) cache.set(id, state)
      return state ? structuredClone(state) : null
    },
    async saveState(id, fiscal, state) {
      await pool.query(
        `INSERT INTO fiscal_registers (registrar_id, fiscal, state, updated_at) VALUES ($1, $2, $3, now())
         ON CONFLICT (registrar_id) DO UPDATE SET fiscal = EXCLUDED.fiscal, state = EXCLUDED.state, updated_at = now()`,
        [id, String(fiscal ?? ''), state]
      )
      cache.set(id, structuredClone(state))
    },
    async putDoc(record) {
      await pool.query(
        `INSERT INTO fiscal_docs (key, registrar_id, session_id, n, local_num, kind, bytes, xml)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         ON CONFLICT (key) DO UPDATE SET bytes = EXCLUDED.bytes, xml = EXCLUDED.xml`,
        [record.key, record.registrarId, String(record.sessionId), record.n, record.localNum, record.kind, Buffer.from(record.bytes), record.xml ?? null]
      )
    },
    async getDoc(key) {
      const { rows } = await pool.query('SELECT * FROM fiscal_docs WHERE key = $1', [key])
      const r = rows[0]
      if (!r) return null
      return { key: r.key, registrarId: r.registrar_id, sessionId: r.session_id, n: r.n, localNum: r.local_num, kind: r.kind, bytes: new Uint8Array(r.bytes), xml: r.xml }
    },
    async deleteDocs(keys) {
      if (keys.length) await pool.query('DELETE FROM fiscal_docs WHERE key = ANY($1)', [keys])
    },
    async hasLocal(id, localNum) {
      const { rows } = await pool.query('SELECT 1 FROM fiscal_docs WHERE registrar_id = $1 AND local_num = $2 LIMIT 1', [id, Number(localNum)])
      return rows.length > 0
    },
    async listStates() {
      const { rows } = await pool.query("SELECT registrar_id, state FROM fiscal_registers WHERE state->'offline' IS NOT NULL AND state->>'offline' <> 'null'")
      return rows.map((r) => ({ registrarId: r.registrar_id, state: r.state }))
    },
  }
}
