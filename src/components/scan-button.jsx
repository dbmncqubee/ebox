import { useState } from 'react'
import { ScanBarcode } from 'lucide-react'

import { BarcodeScannerDialog } from '@/components/store/barcode-scanner-dialog'
import { Button } from '@/components/ui/button'
import { FIELD_BUTTON, FIELD_BUTTON_END } from '@/components/field-button'
import { cn } from '@/lib/utils'

/**
 * Кнопка-камера ВСЕРЕДИНІ поля праворуч (поле — relative, у полі справа місце: pointer-coarse:pr-10); вигляд — components/field-button.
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
        className={cn(FIELD_BUTTON, FIELD_BUTTON_END, 'pointer-fine:hidden', className)}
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
