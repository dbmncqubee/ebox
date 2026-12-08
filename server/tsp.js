/**
 * Посередник бібліотеки підпису ІІТ (eu.SetXMLHTTPProxyService) — для позначки часу (TSP) на КЕП.
 * Онлайн документи ПРРО ДПС приймає лише з позначкою часу (CAdES-E-T, PRRO-DPS.md), а браузер
 * не може звертатися до серверів центрів КЕП напряму (немає CORS).
 *
 * Формат бібліотеки: POST /api/tsp?address=<адреса>&contentType=<тип>, тіло — Base64 запиту
 * (Content-Type: X-user/base64-data); відповідь — Base64 відповіді сервера, статус 200.
 * Лише адреси TSP центрів КЕП зі списку public/eusign/CAs.json — не відкритий проксі.
 */
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const MAX_BODY = 64 * 1024
const TIMEOUT_MS = 20_000

/**
 * Хост адреси — через URL (аудит 2026-12-08): «дозволений.хост:80@127.0.0.1» раніше давав «дозволений.хост», а запит пішов би
 * на 127.0.0.1. Адреса з логіном / паролем — не наша (порожній хост, відмова).
 */
const hostOf = (address) => {
  const raw = String(address ?? '').trim()
  try {
    const url = new URL(/^https?:\/\//i.test(raw) ? raw : `http://${raw}`)
    if (url.username || url.password) return ''
    return url.hostname.toLowerCase()
  } catch {
    return ''
  }
}

/** Дозволені хости: tspAddress центрів КЕП (CAs.json зі збірки або з public/). */
const allowed = (() => {
  const hosts = new Set()
  for (const file of [path.join(here, '..', 'dist', 'eusign', 'CAs.json'), path.join(here, '..', 'public', 'eusign', 'CAs.json')]) {
    if (!existsSync(file)) continue
    try {
      for (const ca of JSON.parse(readFileSync(file, 'utf8'))) if (ca.tspAddress) hosts.add(hostOf(ca.tspAddress))
    } catch {
      // зіпсований файл — спробуємо інший
    }
    if (hosts.size) break
  }
  return hosts
})()

function reply(res, status, text, cors) {
  res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', ...cors })
  res.end(text)
}

/** POST /api/tsp — переслати запит бібліотеки підпису на сервер позначок часу центру КЕП. */
export async function proxyTsp(req, res, url, cors) {
  const address = url.searchParams.get('address') ?? ''
  if (!allowed.has(hostOf(address))) return reply(res, 403, 'Адреса не є сервером позначок часу центру КЕП', cors)
  const chunks = []
  let size = 0
  try {
    for await (const chunk of req) {
      size += chunk.length
      if (size > MAX_BODY) return reply(res, 413, 'Завеликий запит', cors)
      chunks.push(chunk)
    }
  } catch {
    return // клієнт обірвав запит — відповідати нікому
  }
  const body = Buffer.from(Buffer.concat(chunks).toString('latin1'), 'base64')
  const target = /^https?:\/\//i.test(address) ? address : `http://${address}`
  try {
    const upstream = await fetch(target, {
      method: body.length ? 'POST' : 'GET',
      headers: { 'Content-Type': url.searchParams.get('contentType') || 'application/octet-stream' },
      body: body.length ? body : undefined,
      signal: AbortSignal.timeout(TIMEOUT_MS),
      redirect: 'error',
    })
    if (!upstream.ok) return reply(res, 502, `Сервер позначок часу відповів ${upstream.status}`, cors)
    reply(res, 200, Buffer.from(await upstream.arrayBuffer()).toString('base64'), cors)
  } catch {
    reply(res, 502, 'Сервер позначок часу не відповідає', cors)
  }
}
