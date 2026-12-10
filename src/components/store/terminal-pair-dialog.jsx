import { useEffect, useState } from 'react'
import { Camera, Loader2, Usb, Wifi } from 'lucide-react'

import { BarcodeScannerDialog } from '@/components/store/barcode-scanner-dialog'
import { PinInput } from '@/components/profile-unlock'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { showNotice } from '@/lib/notices'
import { terminalAddress } from '@/lib/terminal'
import { pairPhone } from '@/lib/terminal-remote'

/*
 * «Підключити до термінала» з телефона (власник 2026-12-10, варіант B): кроки — на комп’ютері каси «Телефони каси» →
 * «Додати телефон», тут — «Сканувати QR» (камера) або код з екрана комп’ютера вручну. Підключено — до цієї каси назавжди
 * (поки не відключать на комп’ютері, людина не вийде з профілю чи не змінить пароль).
 * Код — 6 цифр клітинками з тире посередині «123–456» (власник 2026-12-10: «каждый символ в своей поле», «после 3 первых
 * символов тире автоматически»): набрали 6 — підключаємо самі, окремої кнопки немає.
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
      setCode('')
    } finally {
      setBusy(false)
    }
  }

  const Icon = terminal?.connection === 'usb' ? Usb : Wifi
  return (
    <>
      <Dialog open={Boolean(kasa) && !scanning} onOpenChange={onOpenChange}>
        <DialogContent
          className="sm:max-w-md"
          // без клавіатури при відкритті: спершу — «Сканувати QR»; клітинки коду — натиснути
          onOpenAutoFocus={(event) => {
            event.preventDefault()
            event.currentTarget.focus()
          }}
        >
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
            <div className="flex flex-col gap-2">
              <span id="pair-code-label" className="text-sm font-medium">
                Код з екрана комп’ютера
              </span>
              <PinInput value={code} onChange={(next) => (setCode(next), setError(''))} onComplete={submit} disabled={busy} invalid={Boolean(error)} label="Код з екрана комп’ютера" length={6} reveal split={3} autoFocus={false} />
              {error && (
                <p role="alert" className="text-sm text-destructive">
                  {error}
                </p>
              )}
            </div>
          </form>
          <DialogFooter>
            <Button type="button" disabled={busy} onClick={() => setScanning(true)}>
              {busy ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Camera aria-hidden="true" />}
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
