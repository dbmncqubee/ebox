import { useEffect, useState } from 'react'

import { photoFailed, usePhotoSrc, useThumbSrc } from '@/lib/photos'

/**
 * Фото товару: «ph:…» (файл — з пристрою або з сервера, lib/photos.js) або старий data-URL.
 * Не завантажилося: немає зв’язку, а фото є в архіві пристрою (lib/photos.js, «Фото товарів без інтернету» вимкнено) — показуємо
 * стиснену копію з архіву; інакше (фото ще не дійшло з іншого пристрою) — fallback (за замовчуванням нічого).
 * thumb — маленька копія 96×96 для рядків і мініатюр (lib/photos.js, «мініатюри для списків»): з’являється одразу,
 * без «спершу порожньо, потім фото»; поки її готують (мить) — pending (порожньо), а не fallback.
 */
export function ProductPhoto({ thumb = false, ...props }) {
  return thumb ? <ThumbPhoto {...props} /> : <FullPhoto {...props} />
}

/**
 * Перегортання фото (каса, товари, весь екран; власник 2026-12-09: «когда листаю фото оно моргает пропадает елемнт и
 * появляется»): нове фото спершу готується (з бази пристрою чи з сервера) й розпаковується — до того на місці лишається
 * попереднє, а не порожнеча.
 */
/*
 * slot — місце, де фото міняється разом з товаром (права панель): панель для іншого товару будується наново, і без пам’яті
 * фото на мить зникало (власник 2026-12-10: «при смене фото или товаров в правой панели елемент фото тоже пропадает
 * моментами … чтобы не моргала панель»). Тут — останнє показане фото кожного такого місця: нове готується поверх нього.
 */
const lastInSlot = new Map()

function FullPhoto({ src, alt = '', fallback = null, pending, slot, ...props }) {
  const url = usePhotoSrc(src)
  const [failed, setFailed] = useState('')
  const [ready, setReady] = useState(() => (slot && lastInSlot.get(slot)) || '') // фото, яке вже розпаковане й показане
  useEffect(() => {
    if (slot && ready) lastInSlot.set(slot, ready)
  }, [slot, ready])
  useEffect(() => {
    if (!url || url === ready) return
    let alive = true
    const img = new Image()
    img.src = url
    // не розпакувалося — однаково показуємо: помилку обробить onError у <img>
    img.decode().then(
      () => alive && setReady(url),
      () => alive && setReady(url)
    )
    return () => {
      alive = false
    }
  }, [url, ready])
  // нового фото так і немає (ще не дійшло з іншого пристрою) — за мить прибираємо попереднє, щоб не видавати його за це
  useEffect(() => {
    if (url || !ready) return
    const timer = setTimeout(() => setReady(''), 1500)
    return () => clearTimeout(timer)
  }, [url, ready])
  const shown = ready || url
  if (!shown) return pending === undefined ? fallback : pending
  if (failed === shown) return fallback
  return <img src={shown} alt={alt} decoding="async" onError={() => photoFailed(src) || setFailed(shown)} {...props} />
}

function ThumbPhoto({ src, alt = '', fallback = null, pending = null, loading: _lazy, ...props }) {
  const url = useThumbSrc(src)
  const [failed, setFailed] = useState('')
  if (!url) return pending
  if (failed === url) return fallback
  // маленька й уже в пам’яті — розпаковуємо одразу, щоб рядок з’явився разом із фото
  return <img src={url} alt={alt} decoding="sync" draggable={false} onError={() => photoFailed(src) || setFailed(url)} {...props} />
}
