import { useEffect, useRef, useState } from 'react'

import { Input } from '@/components/ui/input'
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover'
import { formatUktzed } from '@/lib/excise'
import { searchUktzed } from '@/lib/uktzed-codes'

// shrink-0 — рядок не стискається в прокрутці: довга назва в два рядки не наїжджає на сусідній (власник 2026-12-09: «список багнутый»)
const ROW =
  'flex min-h-10 w-full shrink-0 items-baseline gap-3 rounded-md px-2 py-2 text-left text-sm outline-none transition-colors hover:bg-gs-a100 data-[active=true]:bg-gs-a100'

/**
 * Поле «Код УКТЗЕД» зі списком під ним (власник 2026-12-09, варіант A: «когда мы начинаем ввод есть впадающий список и мы
 * выбираем нужный»): цифри — коди, що з них починаються; слова («горілка», «пиво») — за назвою. ↓ / ↑ — по списку, Enter —
 * вибрати, Esc — закрити; фокус лишається в полі. Код не з переліку — вписати цифрами вручну, як раніше.
 * value / onChange — код групами «2203 00 01 00» (лише цифри); слова в полі — це пошук: не вибрали код — поле повертає код.
 */
export function UktzedField({ id, value, onChange, onBlur, inputRef, ...props }) {
  const [text, setText] = useState(value ?? '')
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(-1)
  const anchorRef = useRef(null)
  const listRef = useRef(null)
  const words = /\p{L}/u.test(text)
  const found = searchUktzed(text)
  // уже вибраний повний код — список не потрібен
  const shown = found.length === 1 && found[0].code === text.replace(/\D/g, '') ? [] : found

  // код змінився ззовні (відкрили інший товар, скинули форму) — у полі він
  useEffect(() => {
    setText((current) => (/\p{L}/u.test(current) || current.replace(/\D/g, '') === String(value ?? '').replace(/\D/g, '') ? current : (value ?? '')))
  }, [value])

  const pick = (code) => {
    const formatted = formatUktzed(code)
    setText(formatted)
    onChange(formatted)
    setOpen(false)
    setActive(-1)
  }
  const leave = () => {
    setOpen(false)
    setActive(-1)
    // вписали слова й нічого не вибрали — у полі знову код (чи порожньо)
    if (/\p{L}/u.test(text)) setText(value ?? '')
  }

  // клік поза полем і списком — список зникає (у вікні товару Radix цього сам не ловить)
  useEffect(() => {
    if (!open) return undefined
    const away = (event) => {
      const t = event.target
      if (t instanceof Node && (anchorRef.current?.contains(t) || listRef.current?.contains(t))) return
      setOpen(false)
      setActive(-1)
    }
    document.addEventListener('pointerdown', away, true)
    return () => document.removeEventListener('pointerdown', away, true)
  }, [open])

  const onKeyDown = (event) => {
    if (!open || !shown.length) return
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const step = event.key === 'ArrowDown' ? 1 : -1
      setActive((i) => (i + step + shown.length) % shown.length)
    } else if (event.key === 'Enter') {
      // Enter без вибору — перший у списку (слова) або нічого (цифри: дописують код далі)
      const index = active >= 0 ? active : words ? 0 : -1
      if (index < 0) return
      event.preventDefault()
      pick(shown[index].code)
    } else if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      setOpen(false)
    }
  }

  return (
    <Popover open={open && shown.length > 0} onOpenChange={(next) => !next && setOpen(false)} modal={false}>
      <PopoverAnchor asChild>
        <div ref={anchorRef} className="w-full min-w-0">
          <Input
            {...props}
            id={id}
            ref={inputRef}
            value={text}
            role="combobox"
            aria-expanded={open && shown.length > 0}
            aria-controls={`${id}-list`}
            aria-autocomplete="list"
            aria-activedescendant={active >= 0 ? `${id}-opt-${active}` : undefined}
            onChange={(event) => {
              const next = event.target.value
              if (/\p{L}/u.test(next)) {
                // слова — пошук за назвою; код у формі поки не змінюється
                setText(next)
              } else {
                // цифри — групами, як у накладній: «2203 00 01 00»
                const formatted = formatUktzed(next)
                setText(formatted)
                onChange(formatted)
              }
              setOpen(true)
              setActive(-1)
            }}
            onKeyDown={onKeyDown}
            onBlur={(event) => {
              // фокус пішов у список (клік мишею) — не закриваємо: вибір зробить pick
              if (listRef.current?.contains(event.relatedTarget)) return
              leave()
              onBlur?.(event)
            }}
            filter={false}
            maxLength={60}
            autoComplete="off"
            spellCheck={false}
            className="tabular-nums"
          />
        </div>
      </PopoverAnchor>
      <PopoverContent
        ref={listRef}
        sideOffset={8}
        collisionPadding={12}
        // не вище за місце на екрані (невисоке вікно, телефон з клавіатурою) — інакше верх списку ховався за край
        className="flex max-h-[min(18rem,var(--radix-popover-content-available-height))] w-(--radix-popover-trigger-width) min-w-72 max-w-[calc(100vw-1.5rem)] flex-col p-1"
        onOpenAutoFocus={(event) => event.preventDefault()}
        onCloseAutoFocus={(event) => event.preventDefault()}
        onInteractOutside={(event) => event.preventDefault()}
      >
        <div id={`${id}-list`} role="listbox" aria-label="Коди УКТЗЕД" className="flex min-h-0 flex-1 flex-col overflow-y-auto">
          {shown.map((item, index) => (
            <button
              key={item.code}
              id={`${id}-opt-${index}`}
              type="button"
              role="option"
              aria-selected={index === active}
              data-active={index === active}
              tabIndex={-1}
              className={ROW}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => pick(item.code)}
            >
              <span className="w-28 shrink-0 font-medium tabular-nums">{formatUktzed(item.code)}</span>
              <span className="min-w-0 flex-1 text-muted-foreground">{item.name}</span>
            </button>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  )
}
