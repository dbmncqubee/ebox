import { useEffect, useState } from 'react'
import { Camera, Loader2, Usb, Wifi } from 'lucide-react'

import { BarcodeScannerDialog } from '@/components/store/barcode-scanner-dialog'
import { FormField } from '@/components/form-field'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { showNotice } from '@/lib/notices'
import { terminalAddress } from '@/lib/terminal'
import { pairPhone } from '@/lib/terminal-remote'

/*
 * «Підключити до термінала» з телефона (власник 2026-12-10, варіант B): кроки — на комп’ютері каси «Телефони каси» →
 * «Додати телефон», тут — «Сканувати QR» (камера) або код з екрана комп’ютера вручну. Підключено — до цієї каси назавжди
 * (поки не відключать на комп’ютері, людина не вийде з профілю чи не змінить пароль).
 */

const Step = ({ n, children }) => (
  <li className="flex items-start gap-3 text-sm">
    <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-gs-a200 text-xs font-semibold tabular-nums">{n}</span>
    <span className="pt-0.5 text-muted-foreground">{children}</span>
  </li>
)

export function TerminalPairDialog({ kasa, onOpenChange, onPaired }) {
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [scanning, setScanning] = useState(false)
  const terminal = kasa?.terminal ?? kasa?.lastTerminal

  useEffect(() => {
    if (!kasa) return
    setCode('')
    setError('')
    setBusy(false)
  }, [kasa])

  const submit = async (value) => {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const done = await pairPhone(value)
      showNotice({ title: 'Телефон підключено', text: `Каса «${done.kasaName}» — сума з телефона тепер іде на її термінал.` })
      onPaired?.(done)
    } catch (err) {
      setError(err?.message || 'Не вдалося підключити')
    } finally {
      setBusy(false)
    }
  }

  const Icon = terminal?.connection === 'usb' ? Usb : Wifi
  return (
    <>
      <Dialog open={Boolean(kasa) && !scanning} onOpenChange={onOpenChange}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Термінал каси «{kasa?.name}»</DialogTitle>
          </DialogHeader>
          <form
            id="terminal-pair"
            className="flex flex-col gap-3"
            onSubmit={(event) => {
              event.preventDefault()
              submit(code)
            }}
          >
            {terminal && (
              <div className="flex items-center gap-3 rounded-md bg-gs-a200 p-3">
                <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                <span className="flex min-w-0 flex-col gap-1">
                  <span className="truncate text-sm font-medium">{terminal.name || terminalAddress(terminal)}</span>
                  <span className="text-xs text-muted-foreground">Цей телефон ще не підключено</span>
                </span>
              </div>
            )}
            <ol className="flex flex-col gap-3">
              <Step n={1}>На комп’ютері каси: кнопка з карткою → «Телефони каси» → «Додати телефон»</Step>
              <Step n={2}>Тут — «Сканувати QR» і наведіть камеру. Або введіть код з екрана</Step>
            </ol>
            <FormField id="pair-code" label="Код з екрана комп’ютера" error={error}>
              {(field) => (
              <Input
                {...field}
                value={code}
                onChange={(event) => setCode(event.target.value.toUpperCase())}
                placeholder="XXXX XXXX"
                autoComplete="one-time-code"
                autoCapitalize="characters"
                spellCheck={false}
                maxLength={12}
                className="tracking-widest uppercase tabular-nums"
              />
              )}
            </FormField>
          </form>
          <DialogFooter>
            <Button type="submit" form="terminal-pair" variant="secondary" disabled={busy || code.replace(/[\s-]/g, '').length < 8}>
              {busy && <Loader2 className="animate-spin" aria-hidden="true" />}
              Підключити за кодом
            </Button>
            <Button type="button" disabled={busy} onClick={() => setScanning(true)}>
              <Camera aria-hidden="true" />
              Сканувати QR
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <BarcodeScannerDialog
        qr
        open={scanning}
        onOpenChange={setScanning}
        onDetected={(text) => {
          setScanning(false)
          submit(text)
          return { name: 'Підключаємо…' }
        }}
      />
    </>
  )
}
