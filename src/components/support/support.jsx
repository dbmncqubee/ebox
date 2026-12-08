import { useEffect, useId, useRef, useState, useSyncExternalStore } from 'react'
import { matchPath, useLocation } from 'react-router-dom'
import { Check, Copy, ExternalLink, LifeBuoy, Mail, Send } from 'lucide-react'

import { FieldRow, FormBox, SettingRow } from '@/components/list-box'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { useAuth } from '@/hooks/use-auth'
import { useNetworks } from '@/hooks/use-networks'
import { apiFetch } from '@/lib/api'
import { getAccountToken } from '@/lib/auth'
import { showNotice } from '@/lib/notices'
import { cn } from '@/lib/utils'

/*
 * «Підтримка» — звернення прямо з EBox на support@ebox.org.ua (власник 2026-12-08: «мне нравится вариант а но на сайте сделай
 * как в варианте с»; «с сайта и программы можно написать сразу … нужна только почта если авторизован то почта не нужна»).
 *   Програма (варіант A): пункт «Підтримка» внизу лівої панелі (вузька панель — значок, телефон — рядок шторки «Ще») → вікно:
 *     повідомлення, пошта з «Скопіювати», коли відповідаємо, питання й відповіді; «Надіслати». Пошти не питаємо — з акаунта.
 *   Сайт (варіант C): «Підтримка» в шапці й підвалі головної → розділ перед закликом: ліворуч пошта, праворуч форма;
 *     без входу — «Ваша пошта» + повідомлення, увійшли — лише повідомлення.
 * Сервер (server/support.js): звернення — у базу, потім лист від noreply@ на support@ з «Відповісти» на пошту людини.
 */
export const SUPPORT_EMAIL = 'support@ebox.org.ua'
// ЗАГЛУШКА: час відповіді — підтвердити з власником
export const REPLY_TIME = 'У робочі дні, протягом дня'
// часті питання — на головній (прокручує до «Питань» сама, ?to=faq); програма для Windows — у браузері, на сайті
const FAQ_URL = typeof window !== 'undefined' && window.ebox?.desktop ? 'https://ebox.org.ua/#/welcome?to=faq' : '#/welcome?to=faq'

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/

/** Мережа, з якої пишуть: з адреси сторінки (вікно відкрите поверх неї). */
function useSenderNetwork() {
  const { pathname } = useLocation()
  const networks = useNetworks()
  const id = matchPath('/networks/:networkId/*', pathname)?.params.networkId
  return networks.find((n) => n.id === id) ?? null
}

/**
 * Надіслати звернення (POST /api/support). Увійшли — з токеном (пошта й ім’я — з акаунта на сервері), інакше — email.
 * website — поле-пастка для роботів (у людей порожнє).
 */
async function sendSupport({ user, email, message, network, website = '' }) {
  return apiFetch('/api/support', {
    token: user ? getAccountToken(user.id) : undefined,
    timeout: 20_000,
    body: {
      message: message.trim(),
      email: user ? undefined : email.trim(),
      networkId: network?.id,
      source: window.ebox?.desktop ? 'desktop' : 'site',
      // адреса сторінки без параметрів (там можуть бути токени запрошень)
      page: `${location.hash.split('?')[0] || '/'}`,
      website,
    },
  })
}

/** Кнопка «Скопіювати» пошту: 1,5 с — «Скопійовано» з галочкою (ширина та сама — нічого не стрибає). */
export function CopyEmailButton({ className }) {
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    if (!copied) return
    const t = setTimeout(() => setCopied(false), 1500)
    return () => clearTimeout(t)
  }, [copied])
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(SUPPORT_EMAIL)
      setCopied(true)
    } catch {
      // буфер недоступний — адресу видно поруч, її можна виділити
    }
  }
  const Icon = copied ? Check : Copy
  return (
    <Button type="button" variant="secondary" onClick={copy} className={cn('min-w-36', className)}>
      <Icon aria-hidden="true" />
      <span aria-live="polite">{copied ? 'Скопійовано' : 'Скопіювати'}</span>
    </Button>
  )
}

const TEXTAREA =
  'min-h-28 w-full min-w-0 resize-y rounded-md bg-gs-field px-4 py-2.5 text-sm text-gs-1000 transition-colors outline-none placeholder:text-gs-700 hover:bg-gs-field-hover focus-visible:bg-gs-field-hover'

/** Поле-пастка для роботів: людям не видно й читачу екрана теж; заповнене — сервер мовчки відкидає звернення. */
function Honeypot({ value, onChange }) {
  return (
    <div aria-hidden="true" className="pointer-events-none absolute -left-[9999px] size-px overflow-hidden">
      <label>
        Сайт
        <input type="text" name="website" tabIndex={-1} autoComplete="off" value={value} onChange={(e) => onChange(e.target.value)} />
      </label>
    </div>
  )
}

