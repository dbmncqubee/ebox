import { useEffect, useState } from 'react'
import { AlertCircle, CheckCircle2, Loader2, Send } from '@/components/icons'

import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { formatUah } from '@/lib/currencies'
import { submitDeclaration } from '@/lib/declaration'

/**
 * «Подати в ДПС» — подання декларації прямо з EBox (як у банківських застосунках), DPS-FILING.md.
 * Відкрили вікно → сервер одразу збирає документ: підпис ключем КЕП власника + шифрування на ДПС, НІЧОГО не
 * надсилаючи (так видно, що ключ і документ у порядку). Дані декларації — коротко; попередження, що це
 * юридично значуща дія. Надсилає лише кнопка «Подати в ДПС» (кожне подання — окремим підтвердженням).
 * Відповідь ДПС: прийнято до обробки (квитанція № 1) або помилка — показуємо й записуємо в історію (onResult).
 */
export function SubmitDialog({ record, open, onOpenChange, onResult }) {
  const d = record.declaration
  const [check, setCheck] = useState({ state: 'checking', message: '' }) // checking | ready | error
  const [sending, setSending] = useState(false)
  const [result, setResult] = useState(null)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!open) return
    let alive = true
    setCheck({ state: 'checking', message: '' })
    setResult(null)
    setError('')
    submitDeclaration({ networkId: record.networkId, xml: d.xml, fileName: d.fileName, dryRun: true })
      .then(() => alive && setCheck({ state: 'ready', message: '' }))
      .catch((err) => alive && setCheck({ state: 'error', message: err?.message || 'Не вдалося підготувати документ' }))
    return () => {
      alive = false
    }
  }, [open, record.id])

  const send = async () => {
    setSending(true)
    setError('')
    try {
      const reply = await submitDeclaration({ networkId: record.networkId, xml: d.xml, fileName: d.fileName, confirm: true })
      setResult(reply)
      onResult(reply)
    } catch (err) {
      setError(err?.message || 'Не вдалося подати декларацію')
    } finally {
      setSending(false)
    }
  }

  const ok = result?.status === 'OK'
  const rows = [
    ['Платник', `ФОП ${String(d.details?.name ?? '').replace(/^ФОП\s+/i, '')}`],
    ['РНОКПП', d.details?.tin],
    ['Період', record.period.label],
    ['Дохід', formatUah(record.totals?.net ?? 0)],
    ['Єдиний податок', formatUah(record.totals?.tax ?? 0)],
    ['Військовий збір', formatUah(record.totals?.levy ?? 0)],
  ]

  return (
    <Dialog open={open} onOpenChange={(value) => !sending && onOpenChange(value)}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{result ? (ok ? 'Декларацію надіслано' : 'ДПС не прийняла документ') : 'Подати декларацію в ДПС'}</DialogTitle>
          {!result && <DialogDescription>Декларацію буде підписано вашим ключем КЕП і надіслано в Електронний кабінет ДПС. Це юридично значуща дія — перевірте дані.</DialogDescription>}
        </DialogHeader>

        {result ? (
          ok ? (
            <Alert>
              <CheckCircle2 aria-hidden="true" />
              <AlertDescription>
                {result.message}. Квитанцію № 1 (документ доставлено) отримано. Квитанцію № 2 — прийнято чи ні — ДПС надішле в Електронний кабінет, зазвичай протягом доби.
              </AlertDescription>
            </Alert>
          ) : (
            <Alert variant="destructive">
              <AlertCircle aria-hidden="true" />
              <AlertDescription>{result.message}</AlertDescription>
            </Alert>
          )
        ) : (
          <>
            <dl className="flex flex-col divide-y overflow-hidden surface rounded-2xl text-sm">
              {rows.map(([label, value]) => (
                <div key={label} className="flex gap-4 px-4 py-3">
                  <dt className="w-36 shrink-0 text-muted-foreground">{label}</dt>
                  <dd className="min-w-0 flex-1 break-words tabular-nums">{value}</dd>
                </div>
              ))}
            </dl>
            {check.state === 'checking' && (
              <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
                <Loader2 className="size-4 shrink-0 animate-spin" aria-hidden="true" />
                Готуємо документ: підпис ключем КЕП і шифрування…
              </p>
            )}
            {check.state === 'ready' && !error && (
              <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
                <CheckCircle2 className="size-4 shrink-0 text-primary" aria-hidden="true" />
                Документ підписано й зашифровано — готово до подання
              </p>
            )}
            {(check.state === 'error' || error) && (
              <Alert variant="destructive">
                <AlertCircle aria-hidden="true" />
                <AlertDescription>{error || check.message}</AlertDescription>
              </Alert>
            )}
          </>
        )}

        <DialogFooter>
          {result ? (
            <Button type="button" className="max-sm:flex-1" onClick={() => onOpenChange(false)}>
              Готово
            </Button>
          ) : (
            <>
              <Button type="button" variant="secondary" className="max-sm:flex-1" disabled={sending} onClick={() => onOpenChange(false)}>
                Скасувати
              </Button>
              <Button type="button" className="max-sm:flex-1" disabled={check.state !== 'ready' || sending} onClick={send}>
                {sending ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Send aria-hidden="true" />}
                {sending ? 'Надсилаємо…' : 'Подати в ДПС'}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
