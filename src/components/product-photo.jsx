import { useState } from 'react'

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

function FullPhoto({ src, alt = '', fallback = null, pending, ...props }) {
  const url = usePhotoSrc(src)
  const [failed, setFailed] = useState('')
  if (!url) return pending === undefined ? fallback : pending
  if (failed === url) return fallback
  return <img src={url} alt={alt} decoding="async" onError={() => photoFailed(src) || setFailed(url)} {...props} />
}

function ThumbPhoto({ src, alt = '', fallback = null, pending = null, loading: _lazy, ...props }) {
  const url = useThumbSrc(src)
  const [failed, setFailed] = useState('')
  if (!url) return pending
  if (failed === url) return fallback
  // маленька й уже в пам’яті — розпаковуємо одразу, щоб рядок з’явився разом із фото
  return <img src={url} alt={alt} decoding="sync" draggable={false} onError={() => photoFailed(src) || setFailed(url)} {...props} />
}
