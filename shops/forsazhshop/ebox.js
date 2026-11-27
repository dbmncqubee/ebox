/**
 * Копія каталогу EBox на сервері магазину (API: https://ebox.org.ua/#/api).
 *
 *   старт          — GET /catalog (поки вантажиться — остання збережена копія з бази)
 *   далі           — GET /stream?since=<cursor> (Server-Sent Events): зміни наживо за долю секунди
 *   обрив потоку   — через 3 с GET /changes?since=<cursor>, потім потік знову
 *   resync: true   — змінились налаштування, точки чи групи: знову GET /catalog
 *   403 API_DISABLED — власнику ввімкнути в EBox «Сайт і API» → «API працює»; магазин показує останню копію й пробує щохвилини
 *
 * Ключ — лише змінна середовища EBOX_API_KEY (у браузер не потрапляє).
 */
const RETRY_MS = 3_000
const SLOW_RETRY_MS = 60_000
const SILENCE_MS = 70_000 // EBox шле ping кожні 25 с; тиша довше — з’єднання мертве

export function createCatalog({ base, key, store, log = console }) {
  const state = {
    network: null,
    groups: [],
    products: new Map(), // id картки → картка
    items: new Map(), // id товару в кошику (звичайна картка або варіант) → { card, variant }
    cursor: null,
    status: 'starting', // starting | live | reconnecting | disabled | error
    error: null,
    version: 0, // лічильник змін для браузерів
    updatedAt: null,
  }
  const listeners = new Set()
  let controller = null
  let retryTimer = null
  let silenceTimer = null
  let stopped = false
  let saveTimer = null

  const headers = { Authorization: `Bearer ${key}`, 'Accept-Encoding': 'gzip' }

  function indexItems() {
    state.items = new Map()
    for (const card of state.products.values()) indexCard(card)
  }
  function indexCard(card) {
    if (card.type === 'variants') for (const v of card.variants ?? []) state.items.set(v.id, { card, variant: v })
    else state.items.set(card.id, { card, variant: null })
  }
  function unindexCard(card) {
    if (!card) return
    if (card.type === 'variants') for (const v of card.variants ?? []) state.items.delete(v.id)
    else state.items.delete(card.id)
  }

  function emit(event) {
    state.version++
    state.updatedAt = new Date().toISOString()
    for (const fn of listeners) {
      try {
        fn({ ...event, version: state.version })
      } catch (err) {
        log.error('catalog listener', err)
      }
    }
    scheduleSave()
  }

  function scheduleSave() {
    if (!store) return
    clearTimeout(saveTimer)
    saveTimer = setTimeout(() => {
      store.saveSnapshot(snapshot()).catch((err) => log.error('snapshot save', err.message))
    }, 5_000)
  }

  function snapshot() {
    return { network: state.network, groups: state.groups, products: [...state.products.values()], cursor: state.cursor }
  }

  function replace(data) {
    state.network = data.network ?? null
    state.groups = data.groups ?? []
    state.products = new Map((data.products ?? []).map((p) => [p.id, p]))
    state.cursor = data.cursor ?? null
    indexItems()
  }

  function apply(data) {
    for (const id of data.removed ?? []) {
      unindexCard(state.products.get(id))
      state.products.delete(id)
    }
    for (const card of data.products ?? []) {
      unindexCard(state.products.get(card.id))
      state.products.set(card.id, card)
      indexCard(card)
    }
    if (data.cursor) state.cursor = data.cursor
  }

  class ApiFail extends Error {
    constructor(status, body) {
      super(body?.error?.message || `EBox API: HTTP ${status}`)
      this.status = status
      this.code = body?.error?.code || 'HTTP_' + status
    }
  }

  async function get(path, signal) {
    const res = await fetch(base + path, { headers, signal })
    const body = await res.json().catch(() => null)
    if (!res.ok) throw new ApiFail(res.status, body)
    return body
  }

  function setStatus(status, error = null) {
    const changed = state.status !== status || (state.error?.code ?? null) !== (error?.code ?? null)
    state.status = status
    state.error = error ? { code: error.code ?? 'ERROR', message: error.message } : null
    if (changed) {
      log.info(`EBox: ${status}${error ? ` — ${error.code ?? ''} ${error.message}` : ''}`)
      for (const fn of listeners) fn({ type: 'status', status, version: state.version })
    }
  }

  function fail(err) {
    if (stopped) return
    if (err.name === 'AbortError') return
    if (err.code === 'API_DISABLED') {
      setStatus('disabled', err)
      return schedule(connect, SLOW_RETRY_MS, { full: true })
    }
    if (err.status === 401 || err.status === 429) {
      setStatus('error', err)
      return schedule(connect, SLOW_RETRY_MS, { full: err.status === 401 })
    }
    setStatus('reconnecting', err)
    schedule(connect, RETRY_MS, {})
  }

  function schedule(fn, ms, arg) {
    clearTimeout(retryTimer)
    retryTimer = setTimeout(() => fn(arg), ms)
  }

  async function loadCatalog() {
    const data = await get('/catalog')
    replace(data)
    emit({ type: 'reload' })
    log.info(`EBox: каталог — ${state.products.size} карток, ${state.groups.length} груп`)
  }

  /** Після обриву: пропущене за курсором (або весь каталог, якщо resync / курсора немає). */
  async function catchUp(full) {
    if (full || !state.cursor) return loadCatalog()
    const data = await get(`/changes?since=${encodeURIComponent(state.cursor)}`)
    if (data.resync) return loadCatalog()
    if (data.products?.length || data.removed?.length) {
      apply(data)
      emit({ type: 'changes', products: data.products, removed: data.removed })
    } else if (data.cursor) state.cursor = data.cursor
  }

  async function connect({ full = false } = {}) {
    if (stopped) return
    controller?.abort()
    controller = new AbortController()
    const signal = controller.signal
    try {
      await catchUp(full)
      await openStream(signal)
    } catch (err) {
      fail(err)
    }
  }

  function armSilence() {
    clearTimeout(silenceTimer)
    silenceTimer = setTimeout(() => {
      log.warn('EBox: потік мовчить — перепідключаю')
      controller?.abort()
      fail(new Error('тиша в потоці'))
    }, SILENCE_MS)
  }

  async function openStream(signal) {
    const res = await fetch(`${base}/stream?since=${encodeURIComponent(state.cursor ?? '')}`, {
      headers: { ...headers, Accept: 'text/event-stream' },
      signal,
    })
    if (!res.ok) throw new ApiFail(res.status, await res.json().catch(() => null))
    setStatus('live')
    armSilence()
    const reader = res.body.getReader()
    const decoder = new TextDecoder()
    let buf = ''
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      armSilence()
      buf += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n')
      let at
      while ((at = buf.indexOf('\n\n')) >= 0) {
        const raw = buf.slice(0, at)
        buf = buf.slice(at + 2)
        let event = 'message'
        let data = ''
        for (const line of raw.split('\n')) {
          if (line.startsWith('event:')) event = line.slice(6).trim()
          else if (line.startsWith('data:')) data += line.slice(5).trim()
        }
        if (!data) continue
        let payload
        try {
          payload = JSON.parse(data)
        } catch {
          continue
        }
        if (event === 'changes') {
          if (payload.resync) {
            // налаштування, точки чи групи змінились — каталог заново, потім потік з нового курсора
            clearTimeout(silenceTimer)
            controller.abort()
            return schedule(connect, 0, { full: true })
          }
          apply(payload)
          emit({ type: 'changes', products: payload.products ?? [], removed: payload.removed ?? [] })
        } else if (event === 'ready' && payload.cursor && !state.cursor) state.cursor = payload.cursor
      }
    }
    clearTimeout(silenceTimer)
    // EBox закрив потік (перезапуск сервера, ключ видалено, API вимкнено) — з’ясуємо через /changes
    throw new Error('потік закрився')
  }

  return {
    state,
    on(fn) {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
    async start() {
      if (store) {
        const saved = await store.loadSnapshot().catch(() => null)
        if (saved?.products) {
          replace(saved)
          state.version++
          log.info(`EBox: остання збережена копія — ${state.products.size} карток`)
        }
      }
      connect({ full: true })
    },
    stop() {
      stopped = true
      clearTimeout(retryTimer)
      clearTimeout(silenceTimer)
      controller?.abort()
    },
  }
}