/* ---------- програма: вікно «Підтримка» з пункту лівої панелі ---------- */

const listeners = new Set()
let dialogOpen = false
const setDialog = (value) => {
  dialogOpen = value
  listeners.forEach((l) => l())
}
const subscribeDialog = (l) => {
  listeners.add(l)
  return () => listeners.delete(l)
}
/** Відкрити вікно «Підтримка» з будь-якого місця програми. */
export const openSupport = () => setDialog(true)

/** Вміст вікна: повідомлення → «Надіслати»; нижче — пошта, коли відповідаємо, питання й відповіді. */
function SupportDialogBody() {
  const id = useId()
  const { currentUser: user } = useAuth()
  const network = useSenderNetwork()
  const fieldRef = useRef(null)
  const [message, setMessage] = useState('')
  const [email, setEmail] = useState('')
  const [website, setWebsite] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null) // { field?, text }
  // відкрили — курсор одразу в полі повідомлення
  useEffect(() => fieldRef.current?.focus(), [])

  const ready = message.trim().length >= 2 && (user || EMAIL.test(email.trim()))
  const send = async (event) => {
    event.preventDefault()
    if (!ready || busy) return
    setBusy(true)
    setError(null)
    try {
      await sendSupport({ user, email, message, network, website })
      setDialog(false)
      // «що сталося і де» — після того, як вікно закрилось
      showNotice({ title: 'Звернення надіслано', text: `Відповімо на ${user?.email ?? email.trim()}.` })
    } catch (err) {
      setError({ field: err?.field, text: err?.message || 'Не вдалося надіслати. Спробуйте ще раз.' })
      setBusy(false)
    }
  }

  return (
    <>
      <form id={`${id}-form`} onSubmit={send} noValidate className="relative">
        <Honeypot value={website} onChange={setWebsite} />
        <FormBox>
          {!user && (
            <FieldRow id={`${id}-email`} label="Ваша пошта" hint="Сюди прийде відповідь" error={error?.field === 'email' ? error.text : null}>
              {(props) => <Input {...props} type="email" autoComplete="email" inputMode="email" placeholder="name@example.com" value={email} onChange={(e) => setEmail(e.target.value)} />}
            </FieldRow>
          )}
          <FieldRow
            id={`${id}-message`}
            label="Повідомлення"
            hint={user ? <span className="break-all">Відповімо на {user.email}</span> : 'Що сталося і де — так відповімо швидше'}
            error={error?.field === 'message' ? error.text : null}
          >
            {(props) => (
              <textarea
                {...props}
                ref={fieldRef}
                rows={4}
                maxLength={4000}
                className={TEXTAREA}
                placeholder="Опишіть питання"
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                onKeyDown={(e) => {
                  // Ctrl+Enter — надіслати
                  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) send(e)
                }}
              />
            )}
          </FieldRow>
          <SettingRow label={<span className="select-all">{SUPPORT_EMAIL}</span>} hint="Або напишіть зі своєї пошти" inline control={<CopyEmailButton />} />
          <SettingRow label="Коли відповідаємо" hint={REPLY_TIME} />
          <SettingRow
            label="Питання й відповіді"
            hint="Каса, ключ КЕП, перенесення товарів, робота без ДПС"
            inline
            control={
              <Button asChild variant="secondary">
                <a href={FAQ_URL} target="_blank" rel="noreferrer">
                  Відкрити
                  <ExternalLink aria-hidden="true" />
                </a>
              </Button>
            }
          />
        </FormBox>
      </form>
      <DialogFooter className="items-center">
        {error && !error.field && (
          <p role="alert" className="mr-auto text-sm text-destructive">
            {error.text}
          </p>
        )}
        <Button type="submit" form={`${id}-form`} disabled={!ready || busy} className="max-sm:w-full">
          <Send aria-hidden="true" />
          {busy ? 'Надсилаємо…' : 'Надіслати'}
        </Button>
      </DialogFooter>
    </>
  )
}

