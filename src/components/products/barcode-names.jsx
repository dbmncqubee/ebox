import { useEffect, useRef, useState } from 'react'
import { useWatch } from 'react-hook-form'

import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover'
import { fetchBarcodeNames, isGlobalBarcode } from '@/lib/barcode-names'
import { cn } from '@/lib/utils'

const ROW =
  'flex min-h-10 w-full items-center gap-3 rounded-md px-2 text-left text-sm outline-none transition-colors hover:bg-gs-a100 data-[active=true]:bg-gs-a100'

const networksLabel = (n) => {
  const tens = n % 100
  const last = n % 10
  if (tens >= 11 && tens <= 14) return `${n} мереж`
  if (last === 1) return `${n} мережа`
  if (last >= 2 && last <= 4) return `${n} мережі`
  return `${n} мереж`
}

/**
 * Підказка назви за штрихкодом (власник 2026-12-09: «при вписывании шрихкода будет просто список выпадающий который можно
 * выбрать а можно просто на другое поле переключиться»): під полем «Штрихкод» — як цей товар називають інші мережі.
 * Вибрали — назва стає в поле «Назва товару»; перейшли на інше поле, Esc чи клік поза списком — список зникає, нічого не
 * змінюється. Лише коли назву ще не вписано. Фокус лишається в полі штрихкоду: ↓ / ↑ — по списку, Enter — вибрати.
 *
 * children — саме поле (AddonField); inputId — id поля штрихкоду (щоб клік у ньому не закривав список).
 * code — штрихкод, за яким питати (поле «Штрихкоди» з кількома кодами: той, що вписують, або перший); без нього — поле форми code.
 */
export function BarcodeNames({ form, networkId, inputId, code: codeProp, children }) {
  const watched = useWatch({ control: form.control, name: 'code' })
  const code = codeProp ?? watched
  const name = useWatch({ control: form.control, name: 'name' })
  const [names, setNames] = useState([])
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(-1)
  const dismissedFor = useRef('')
  const anchorRef = useRef(null)
  const listRef = useRef(null)
  const nameEmpty = !String(name ?? '').trim()
  const clean = String(code ?? '').trim()

  useEffect(() => {
    if (!nameEmpty || !isGlobalBarcode(clean)) {
      // штрихкод змінили (стерли, правлять) — закритий раніше список для цього коду знову можна показати
      if (!isGlobalBarcode(clean)) dismissedFor.current = ''
      setNames([])
      setOpen(false)
      return undefined
    }
    const ctrl = new AbortController()
    // сканер вписує код миттю, руками — по цифрі: питаємо, коли код повний (контрольна цифра зійшлася) і трохи постояв
    const timer = setTimeout(async () => {
      const found = await fetchBarcodeNames(networkId, clean, { signal: ctrl.signal })
      if (ctrl.signal.aborted) return
      setNames(found)
      setActive(-1)
      setOpen(found.length > 0 && dismissedFor.current !== clean)
    }, 250)
    return () => {
      clearTimeout(timer)
      ctrl.abort()
    }
  }, [clean, nameEmpty, networkId])

  const close = () => {
    dismissedFor.current = clean
    setOpen(false)
  }
  // перейшли на інше поле чи клікнули поза списком — список зникає (у вікні товару Radix цього сам не ловить)
  useEffect(() => {
    if (!open) return undefined
    const inside = (target) => target instanceof Node && (anchorRef.current?.contains(target) || listRef.current?.contains(target))
    const away = (event) => {
      if (inside(event.target)) return
      dismissedFor.current = clean
      setOpen(false)
    }
    document.addEventListener('focusin', away, true)
    document.addEventListener('pointerdown', away, true)
    return () => {
      document.removeEventListener('focusin', away, true)
      document.removeEventListener('pointerdown', away, true)
    }
  }, [open, clean])

  const pick = (value) => {
    form.setValue('name', value, { shouldDirty: true, shouldValidate: true, shouldTouch: true })
    setOpen(false)
  }

  // клавіші — з поля штрихкоду (фокус не переходить у список)
  const onKeyDownCapture = (event) => {
    if (!open || !names.length || event.target?.id !== inputId) return
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const step = event.key === 'ArrowDown' ? 1 : -1
      setActive((i) => (i + step + names.length) % names.length)
    } else if (event.key === 'Enter' && active >= 0) {
      event.preventDefault()
      pick(names[active].name)
    } else if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      close()
    } else if (event.key === 'Tab') {
      close()
    }
  }

  return (
    <Popover open={open} onOpenChange={(next) => (next ? setOpen(true) : close())} modal={false}>
      <PopoverAnchor asChild>
        <div ref={anchorRef} className="w-full min-w-0" onKeyDownCapture={onKeyDownCapture}>
          {children}
        </div>
      </PopoverAnchor>
      <PopoverContent
        ref={listRef}
        sideOffset={8}
        className="flex w-max min-w-(--radix-popover-trigger-width) max-w-[min(30rem,calc(100vw-1.5rem))] flex-col gap-2 p-2"
        onOpenAutoFocus={(event) => event.preventDefault()}
        onCloseAutoFocus={(event) => event.preventDefault()}
        onInteractOutside={(event) => event.preventDefault()}
      >
        <p className="px-2 pt-1 text-xs text-muted-foreground">Так цей товар називають в інших мережах</p>
        <div role="listbox" aria-label="Назви товару з інших мереж" className="flex max-h-64 flex-col overflow-y-auto">
          {names.map((item, index) => (
            <button
              key={item.name}
              type="button"
              role="option"
              aria-selected={index === active}
              data-active={index === active}
              tabIndex={-1}
              className={ROW}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => pick(item.name)}
            >
              <span className="min-w-0 flex-1 truncate">{item.name}</span>
              <span className={cn('shrink-0 text-xs text-muted-foreground tabular-nums')}>{networksLabel(item.networks)}</span>
            </button>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  )
}
