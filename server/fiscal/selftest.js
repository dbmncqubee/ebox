/**
 * Перевірка підпису КЕП НА СЕРВЕРІ на справжній ДПС (NETWORKS-PLAN.md, етап 0) — лише читання:
 *   1) ключ організації з kep_orgs (розшифровка в пам'яті) і власник ключа;
 *   2) команда Objects, підписана сервером → ДПС приймає підпис і віддає ГО з касами;
 *   3) підпис із позначкою часу (CAdES-T, як для онлайн документів) → перевірка позначки часу.
 * У ДПС нічого не реєструє; ключа, пароля й відповідей ДПС у звіті немає — лише короткі підсумки.
 */
import { pool } from '../db.js'
import { loadKepForSigning } from '../kep.js'
import { inspectKey, materialFromStored, signData, verifySigned, warmupSigner } from './signer.js'

const DPS = process.env.DPS_FS_URL || 'https://fs.tax.gov.ua:8643/fs/cmd'

export async function runSignSelftest({ email = null } = {}) {
  const lines = []
  const step = (text) => lines.push(`✓ ${text}`)
  try {
    const { rows } = email
      ? await pool.query('SELECT k.user_id FROM kep_orgs k JOIN users u ON u.id = k.user_id WHERE lower(u.email) = lower($1)', [email])
      : await pool.query('SELECT user_id FROM kep_orgs ORDER BY updated_at DESC LIMIT 1')
    if (!rows[0]) throw new Error('На сервері немає збереженого ключа КЕП')
    const stored = await loadKepForSigning(rows[0].user_id)
    const material = materialFromStored(stored.material)

    let t = Date.now()
    await warmupSigner()
    step(`бібліотека ІІТ у потоці: ${Date.now() - t} мс`)

    const owner = await inspectKey(material)
    step(`ключ відкрито: ${owner.owner} · ${owner.issuer}`)

    t = Date.now()
    const signed = await signData(material, new TextEncoder().encode(JSON.stringify({ Command: 'Objects' })))
    step(`команда Objects підписана: ${signed.length} байт, ${Date.now() - t} мс`)
    const response = await fetch(DPS, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: signed, signal: AbortSignal.timeout(30_000) })
    const text = await response.text()
    if (!response.ok) throw new Error(`ДПС відхилила підпис сервера (${response.status}): ${text.slice(0, 300)}`)
    const objects = JSON.parse(text).TaxObjects ?? []
    step(`ДПС прийняла підпис сервера: ГО ${objects.length}, ПРРО ${objects.reduce((n, o) => n + (o.TransactionsRegistrars?.length ?? 0), 0)}`)

    t = Date.now()
    const stamped = await signData(material, new TextEncoder().encode('EBox server CAdES-T selftest'), { timestamp: true, issuer: stored.info?.issuer })
    step(`підпис із позначкою часу (TSP центру КЕП): ${stamped.length} байт, ${Date.now() - t} мс`)
    const check = await verifySigned(stamped)
    // CAdES-T: атрибут id-aa-signatureTimeStampToken (1.2.840.113549.1.9.16.2.14) є, а позначки часу
    // вмісту id-aa-ets-contentTimestamp (…2.20) немає — її ДПС відхиляє
    const has = (oidTail) => Buffer.from(stamped).includes(Buffer.from([0x06, 0x0b, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x09, 0x10, 0x02, oidTail]))
    if (!has(0x0e)) throw new Error('У підписі немає позначки часу підпису')
    if (has(0x14)) throw new Error('У підписі є позначка часу вмісту — ДПС таке відхиляє')
    step(`перевірка підпису: ${check.signer}; позначка часу підпису є, позначки часу вмісту немає`)
    lines.push('ГОТОВО: сервер підписує так, як потрібно ДПС')
    return { ok: true, lines }
  } catch (error) {
    lines.push(`✗ ${error?.message ?? error}`)
    return { ok: false, lines }
  }
}
