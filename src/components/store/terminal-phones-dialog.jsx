import { useCallback, useEffect, useMemo, useState } from 'react'
import qrcode from 'qrcode-generator'
import { Loader2, Plus, Smartphone, Trash2 } from 'lucide-react'

import { Breadcrumbs } from '@/components/breadcrumbs'
import { Button } from '@/components/ui/button'
import { SEGMENT_TRACK } from '@/components/segmented'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { cn } from '@/lib/utils'
import { kasaPhones, pairCodeFor, removeKasaPhone } from '@/lib/terminal-host'
import { pairLink, spacedCode } from '@/lib/terminal-remote'

/*
 * «Телефони каси» на комп’ютері каси (власник 2026-12-10, варіант B): суму на термінал надсилає лише телефон, підключений тут.
 *   Зведення — підключені телефони сірими рядками, як термінали (кошик — відключити), останній рядок «Додати телефон»
 *   (власник 2026-12-10, варіант C: «в шапке окна где кнопка закрыть окно не может быть елементов»).
 *   «Додати телефон» → крок «Телефони каси › Новий телефон»: QR (посилання …/#/pair/КОД) і той самий код 8 знаків — ввести
 *   вручну, якщо камери немає. Код одноразовий, діє 2 хв; щойно телефон підключився — назад до списку.
 * Кожна каса окремо: телефон пам’ятає всі каси, до яких його підключили (server/terminal-phones.js).
 */

const dateFormat = new Intl.DateTimeFormat('uk', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
const POLL_MS = 2000

function QrCode({ text }) {
  const qr = qrcode(0, 'M')
  qr.addData(text)
  qr.make()
  // QR завжди чорний на білому — так його читає будь-яка камера, і в темній темі теж
  return (
    <div
      role="img"
      aria-label="QR-код для підключення телефона"
      className="size-60 rounded-lg bg-white p-3 [&>svg]:size-full"
      dangerouslySetInnerHTML={{ __html: qr.createSvgTag({ cellSize: 4, margin: 0, scalable: true }) }}
    />
  )
}

function useCountdown(until) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!until) return undefined
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [until])
  return until ? Math.max(0, Math.round((until - now) / 1000)) : 0
}

