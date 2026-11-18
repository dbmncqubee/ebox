import { useState } from 'react'

import { usePhotoSrc } from '@/lib/photos'

/**
 * Фото товару: «ph:…» (файл — з пристрою або з сервера, lib/photos.js) або старий data-URL.
 * Не завантажилося (фото ще не дійшло з іншого пристрою) — fallback (за замовчуванням нічого).
 */
export function ProductPhoto({ src, alt = '', fallback = null, ...props }) {
  const url = usePhotoSrc(src)
  const [failed, setFailed] = useState('')
  if (!url || failed === url) return fallback
  return <img src={url} alt={alt} decoding="async" onError={() => setFailed(url)} {...props} />
}
