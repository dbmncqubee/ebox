import { useEffect, useRef, useState } from 'react'
import { ScanBarcode, X } from 'lucide-react'

import { AddonButton } from '@/components/addon-field'
import { BarcodeNames } from '@/components/products/barcode-names'
import { isGlobalBarcode } from '@/lib/barcode-names'
import { barcodeText } from '@/lib/input-filter'
import { cn } from '@/lib/utils'

/**
 * «Штрихкоди» — кілька штрихкодів одного товару в ОДНОМУ полі 40px (власник 2026-12-09, як у Checkbox: «через знак ,»):
 * новий дизайн упаковки, інший постачальник чи ввіз, номери аналогів запчастини — той самий товар і залишок. Перший — головний
 * (на етикетці, у чеку), решта — додаткові: сканер на касі знаходить товар за будь-яким.
 *
 * Кожен код — плашкою «4820000191367 ×»; праворуч — поле для наступного. Сканер вписує код і Enter — код стає плашкою (форму
 * Enter не надсилає); руками — Enter, кома чи вихід з поля; вставили «a, b; c» — три коди. Backspace у порожньому полі прибирає
 * останній. Плашки не переносяться на другий рядок (усі поля — 40px): довгий список гортається вбік, новий код видно.
 * На сенсорних пристроях праворуч — камера. Під полем — як товар називають інші мережі (BarcodeNames), за кодом, що вписують,
 * чи першим; у варіанта (names={false}) — ні: назва там одна на весь товар.
 */
export function BarcodesField({ fieldProps, value = [], onChange, onBlur, form, networkId, onScan, names = true }) {
  const [draft, setDraft] = useState('')
  const inputRef = useRef(null)
  const stripRef = useRef(null)
  const codes = value ?? []

  const add = (raw) => {
    const parts = String(raw ?? '')
      .split(/[,;\n\r\t]+/)
      // лише цифри, латиниця й «- . / +»; кирилиця з української розкладки — латинськими літерами тих самих клавіш
      .map((c) => barcodeText(c).trim().slice(0, 50))
      .filter(Boolean)
    if (!parts.length) return
    const have = new Set(codes.map((c) => c.toLocaleLowerCase('uk')))
    const fresh = parts.filter((c) => {
      const key = c.toLocaleLowerCase('uk')
      if (have.has(key)) return false
      have.add(key)
      return true
    })
    if (fresh.length) onChange([...codes, ...fresh])
  }
  const commit = () => {
    if (!draft.trim()) return
    add(draft)
    setDraft('')
  }
  const remove = (index) => {
    onChange(codes.filter((_, i) => i !== index))
    inputRef.current?.focus()
  }

  // новий код — видно: стрічку гортаємо до кінця
  useEffect(() => {
    const strip = stripRef.current
    if (strip) strip.scrollLeft = strip.scrollWidth
  }, [codes.length])

  const onKeyDown = (event) => {
    if (event.key === 'Enter' || event.key === ',' || event.key === ';') {
      // Enter від сканера — код у плашку, форму не надсилаємо
      if (event.key === 'Enter' && !draft.trim()) return
      event.preventDefault()
      commit()
    } else if (event.key === 'Backspace' && !draft && codes.length) {
      event.preventDefault()
      onChange(codes.slice(0, -1))
    }
  }
  const onPaste = (event) => {
    const text = event.clipboardData?.getData('text') ?? ''
    if (!/[,;\n\r\t]/.test(text)) return
    event.preventDefault()
    add(`${draft}${text}`)
    setDraft('')
  }

  // підказка назви — за кодом, що вписують (коли він уже повний), інакше за першим
  const lookup = isGlobalBarcode(draft.trim()) ? draft.trim() : (codes[0] ?? '')

  const field = (
    <div
      data-addon-field=""
      className={cn(
        'bg-gs-field hover:bg-gs-field-hover has-[:focus-visible]:bg-gs-field-hover relative flex h-10 w-full min-w-0 cursor-text items-center overflow-hidden rounded-ctl transition-[color,box-shadow,background-color]',
        fieldProps['aria-invalid'] && 'ring-2 ring-destructive'
      )}
      onClick={(event) => event.target === event.currentTarget && inputRef.current?.focus()}
    >
      <div ref={stripRef} className="flex h-full min-w-0 flex-1 items-center gap-1 overflow-x-auto pl-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {codes.map((code, index) => (
          <span
            key={code}
            className="inline-flex h-8 shrink-0 items-center gap-0.5 rounded-full bg-gs-bg pl-3 text-sm tabular-nums"
          >
            {code}
            {/* без тла — лише значок світлішає при наведенні (власник 2026-12-09: «крестика сделай без фона просто чтобы она подсвечивалась при наведение») */}
            <button
              type="button"
              aria-label={`Прибрати штрихкод ${code}`}
              className="flex size-8 items-center justify-center rounded-full text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:text-foreground focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-gs-blue"
              onClick={() => remove(index)}
            >
              <X aria-hidden="true" className="size-3.5" />
            </button>
          </span>
        ))}
        <input
          ref={inputRef}
          {...fieldProps}
          value={draft}
          onChange={(event) => setDraft(barcodeText(event.target.value))}
          onKeyDown={onKeyDown}
          onPaste={onPaste}
          onBlur={() => {
            commit()
            onBlur?.()
          }}
          inputMode="numeric"
          autoComplete="off"
          spellCheck={false}
          maxLength={50}
          placeholder={codes.length ? 'Ще штрихкод' : 'Сканувати або вписати'}
          className={cn('h-full min-w-32 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground', 'px-2')}
        />
      </div>
      {/* штрихкод камерою — лише на сенсорних пристроях (телефон, планшет), рішення власника 2026-11-28 */}
      {onScan && (
        <AddonButton aria-label="Сканувати штрихкод камерою" className="pointer-fine:hidden" onClick={onScan}>
          <ScanBarcode aria-hidden="true" />
        </AddonButton>
      )}
    </div>
  )
  if (!names) return field
  return (
    <BarcodeNames form={form} networkId={networkId} inputId={fieldProps.id} code={lookup}>
      {field}
    </BarcodeNames>
  )
}
