import { ProductPhoto } from '@/components/product-photo'
import { cn } from '@/lib/utils'

/** Перші літери двох перших слів назви: «Автомат захисту 20А» → «АЗ». */
export function initialsOf(name) {
  const words = String(name ?? '')
    .split(/\s+/)
    .filter((w) => /^\p{L}/u.test(w))
  return words
    .slice(0, 2)
    .map((w) => w[0].toLocaleUpperCase('uk-UA'))
    .join('')
}

/** Головне фото товару («ph:…» / data-URL) або null — те, що показує ProductThumb (для фото наперед, virtual-rows). */
export function mainPhotoOf(product) {
  const photos = product?.photos ?? []
  return photos.length ? photos[Math.min(product.mainPhoto ?? 0, photos.length - 1)] : null
}

/**
 * Мініатюра товару в рядку (новий вигляд, рішення власника 2026-12-02 «Все разом»): квадрат 40px, заокруглення 10px —
 * головне фото товару; фото немає (чи ще не дійшло з іншого пристрою) — перші літери назви сірим.
 * Фото кілька — у правому нижньому куті їх кількість, як у «Завантаженні з Excel» (і на «Товарах», і в Касі — власник 2026-12-03).
 * Мініатюра — частина рядка: натискання відкриває те саме, що й рядок (картку товару), окремою кнопкою вона не є.
 */
export function ProductThumb({ product, name, className }) {
  const photos = product?.photos ?? []
  const src = mainPhotoOf(product)
  const letters = <span aria-hidden="true">{initialsOf(name ?? product?.name)}</span>
  // мініатюра (lib/photos.js): поки готується — порожній квадратик, а не літери (інакше літери → фото блимає)
  const photo = src ? <ProductPhoto thumb src={src} className="size-full object-cover" fallback={letters} /> : letters
  return (
    <span
      className={cn(
        // grid, не flex: у стовпці «Товар» flex притискає вміст ліворуч (index.css), а літери — завжди посередині
        'relative grid size-10 shrink-0 place-items-center overflow-hidden rounded-[0.75rem] border border-gs-line bg-gs-a100 text-xs font-semibold text-muted-foreground',
        className
      )}
    >
      {photo}
      {src && photos.length > 1 && (
        <span aria-label={`Фото: ${photos.length}`} className="absolute right-0 bottom-0 rounded-tl-md bg-black/70 px-1 text-2xs leading-4 font-medium text-white tabular-nums">
          {photos.length}
        </span>
      )}
    </span>
  )
}