function NewPhone({ networkId, kasaId, known, onPaired }) {
  const [code, setCode] = useState(null) // { code, until } | { error }
  const left = useCountdown(code?.until)

  const issue = useCallback(async () => {
    setCode(null)
    try {
      const next = await pairCodeFor(networkId, kasaId)
      setCode({ code: next.code, until: new Date(next.expiresAt).getTime() })
    } catch (err) {
      setCode({ error: err?.message || 'Не вдалося створити код' })
    }
  }, [networkId, kasaId])

  useEffect(() => {
    issue()
  }, [issue])

  // телефон підключився — у списку новий рядок (лічильник секунд таймер опитування не перезапускає)
  const live = Boolean(code?.code) && left > 0
  useEffect(() => {
    if (!live) return undefined
    const timer = setInterval(async () => {
      const list = await kasaPhones(networkId, kasaId).catch(() => null)
      if (list && list.some((p) => !known.has(`${p.id}:${p.at}`))) onPaired(list)
    }, POLL_MS)
    return () => clearInterval(timer)
  }, [live, networkId, kasaId, known, onPaired])

  if (!code) {
    return (
      <p role="status" className="flex h-60 items-center justify-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="size-4 animate-spin" aria-hidden="true" />
        Створюємо код…
      </p>
    )
  }
  if (code.error) {
    return (
      <div role="alert" className="flex flex-col items-center gap-3 py-6 text-center">
        <p className="text-sm">{code.error}</p>
        <Button type="button" onClick={issue}>
          Спробувати ще раз
        </Button>
      </div>
    )
  }
  const expired = left === 0
  return (
    <div className="flex flex-col items-center gap-3 text-center">
      <div className={expired ? 'opacity-20' : undefined}>
        <QrCode text={pairLink(code.code)} />
      </div>
      <p className="max-w-sm text-sm text-muted-foreground">На телефоні: «Каса» → кнопка з карткою → «Підключити до термінала» — і наведіть камеру. Або введіть код:</p>
      <p className="text-2xl font-semibold tracking-widest tabular-nums" aria-label={`Код ${code.code.split('').join(' ')}`}>
        {spacedCode(code.code)}
      </p>
      {expired ? (
        <div className="flex flex-col items-center gap-3">
          <p className="text-sm text-muted-foreground">Код застарів</p>
          <Button type="button" onClick={issue}>
            Новий код
          </Button>
        </div>
      ) : (
        <p className="text-xs text-muted-foreground tabular-nums" aria-live="off">
          Код діє ще {Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')} · один телефон
        </p>
      )}
    </div>
  )
}

export function TerminalPhonesDialog({ open, onOpenChange, networkId, kasaId, kasaName, terminalName }) {
  const [adding, setAdding] = useState(false)
  const [phones, setPhones] = useState(null) // null — завантажуємо; { error } — не вдалося
  const [removing, setRemoving] = useState('')

  const load = useCallback(async () => {
    try {
      setPhones(await kasaPhones(networkId, kasaId))
    } catch (err) {
      setPhones({ error: err?.message || 'Не вдалося завантажити телефони' })
    }
  }, [networkId, kasaId])

  useEffect(() => {
    if (!open) return
    setAdding(false)
    setPhones(null)
    load()
  }, [open, load])

  const onPaired = useCallback((list) => {
    setPhones(list)
    setAdding(false)
  }, [])

  const remove = async (id) => {
    setRemoving(id)
    try {
      await removeKasaPhone(networkId, kasaId, id)
      await load()
    } finally {
      setRemoving('')
    }
  }

  const list = Array.isArray(phones) ? phones : []
  // той самий телефон підключили ще раз — новий час, теж «підключився»
  const known = useMemo(() => new Set((Array.isArray(phones) ? phones : []).map((p) => `${p.id}:${p.at}`)), [phones])

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="sm:max-w-lg"
        // фокус — на самому вікні: без синьої рамки на кошику першого телефона при відкритті
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          event.currentTarget.focus()
        }}
      >
        <DialogHeader>
          {adding ? (
            <>
              <DialogTitle className="sr-only">Новий телефон</DialogTitle>
              <Breadcrumbs className="-my-0.5" items={[{ label: 'Телефони каси', onClick: () => setAdding(false) }, { label: 'Новий телефон' }]} />
            </>
          ) : (
            <DialogTitle className="min-w-0 truncate">Телефони каси «{kasaName}»</DialogTitle>
          )}
        </DialogHeader>
        {adding ? (
          <NewPhone networkId={networkId} kasaId={kasaId} known={known} onPaired={onPaired} />
        ) : (
          <div className="flex flex-col gap-3">
            <p className="text-sm text-muted-foreground">Лише ці телефони можуть надсилати суму на термінал {terminalName}.</p>
            {phones === null && (
              <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
                <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                Завантажуємо…
              </p>
            )}
            {phones?.error && (
              <p role="alert" className="text-sm text-destructive">
                {phones.error}
              </p>
            )}
            {Array.isArray(phones) && (
              <ul aria-label="Підключені телефони" className={cn('flex flex-col gap-1 rounded-md p-1', SEGMENT_TRACK)}>
                {list.map((phone) => (
                  <li key={phone.id} className="flex min-h-12 items-center gap-2 rounded-sm py-1 pr-1 pl-3">
                    <Smartphone className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                    <span className="flex min-w-0 flex-1 flex-col gap-1">
                      <span className="truncate text-sm font-medium text-foreground">{phone.userName || 'Працівник'}</span>
                      <span className="truncate text-xs text-muted-foreground">
                        {[phone.deviceName, `підключено ${dateFormat.format(new Date(phone.at))}`, phone.active ? '' : 'немає права продавати в цьому магазині'].filter(Boolean).join(' · ')}
                      </span>
                    </span>
                    <Button
                      type="button"
                      variant="bare"
                      size="icon"
                      className="rounded-sm text-muted-foreground hover:text-gs-red-fg"
                      disabled={removing === phone.id}
                      onClick={() => remove(phone.id)}
                      aria-label={`Відключити телефон «${phone.userName || 'Працівник'}»`}
                    >
                      {removing === phone.id ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Trash2 aria-hidden="true" />}
                    </Button>
                  </li>
                ))}
                {/* «Додати телефон» — останнім рядком списку (власник 2026-12-10, варіант C: у шапці біля хрестика кнопок не буває) */}
                <li>
                  <button
                    type="button"
                    onClick={() => setAdding(true)}
                    className="flex min-h-12 w-full items-center gap-2 rounded-sm px-3 py-2 text-left font-medium text-muted-foreground outline-none transition-colors hover:bg-gs-a200 hover:text-foreground focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-gs-blue"
                  >
                    <Plus className="size-4 shrink-0" aria-hidden="true" />
                    <span className="flex min-w-0 flex-1 flex-col gap-1">
                      <span className="truncate text-sm">Додати телефон</span>
                      <span className="truncate text-xs font-normal text-muted-foreground">QR-код або код з 8 знаків</span>
                    </span>
                  </button>
                </li>
              </ul>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