/** Вікно «Підтримка» — живе в каркасі програми (app-layout), відкривається openSupport(). */
export function SupportDialog() {
  const open = useSyncExternalStore(subscribeDialog, () => dialogOpen, () => false)
  return (
    <Dialog open={open} onOpenChange={setDialog}>
      <DialogContent
        // 672px: рядки «назва ліворуч — поле праворуч» (вужче за 576px FormBox складає їх стовпчиком)
        className="sm:max-w-2xl"
        // фокус ставить сама форма — у поле повідомлення (а не на першу кнопку)
        onOpenAutoFocus={(event) => event.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle>Підтримка</DialogTitle>
        </DialogHeader>
        {/* key: кожне відкриття — чиста форма */}
        {open && <SupportDialogBody />}
      </DialogContent>
    </Dialog>
  )
}

/* ---------- головна сайту ---------- */

/** Прокрутити до розділу головної (HashRouter: адреса вже «#/welcome», тож зміною адреси до розділу не дістатись). */
export function scrollToSection(event, id) {
  event?.preventDefault()
  document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
}

/** Розділ «Підтримка» перед закликом: ліворуч пошта, праворуч форма (увійшли — без поля пошти). */
export function LandingSupportSection() {
  const id = useId()
  const { currentUser: user } = useAuth()
  const [email, setEmail] = useState('')
  const [message, setMessage] = useState('')
  const [website, setWebsite] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null) // { field?, text }
  const [sentTo, setSentTo] = useState(null)

  const ready = message.trim().length >= 2 && (user || EMAIL.test(email.trim()))
  const send = async (event) => {
    event.preventDefault()
    if (!ready || busy) return
    setBusy(true)
    setError(null)
    try {
      await sendSupport({ user, email, message, website })
      setSentTo(user?.email ?? email.trim())
      setMessage('')
    } catch (err) {
      setError({ field: err?.field, text: err?.message || 'Не вдалося надіслати. Спробуйте ще раз.' })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="mx-auto grid max-w-4xl gap-3 md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] md:items-start">
      <div className="glass-card flex flex-col gap-3 p-3">
        <span className="accent-fill flex size-10 items-center justify-center rounded-xl text-gs-accent-fg">
          <Mail className="size-5" aria-hidden="true" />
        </span>
        <div className="flex flex-col gap-0.5">
          <span className="text-lg font-semibold break-all select-all">{SUPPORT_EMAIL}</span>
          <span className="text-sm text-muted-foreground">{REPLY_TIME}</span>
        </div>
        {/* написати — форма праворуч; тут лише скопіювати адресу (для своєї поштової програми) */}
        <CopyEmailButton className="w-full" />
      </div>
      {sentTo ? (
        <div role="status" className="glass-card flex flex-col items-start gap-3 p-3">
          <span className="flex size-10 items-center justify-center rounded-full bg-gs-a200">
            <Check className="size-5" aria-hidden="true" />
          </span>
          <div className="flex flex-col gap-0.5">
            <span className="text-base font-semibold">Звернення надіслано</span>
            <span className="text-sm text-muted-foreground">
              Відповімо на <span className="font-medium break-all text-foreground">{sentTo}</span>. {REPLY_TIME}.
            </span>
          </div>
          <Button type="button" variant="secondary" onClick={() => setSentTo(null)}>
            Написати ще
          </Button>
        </div>
      ) : (
        <form onSubmit={send} noValidate className="glass-card relative flex flex-col gap-3 p-3">
          <Honeypot value={website} onChange={setWebsite} />
          {/* головна сайту — не налаштування: підпис над полем (видно й після введення) */}
          {user ? (
            <p className="text-sm text-muted-foreground">
              Відповімо на <span className="font-medium break-all text-foreground">{user.email}</span>
            </p>
          ) : (
            <div className="flex flex-col gap-1.5">
              <label htmlFor={`${id}-from`} className="text-sm font-medium">
                Ваша пошта
              </label>
              <Input
                id={`${id}-from`}
                type="email"
                autoComplete="email"
                inputMode="email"
                placeholder="name@example.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                aria-invalid={error?.field === 'email' ? true : undefined}
              />
            </div>
          )}
          <div className="flex flex-1 flex-col gap-1.5">
            <label htmlFor={`${id}-message`} className="text-sm font-medium">
              Повідомлення
            </label>
            <textarea
              id={`${id}-message`}
              rows={4}
              maxLength={4000}
              className={cn(TEXTAREA, 'flex-1')}
              placeholder="Опишіть питання"
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              aria-invalid={error?.field === 'message' ? true : undefined}
            />
          </div>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            {error && (
              <p role="alert" className="text-sm text-destructive sm:mr-auto">
                {error.text}
              </p>
            )}
            <Button type="submit" disabled={!ready || busy} className="max-sm:w-full sm:ml-auto">
              <Send aria-hidden="true" />
              {busy ? 'Надсилаємо…' : 'Надіслати'}
            </Button>
          </div>
        </form>
      )}
    </div>
  )
}

export { LifeBuoy as SupportIcon }
