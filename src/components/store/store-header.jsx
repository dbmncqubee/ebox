import { useRef, useState } from 'react'
import { ScanBarcode, Search } from '@/components/icons'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { BarcodeScannerDialog } from '@/components/store/barcode-scanner-dialog'
import { useBarcodeScanner } from '@/hooks/use-barcode-scanner'
import { useTypeToFocus } from '@/hooks/use-type-to-focus'
import { cn } from '@/lib/utils'
import { useMediaQuery } from '@/hooks/use-media-query'
import { Hint } from '@/components/ui/tooltip'

/**
 * Поле пошуку товару: 40px, іконка зліва 12px від краю, до 384px завширшки.
 * onScan — праворуч ВІД поля (не в ньому) кнопка-камера 40×40 з рамкою, через 8px;
 * поле й кнопка разом — до 384px. Набір літер / цифр / символів на сторінці — одразу в це поле.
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
  // камера — лише на телефонах і планшетах (дотиковий екран); на компʼютері сканер штрихкодів пише прямо в поле (рішення власника 2026-11-19)
  const touch = useMediaQuery('(pointer: coarse)')
  // набір на клавіатурі (і ручний сканер) — одразу в це поле
  const inputRef = useRef(null)
  useTypeToFocus(inputRef)
  // ручний сканер: кожен скан — лише свій код (поле очищаємо, не дописуємо до того, що там було)
  useBarcodeScanner(
    inputRef,
    (code) => {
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
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        aria-label={label}
        inputMode={inputMode}
        onKeyDown={
          onEnter
            ? (event) => {
                if (event.key === 'Enter') {
                  event.preventDefault()
                  onEnter()
                }
              }
            : undefined
        }
        className="pl-9"
        autoComplete="off"
        spellCheck={false}
      />
    </div>
  )
  if (!onScan || !touch) return field

  return (
    <div className={className ?? 'flex w-full min-w-0 flex-1 items-center gap-2'}>
      {field}
      <Hint label="Сканувати камерою">
      <Button
        type="button"
        variant="secondary"
        size="icon"
        className="shrink-0"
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
