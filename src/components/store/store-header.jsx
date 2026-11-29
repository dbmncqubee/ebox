import { useEffect, useRef, useState } from 'react'
import { ScanBarcode, Search, X } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { BarcodeScannerDialog } from '@/components/store/barcode-scanner-dialog'
import { useBarcodeScanner } from '@/hooks/use-barcode-scanner'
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
  placeholder = 'Пошук за назвою, артикулом або штрихкодом',
  label = 'Пошук товару',
  inputMode,
  // Enter у полі (сканер штрихкодів надсилає код і Enter)
  onEnter,
  // скан: кнопка-камера праворуч від поля і ручний сканер → onScan(код, { source: 'camera' | 'scanner' });
  // скан ЗАМІНЮЄ вміст поля (а не дописує), кожен скан шукає лише свій код
  onScan,
  // сканер камерою не закривається після коду (каса, документи); scanBottom(close) — що внизу сканера (каса: «Кошик · N»)
  scanContinuous = false,
  scanBottom = null,
}) {
  const [scanning, setScanning] = useState(false)
  // те, що в полі; Enter — стає пошуком (текст лишається)
  const [draft, setDraft] = useState(() => String(value ?? ''))
  // пошук скинули чи замінили ззовні (скан, перехід) — поле показує те саме
  useEffect(() => {
    setDraft(String(value ?? ''))
  }, [value])
  // набір на клавіатурі (і ручний сканер) — одразу в це поле
  const inputRef = useRef(null)
  useTypeToFocus(inputRef)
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
        placeholder={`${placeholder} — Enter`}
        aria-label={label}
        inputMode={inputMode}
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
        className={cn('pl-9 [&::-webkit-search-cancel-button]:hidden', draft && 'pr-9', onScan && (draft ? 'pointer-coarse:pr-18' : 'pointer-coarse:pr-10'))}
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
          className={cn('absolute top-1/2 right-0 size-8 -translate-y-1/2 rounded-md text-muted-foreground hover:bg-transparent hover:text-foreground dark:hover:bg-transparent', onScan && 'pointer-coarse:right-9')}
        >
          <X aria-hidden="true" />
        </Button>
      )}
      {onScan && (
        // камера — у полі праворуч, на всю його висоту; тло лише при наведенні (як кнопки в полях)
        <Button
          type="button"
          variant="bare"
          size="icon"
          className="absolute inset-y-0 right-0 h-full rounded-l-none rounded-r-md text-muted-foreground hover:bg-gs-a200 hover:text-foreground pointer-fine:hidden"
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
          // onScan → false: треба вибрати в списку (кілька товарів з артикулом) — сканер закривається
          const keep = onScan(code, { source: 'camera' })
          if (!scanContinuous || keep === false) setScanning(false)
        }}
      />
    </div>
  )
}
