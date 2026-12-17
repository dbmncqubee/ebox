import { useEffect, useRef, useState } from 'react'
import { ScanBarcode, Search, X } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { FIELD_BUTTON, FIELD_BUTTON_END } from '@/components/field-button'
import { BarcodeScannerDialog } from '@/components/store/barcode-scanner-dialog'
import { useBarcodeScanner } from '@/hooks/use-barcode-scanner'
import { useIsMobile } from '@/hooks/use-mobile'
import { useTypeToFocus } from '@/hooks/use-type-to-focus'
import { cn } from '@/lib/utils'

/**
 * Поле пошуку товару: 40px, іконка зліва 12px від краю, до 384px завширшки.
 * onScan — кнопка-камера ВСЕРЕДИНІ поля праворуч (як у полі «Штрихкод» вікна товару), лише на сенсорних
 * пристроях (телефон, планшет; рішення власника 2026-11-29); ✕ «Очистити» — ліворуч від неї. Набір літер / цифр / символів на сторінці — одразу в це поле.
 *
 * Пошук — лише за Enter (рішення власника 2026-11-20): поки набираєте, список не змінюється (на тисячах товарів
 * не гальмує); Enter — шукаємо набране (onChange), текст лишається в полі. Праворуч у полі — лише «✕» (видно, коли
 * поле не порожнє): стирає текст і скидає пошук. Плашки «запит ✕» більше немає (рішення власника 2026-11-20).
 * value — запит, за яким зараз шукаємо.
 */
export function SearchField({
  value,
  onChange,
  className,
  placeholder = 'Назва, артикул або штрихкод',
  label = 'Пошук товару',
  // Enter у полі (сканер штрихкодів надсилає код і Enter)
  onEnter,
  // скан: кнопка-камера праворуч від поля і ручний сканер → onScan(код, { source: 'camera' | 'scanner' });
  // скан ЗАМІНЮЄ вміст поля (а не дописує), кожен скан шукає лише свій код
  onScan,
  // сканер камерою не закривається після коду (каса, документи); scanBottom(close) — що внизу сканера (каса: «Кошик · N»)
  scanContinuous = false,
  scanBottom = null,
  // ref на саме поле — щоб повернути в нього фокус (каса: після марки акцизу)
  fieldRef = null,
}) {
  const [scanning, setScanning] = useState(false)
  const isMobile = useIsMobile()
  // те, що в полі; Enter — стає пошуком (текст лишається)
  const [draft, setDraft] = useState(() => String(value ?? ''))
  // пошук скинули чи замінили ззовні (скан, перехід) — поле показує те саме
  useEffect(() => {
    setDraft(String(value ?? ''))
  }, [value])
  // набір на клавіатурі (і ручний сканер) — одразу в це поле
  const inputRef = useRef(null)
  useEffect(() => {
    if (fieldRef) fieldRef.current = inputRef.current
  })
  useTypeToFocus(inputRef)
  // «— Enter» у підказці — лише коли вміщається (праворуч відкрито панель — поле вужче): слово не обрізаємо
  const [roomy, setRoomy] = useState(true)
  useEffect(() => {
    const input = inputRef.current
    const pen = document.createElement('canvas').getContext('2d')
    const measure = () => {
      const css = getComputedStyle(input)
      pen.font = css.font
      setRoomy(pen.measureText(`${placeholder} — Enter`).width + 4 <= input.clientWidth - parseFloat(css.paddingLeft) - parseFloat(css.paddingRight))
    }
    const observer = new ResizeObserver(measure)
    observer.observe(input)
    return () => observer.disconnect()
  }, [placeholder])
  // ручний сканер: кожен скан — лише свій код (поле очищаємо, не дописуємо до того, що там було)
  useBarcodeScanner(
    inputRef,
    (code) => {
      setDraft('')
      onChange('')
      onScan?.(code, { source: 'scanner' })
    },
    Boolean(onScan)
  )
  const field = (
    <div className={cn('relative', onScan ? 'w-full min-w-0 flex-1' : (className ?? 'relative w-full min-w-0 flex-1'))}>
      <Search
        className="pointer-events-none absolute top-1/2 left-3 z-10 size-4 -translate-y-1/2 text-muted-foreground"
        aria-hidden="true"
      />
      <Input
        ref={inputRef}
        type="search"
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        // телефон: без «— Enter» — підказка не вміщалась, а на клавіатурі й так кнопка «пошук»
        placeholder={isMobile || !roomy ? placeholder : `${placeholder} — Enter`}
        aria-label={label}
        // пошук — без фільтра цифр: фіскальний номер офлайн-чека з крапками («123.4.5678»), назви, артикули
        filter={false}
        enterKeyHint="search"
        onKeyDown={(event) => {
          if (event.key !== 'Enter') return
          event.preventDefault()
          const text = draft.trim()
          // порожнє поле + Enter — показати все
          if (!text) {
            if (String(value ?? '').trim()) onChange('')
            return
          }
          onChange(text)
          onEnter?.(text)
        }}
        className={cn('pl-9 [&::-webkit-search-cancel-button]:hidden', draft && 'pr-10', onScan && (draft ? 'pointer-coarse:pr-19' : 'pointer-coarse:pr-10'))}
        autoComplete="off"
        spellCheck={false}
      />
      {draft && (
        // «✕» — стерти поле й скинути пошук; видно, лише коли в полі щось є
        <Button
          type="button"
          variant="bare"
          size="icon"
          onClick={() => {
            setDraft('')
            if (String(value ?? '').trim()) onChange('')
            inputRef.current?.focus()
          }}
          aria-label="Очистити пошук"
          className={cn(FIELD_BUTTON, FIELD_BUTTON_END, onScan && 'pointer-coarse:right-10')}
        >
          <X aria-hidden="true" />
        </Button>
      )}
      {onScan && (
        // камера — кнопка в полі праворуч (28×28, 4px від країв); тло лише при наведенні
        <Button
          type="button"
          variant="bare"
          size="icon"
          className={cn(FIELD_BUTTON, FIELD_BUTTON_END, 'pointer-fine:hidden')}
          aria-label="Сканувати штрихкод камерою"
          aria-haspopup="dialog"
          onClick={() => setScanning(true)}
        >
          <ScanBarcode aria-hidden="true" />
        </Button>
      )}
    </div>
  )
  if (!onScan) return field

  return (
    <div className={className ?? 'flex w-full min-w-0 flex-1 items-center gap-3'}>
      {field}
      <BarcodeScannerDialog
        open={scanning}
        onOpenChange={setScanning}
        continuous={scanContinuous}
        bottom={scanBottom}
        onDetected={(code) => {
          // onScan → false: треба вибрати в списку (кілька товарів з артикулом) — сканер закривається;
          // → { name, price, note } чи { error } — картка внизу камери (що знайдено чи чому не додано)
          const keep = onScan(code, { source: 'camera' })
          if (!scanContinuous || keep === false) setScanning(false)
          return keep
        }}
      />
    </div>
  )
}
