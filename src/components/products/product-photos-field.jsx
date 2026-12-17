import { useEffect, useRef, useState } from 'react'
import { ImagePlus, Loader2, Star, X } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Hint } from '@/components/ui/tooltip'
import { ProductPhoto } from '@/components/product-photo'
import { fileToProductPhoto, ImageError } from '@/lib/image'
import { MAX_PRODUCT_PHOTOS } from '@/lib/products'

/**
 * Фото товару: плитки-квадрати 3 в ряд (з sm — 4), між ними 8px (gap-2).
 * На плитці: «×» (прибрати) і «★» (зробити головним; у головного — зафарбована й не
 * натискається) — кнопки 40px, від краю 4px.
 * Остання плитка — «Додати фото» (кілька файлів за раз). max — менше, коли частину місць займають загальні фото товару.
 */
export function ProductPhotos({ fieldProps, value = [], onChange, main = 0, onMain, max = MAX_PRODUCT_PHOTOS }) {
  const inputRef = useRef(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const left = Math.max(0, max - value.length)
  // поки фото оброблялось, відкрили вкладку іншого варіанта — туди його не додаємо
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  // список на зараз: поки фото оброблялось, інше могли прибрати — дописуємо до нього, а не до того, що був на початку
  const current = useRef(value)
  useEffect(() => {
    current.current = value
  }, [value])

  const onFiles = async (event) => {
    const files = Array.from(event.target.files ?? [])
    event.target.value = '' // можна вибрати ті самі файли ще раз
    if (files.length === 0) return
    setError('')
    setBusy(true)
    const added = []
    const problems = []
    for (const file of files.slice(0, left)) {
      try {
        added.push(await fileToProductPhoto(file))
      } catch (err) {
        problems.push(
          err instanceof ImageError ? err.message : `«${file.name}»: не вдалося прочитати файл.`,
        )
      }
    }
    if (files.length > left) {
      problems.push(`Можна додати ще лише ${left} фото — решту пропущено.`)
    }
    if (!alive.current) return
    onChange([...current.current, ...added])
    setError(problems.join(' '))
    setBusy(false)
  }

  // Порядок фото не змінюється: головне — лише позначка (номер), а не перше місце
  const remove = (index) => {
    onChange(value.filter((_, i) => i !== index))
    if (index === main) onMain(0)
    else if (index < main) onMain(main - 1)
  }
  const makeMain = (index) => onMain(index)

  return (
    <div className="flex flex-col gap-3">
      <ul className="grid grid-cols-3 gap-3 sm:grid-cols-[repeat(auto-fill,9rem)]">
        {value.map((src, index) => (
          <li
            key={`${index}-${src.length}`}
            className="relative aspect-square overflow-hidden rounded-md bg-white shadow-gs-border"
          >
            <ProductPhoto
              src={src}
              alt={index === main ? 'Головне фото товару' : `Фото товару ${index + 1}`}
              className="size-full object-cover"
            />
            {/* ★ «Зробити головним»: у головного фото зірка зафарбована і не натискається */}
            <Hint label={index === main ? 'Головне фото' : 'Зробити головним'}>
            <Button
              type="button"
              variant="secondary"
              size="icon"
              className={
                index === main
                  ? 'pointer-events-none absolute bottom-1 left-1 bg-background/85'
                  : 'absolute bottom-1 left-1 bg-background/85 hover:bg-background active:bg-background focus-visible:bg-background'
              }
              aria-label={index === main ? 'Головне фото' : `Зробити фото ${index + 1} головним`}
              aria-disabled={index === main ? true : undefined}
              tabIndex={index === main ? -1 : undefined}
              onClick={index === main ? undefined : () => makeMain(index)}
            >
              <Star
                aria-hidden="true"
                className={index === main ? 'fill-gs-amber text-gs-amber' : undefined}
              />
            </Button>
            </Hint>
            <Hint label="Прибрати фото">
            <Button
              type="button"
              variant="secondary"
              size="icon"
              className="absolute top-1 right-1 bg-background/85 hover:bg-background active:bg-background focus-visible:bg-background hover:text-destructive"
              aria-label={`Прибрати фото ${index + 1}`}
              onClick={() => remove(index)}
            >
              <X aria-hidden="true" />
            </Button>
            </Hint>
          </li>
        ))}
        {left > 0 && (
          <li>
            <button
              type="button"
              {...fieldProps}
              disabled={busy}
              onClick={() => inputRef.current?.click()}
              className="flex aspect-square w-full cursor-pointer flex-col items-center justify-center gap-2 rounded-md hover:bg-gs-100 p-2 text-center text-sm text-muted-foreground transition-colors outline-none hover:bg-gs-100 hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gs-blue disabled:opacity-50"
            >
              {busy ? (
                <Loader2 className="size-5 animate-spin" aria-hidden="true" />
              ) : (
                <ImagePlus className="size-5" aria-hidden="true" />
              )}
              {busy ? 'Обробляємо…' : 'Додати фото'}
            </button>
          </li>
        )}
      </ul>

      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}

      <input
        ref={inputRef}
        type="file"
        multiple
        accept="image/jpeg,image/png,image/webp,image/gif"
        className="sr-only"
        tabIndex={-1}
        aria-hidden="true"
        onChange={onFiles}
      />
    </div>
  )
}

