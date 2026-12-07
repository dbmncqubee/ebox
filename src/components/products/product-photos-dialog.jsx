import { ProductPhoto } from '@/components/product-photo'
import { useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'

import { FullscreenView } from '@/components/fullscreen-view'
import { Button } from '@/components/ui/button'
import { Hint } from '@/components/ui/tooltip'
import { useSwipe } from '@/hooks/use-swipe'
import { cn } from '@/lib/utils'

/**
 * Перегляд фото товару в повнорозмірному вікні (FullscreenView): верхня панель — назва товару
 * й «2 / 3» → ×; вміст — фото на білій картці, вписане на всю висоту й ширину (16px від країв),
 * кнопки «назад / вперед» (40px, з рамкою) по боках через 16px; нижня панель — мініатюри 56px
 * по центру через 8px. Стрілки ← → на клавіатурі й свайп пальцем гортають фото, Esc закриває.
 */
export function ProductPhotosDialog({ product, open, onOpenChange }) {
  // поки вікно закривається, показуємо той самий товар
  const [shown, setShown] = useState(product)
  const [index, setIndex] = useState(0)
  const [wasOpen, setWasOpen] = useState(open)
  if (product && product !== shown) setShown(product)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) setIndex(product?.mainPhoto ?? 0) // кожне відкриття — з того фото, на яке натиснули
  }

  const photos = shown?.photos ?? []
  const count = photos.length
  const current = Math.min(index, Math.max(count - 1, 0))
  const go = (step) => setIndex((current + step + count) % count)
  // свайп пальцем по фото — попереднє / наступне (телефон)
  const swipe = useSwipe(go, count > 1)

  const onKeyDown = (event) => {
    if (count < 2) return
    if (event.key === 'ArrowLeft') go(-1)
    if (event.key === 'ArrowRight') go(1)
  }

  const thumbnails = count > 1 && (
    <ul className="flex flex-wrap justify-center gap-3" aria-label="Усі фото">
      {photos.map((src, i) => (
        <li key={`${i}-${src.length}`}>
          <button
            type="button"
            onClick={() => setIndex(i)}
            aria-label={`Фото ${i + 1}`}
            aria-current={i === current ? 'true' : undefined}
            className={cn(
              'block size-14 cursor-pointer overflow-hidden rounded-md bg-white shadow-gs-border outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gs-blue',
              i === current ? 'ring-2 ring-primary' : 'opacity-70 hover:opacity-100'
            )}
          >
            <ProductPhoto thumb src={src} className="size-full object-cover" />
          </button>
        </li>
      ))}
    </ul>
  )

  return (
    <FullscreenView
      open={open}
      onOpenChange={onOpenChange}
      title={shown?.name ?? 'Фото'}
      caption={count > 1 ? `${current + 1} / ${count}` : null}
      onKeyDown={onKeyDown}
      bodyClassName="overflow-hidden"
      footer={thumbnails}
      footerClassName="sm:justify-center"
    >
      {count > 0 && (
        <div className="flex min-h-0 flex-1 items-center gap-3">
          {count > 1 && (
            <Hint label="Попереднє фото">
              <Button type="button" variant="secondary" size="icon" aria-label="Попереднє фото" onClick={() => go(-1)}>
                <ChevronLeft aria-hidden="true" />
              </Button>
            </Hint>
          )}
          <div {...swipe} data-keep-frame="" className="flex h-full min-w-0 flex-1 items-center justify-center overflow-hidden surface rounded-xl bg-white">
            <ProductPhoto src={photos[current]} alt={`${shown.name} — фото ${current + 1}`} className="max-h-full max-w-full object-contain" />
          </div>
          {count > 1 && (
            <Hint label="Наступне фото">
              <Button type="button" variant="secondary" size="icon" aria-label="Наступне фото" onClick={() => go(1)}>
                <ChevronRight aria-hidden="true" />
              </Button>
            </Hint>
          )}
        </div>
      )}
    </FullscreenView>
  )
}
