import { useRef, useState } from 'react'
import { ScanBarcode, Search, X } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { BarcodeScannerDialog } from '@/components/store/barcode-scanner-dialog'
import { useBarcodeScanner } from '@/hooks/use-barcode-scanner'
import { useTypeToFocus } from '@/hooks/use-type-to-focus'
import { cn } from '@/lib/utils'
import { Hint } from '@/components/ui/tooltip'

/**
 * Поле пошуку товару: 40px, іконка зліва 12px від краю, до 384px завширшки.
 * onScan — праворуч ВІД поля (не в ньому) кнопка-камера 40×40 з рамкою, через 8px;
 * поле й кнопка разом — до 384px. Набір літер / цифр / символів на сторінці — одразу в це поле.
 *
 * Пошук — лише за Enter (рішення власника 2026-11-20): поки набираєте, список не змінюється (на тисячах товарів
 * не гальмує); Enter — шукаємо набране (onChange), а поле одразу порожнє для наступного запиту. Що шукаємо зараз —
 * плашка праворуч у полі «запит ✕» (натиснути — скинути пошук). value — запит, за яким зараз шукаємо.
 */
export function SearchField({
  value,
  onChange,
  className,
  placeholder = 'Пошук за артикулом, кодом або назвою',
  label = 'Пошук товару',
  inputMode,
  // Enter у полі (сканер штрихкодів надсилає код і Enter)
  onEnter,
  // скан: кнопка-камера праворуч від поля і ручний сканер → onScan(код, { source: 'camera' | 'scanner' });
  // скан ЗАМІНЮЄ вміст поля (а не дописує), кожен скан шукає лише свій код
  onScan,
}) {
  const [scanning, setScanning] = useState(false)
  // те, що набирають зараз (ще не пошук); Enter — стає пошуком, поле порожніє
  const [draft, setDraft] = useState('')
  const active = String(value ?? '').trim()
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
    <div className={cn('relative', onScan ? 'min-w-0 flex-1' : (className ?? 'relative w-full min-w-0 flex-1'))}>
      <Search
        className="pointer-events-none absolute top-1/2 left-3 z-10 size-4 -translate-y-1/2 text-muted-foreground"
        aria-hidden="true"
      />
      <Input
        ref={inputRef}
        type="search"
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        placeholder={active ? 'Новий пошук — Enter' : `${placeholder} — Enter`}
        aria-label={label}
        inputMode={inputMode}
        enterKeyHint="search"
        onKeyDown={(event) => {
          if (event.key !== 'Enter') return
          event.preventDefault()
          const text = draft.trim()
          // порожнє поле + Enter — нічого не робимо (пошук скидає плашка «✕»)
          if (!text) return
          setDraft('')
          onChange(text)
          onEnter?.(text)
        }}
        className={cn('pl-9', active && 'pr-[min(50%,12rem)]')}
        autoComplete="off"
        spellCheck={false}
      />
      {active && (
        // за чим шукаємо зараз — натиснули — пошук скинуто
        <button
          type="button"
          onClick={() => {
            onChange('')
            inputRef.current?.focus()
          }}
          aria-label={`Скинути пошук «${active}»`}
          title="Скинути пошук"
          className="absolute top-1/2 right-1.5 flex h-7 max-w-[min(50%,12rem)] -translate-y-1/2 cursor-pointer items-center gap-1 rounded-md bg-(--btn-bg) pr-1.5 pl-2 text-xs font-medium shadow-(--lift) outline-none hover:bg-(--btn-bg-hover) focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span className="truncate">{active}</span>
          <X className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
        </button>
      )}
    </div>
  )
  if (!onScan) return field

  return (
    <div className={className ?? 'flex w-full min-w-0 flex-1 items-center gap-2'}>
      {field}
      <Hint label="Сканувати камерою">
      <Button
        type="button"
        variant="secondary"
        size="icon"
        className="shrink-0 pointer-fine:hidden"
        aria-label="Сканувати штрихкод камерою"
        aria-haspopup="dialog"
        onClick={() => setScanning(true)}
      >
        <ScanBarcode aria-hidden="true" />
      </Button>
      </Hint>
      <BarcodeScannerDialog
        open={scanning}
        onOpenChange={setScanning}
        onDetected={(code) => {
          setScanning(false)
          onScan(code, { source: 'camera' })
        }}
      />
    </div>
  )
}
