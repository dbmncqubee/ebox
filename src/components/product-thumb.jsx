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
 * onOpen (Каса, прохання власника 2026-12-02): мініатюра — кнопка, натиснули — фото на весь екран (рядок при цьому не
 * спрацьовує); фото кілька — у правому нижньому куті їх кількість, як у «Завантаженні з Excel».
 */
export function ProductThumb({ product, name, className, onOpen }) {
  const photos = product?.photos ?? []
  const src = mainPhotoOf(product)
  const letters = <span aria-hidden="true">{initialsOf(name ?? product?.name)}</span>
  const box = cn(
    'flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-[10px] border border-gs-line bg-gs-a100 text-xs font-semibold text-muted-foreground',
    className
  )
  // мініатюра (lib/photos.js): поки готується — порожній квадратик, а не літери (інакше літери → фото блимає)
  const photo = src ? <ProductPhoto thumb src={src} className="size-full object-cover" fallback={letters} /> : letters
  if (!onOpen || !src) return <span className={box}>{photo}</span>
  return (
    <button
      type="button"
      aria-label={`Фото «${name ?? product?.name}» (${photos.length})`}
      onClick={(event) => {
        event.stopPropagation()
        onOpen()
      }}
      // Enter / пробіл на кнопці не додають товар у кошик (рядок каси теж слухає ці клавіші)
      onKeyDown={(event) => event.stopPropagation()}
      className={cn(box, 'relative cursor-pointer outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gs-blue')}
    >
      {photo}
      {photos.length > 1 && (
        <span className="absolute right-0 bottom-0 rounded-tl-md bg-black/70 px-1 text-2xs leading-4 font-medium text-white tabular-nums">
          {photos.length}
        </span>
      )}
    </button>
  )
}
