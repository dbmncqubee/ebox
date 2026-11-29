import { useState } from 'react'
import { ScanBarcode } from 'lucide-react'

import { BarcodeScannerDialog } from '@/components/store/barcode-scanner-dialog'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

/**
 * Кнопка-камера ВСЕРЕДИНІ поля праворуч (поле — relative, у полі справа місце: pointer-coarse:pr-10).
 * Лише на сенсорних пристроях (телефон, планшет): там у кожному полі пошуку товару — сканер штрихкодів камерою
 * (рішення власника 2026-11-29). Тло — лише при наведенні, як у кнопок у полях.
 */
export function ScanButton({ onScan, className }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button
        type="button"
        variant="bare"
        size="icon"
        className={cn('absolute inset-y-0 right-0 h-full rounded-l-none rounded-r-md text-muted-foreground hover:bg-gs-a200 hover:text-foreground pointer-fine:hidden', className)}
        aria-label="Сканувати штрихкод камерою"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        <ScanBarcode aria-hidden="true" />
      </Button>
      <BarcodeScannerDialog
        open={open}
        onOpenChange={setOpen}
        onDetected={(code) => {
          setOpen(false)
          onScan(code)
        }}
      />
    </>
  )
}
