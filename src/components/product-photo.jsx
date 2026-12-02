import { useState } from 'react'

import { photoFailed, usePhotoSrc } from '@/lib/photos'

/**
 * Фото товару: «ph:…» (файл — з пристрою або з сервера, lib/photos.js) або старий data-URL.
 * Не завантажилося: немає зв’язку, а фото є в архіві пристрою (lib/photos.js, «Фото товарів без інтернету» вимкнено) — показуємо
 * стиснену копію з архіву; інакше (фото ще не дійшло з іншого пристрою) — fallback (за замовчуванням нічого).
 */
export function ProductPhoto({ src, alt = '', fallback = null, ...props }) {
  const url = usePhotoSrc(src)
  const [failed, setFailed] = useState('')
  if (!url || failed === url) return fallback
  return <img src={url} alt={alt} decoding="async" onError={() => photoFailed(src) || setFailed(url)} {...props} />
}
