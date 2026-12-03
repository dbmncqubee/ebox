import { forwardRef } from 'react'
import { Search, X } from 'lucide-react'

import { FIELD_BUTTON, FIELD_BUTTON_END } from '@/components/field-button'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'

/**
 * Поле пошуку — ОДНЕ для простих пошуків (ліва панель, налаштування, шрифти; рішення власника 2026-11-29): лупа ліворуч → текст →
 * «✕» праворуч, щойно щось вписано (кнопка в полі: 32×32, 4px від країв). Пошук на сторінках з таблицями — SearchField (store-header).
 * value / onChange(text) — текст; extraEnd — ще одна кнопка в полі праворуч (камера), «✕» тоді стає лівіше; className — обгортки.
 */
export const SearchBox = forwardRef(function SearchBox({ value, onChange, placeholder, label, className, inputClassName, extraEnd = null, hidden, ...props }, ref) {
  const clear = () => {
    onChange('')
    ref?.current?.focus?.()
  }
  return (
    <div className={cn('relative min-w-0', className)} hidden={hidden}>
      <Search className="pointer-events-none absolute top-1/2 left-3 z-10 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
      <Input
        ref={ref}
        type="search"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        aria-label={label}
        autoComplete="off"
        spellCheck={false}
        className={cn('pl-9 [&::-webkit-search-cancel-button]:hidden', value && 'pr-10', extraEnd && (value ? 'pointer-coarse:pr-19' : 'pointer-coarse:pr-10'), inputClassName)}
        {...props}
      />
      {value && (
        <Button type="button" variant="bare" size="icon" aria-label="Очистити пошук" className={cn(FIELD_BUTTON, FIELD_BUTTON_END, extraEnd && 'pointer-coarse:right-10')} onClick={clear}>
          <X aria-hidden="true" />
        </Button>
      )}
      {extraEnd}
    </div>
  )
})
