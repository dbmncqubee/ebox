import { useMemo, useState } from 'react'
import qrcode from 'qrcode-generator'
import { Check, Copy, Loader2, Mail, MessageCircle, MessageSquareText, Send, Share2 } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { mailReceipt, receiptUrl, shareLinks, shareText } from '@/lib/ereceipt'
import { formatUah } from '@/lib/currencies'
import { attachCustomerEmail, isEmail, phoneDigits } from '@/lib/customers'
import { useCustomers } from '@/hooks/use-customers'
import { showNotice } from '@/lib/notices'
import { AddonButton, AddonField, AddonInput } from '@/components/addon-field'
import { Label } from '@/components/ui/label'
import { PhoneInput } from '@/components/phone-input'

const ICONS = { viber: MessageCircle, sms: MessageSquareText }

/**
 * Вікно «Електронний чек» (sm:max-w-md): QR на білому тлі (покупець сканує телефоном — чек відкривається в нього) →
 * поле з посиланням і «Скопіювати» → «Пошта покупця» — поле зі значком «Надіслати» (лист від EBox через сервер, Resend; власник
 * 2026-12-12) → кнопки: Viber · SMS на номер покупця · «Поділитися» (системне меню, де є). Viber і SMS надсилає пристрій касира.
 * Telegram прибрано (власник 2026-12-12: «убери из списка телеграм оставь смс вайбер и почту»).
 * «Телефон для чека» — перед поштою (власник 2026-12-12): номер покупця чека чи введений у кошику вже в полі, його можна
 * змінити чи ввести (покупець не хоче в програму лояльності або хоче чек на інший номер) — SMS іде на цей номер, номер
 * покупця в базі НЕ змінюється. На кнопці SMS номера немає.
 * Рішення власника 2026-12-02: пошта вже прив’язана до покупця — вона в полі; надіслали чек покупцю з номером на нову
 * пошту — пошта прив’язується до нього. SMS — на номер, введений у кошику (вдруге номер не вводять).
 * receipt — чек з publicId; place — реквізити (назва магазину в тексті); phone — номер, введений у кошику (10 цифр).
 */
export function EReceiptDialog({ receipt, place, phone = '', open, onOpenChange }) {
  const [copied, setCopied] = useState(false)
  const customers = useCustomers()
  const customer = receipt?.customer?.id ? customers.find((c) => c.id === receipt.customer.id) : null
  const [email, setEmail] = useState('')
  const [emailError, setEmailError] = useState('')
  const [sending, setSending] = useState(false)
  const [smsPhone, setSmsPhone] = useState('')
  // відкрили вікно (чи інший чек) — у полі пошта покупця
  const [shownFor, setShownFor] = useState(null)
  const key = open ? `${receipt?.publicId ?? ''}|${customer?.email ?? ''}` : null
  if (key !== shownFor) {
    setShownFor(key)
    if (open) {
      setEmail(customer?.email ?? '')
      setEmailError('')
      // номер покупця чека, інакше — введений у кошику
      setSmsPhone(phoneDigits(receipt?.customer?.phone || customer?.phone || phone))
    }
  }
  const url = receipt?.publicId ? receiptUrl(receipt.publicId) : ''
  // QR-код рахуємо, лише коли вікно відкрили (десятки мс), а не після кожної оплати; поки вікно зникає — лишається
  const [qrUrl, setQrUrl] = useState('')
  if (open && qrUrl !== url) setQrUrl(url)
  const svg = useMemo(() => {
    if (!qrUrl) return ''
    const qr = qrcode(0, 'M')
    qr.addData(qrUrl)
    qr.make()
    return qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true })
  }, [qrUrl])
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url)
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch {
      // буфер недоступний — посилання видно в полі, його можна виділити
    }
  }
  const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function'
  const share = () => navigator.share({ title: 'Ваш чек', text: shareText(receipt, place), url }).catch(() => {})
  const links = receipt ? shareLinks(receipt, place, smsPhone) : []

  // «Надіслати» на пошту: лист від EBox (сервер); покупець чека — пошта прив’язується до нього
  const sendEmail = async (event) => {
    event?.preventDefault()
    const value = email.trim()
    if (!isEmail(value)) {
      setEmailError(value ? 'Неправильний формат пошти, наприклад: name@example.com' : 'Введіть пошту покупця')
      return
    }
    setEmailError('')
    setSending(true)
    try {
      await mailReceipt(receipt.publicId, value)
      showNotice({ title: 'Чек надіслано на пошту', text: value.toLowerCase() })
      if (receipt?.customer?.id && attachCustomerEmail(receipt.customer.id, value)) {
        showNotice({ title: 'Пошту збережено в покупця', text: `${receipt.customer.name || 'Покупець'} — ${value.toLowerCase()}` })
      }
    } catch (err) {
      setEmailError(err?.message || 'Лист не надіслано — спробуйте ще раз')
    } finally {
      setSending(false)
    }
  }

  return (
    <Dialog open={open && Boolean(url)} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Електронний чек</DialogTitle>
          <DialogDescription>
            {receipt ? `Чек №${receipt.fiscalNumber || receipt.number} на ${formatUah(receipt.total)}. Покупець сканує QR-код телефоном або отримує посилання.` : ''}
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-3">
          {/* QR — на білому тлі в будь-якій темі (так його читає камера) */}
          <div className="mx-auto size-48 rounded-md bg-white p-2 [&_svg]:size-full" aria-label="QR-код чека" role="img" dangerouslySetInnerHTML={{ __html: svg }} />
          {/* посилання — поле лише для читання, «Копіювати» — у полі */}
          <AddonField>
            <AddonInput readOnly value={url} className="font-mono" onFocus={(e) => e.target.select()} aria-label="Посилання на чек" />
            <AddonButton onClick={copy} aria-label={copied ? 'Скопійовано' : 'Копіювати посилання'} title={copied ? 'Скопійовано' : 'Копіювати'}>
              {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
            </AddonButton>
          </AddonField>
          {/* пошта покупця: прив’язана — уже в полі; «Надіслати» — у полі, як «Копіювати» */}
          {/* телефон для чека: SMS іде на нього; номер покупця в базі не міняється */}
          <div className="flex flex-col gap-2">
            <Label htmlFor="ereceipt-phone">Телефон для чека</Label>
            <PhoneInput id="ereceipt-phone" value={smsPhone} onChange={setSmsPhone} onClear={() => setSmsPhone('')} aria-describedby="ereceipt-phone-hint" />
            {/* без номера Viber і SMS неактивні — кажемо чому (на телефоні підказки при наведенні немає) */}
            {phoneDigits(smsPhone).length !== 10 && (
              <p id="ereceipt-phone-hint" className="text-sm text-muted-foreground">
                Впишіть телефон, щоб надіслати чек у Viber чи SMS
              </p>
            )}
          </div>
          {receipt?.publicId && (
            <form className="flex flex-col gap-2" onSubmit={sendEmail} noValidate>
              <Label htmlFor="ereceipt-email">Пошта покупця</Label>
              <AddonField>
                <AddonInput
                  id="ereceipt-email"
                  type="email"
                  inputMode="email"
                  autoComplete="off"
                  placeholder="name@example.com"
                  value={email}
                  aria-invalid={emailError ? true : undefined}
                  aria-describedby={emailError ? 'ereceipt-email-error' : undefined}
                  onChange={(e) => {
                    setEmail(e.target.value)
                    setEmailError('')
                  }}
                />
                <AddonButton type="submit" disabled={sending} aria-label="Надіслати чек на пошту" title="Надіслати">
                  {sending ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Mail aria-hidden="true" />}
                </AddonButton>
              </AddonField>
              {emailError ? (
                <p id="ereceipt-email-error" role="alert" className="text-sm text-destructive">
                  {emailError}
                </p>
              ) : (
                receipt?.customer?.id &&
                !customer?.email && <p className="text-sm text-muted-foreground">Надішлете — пошта збережеться в покупця.</p>
              )}
            </form>
          )}
          <div className="flex flex-wrap gap-3">
            {links.map((l) => {
              const Icon = ICONS[l.key] ?? Send
              // немає номера — кнопка неактивна; Viber: текст чека ще й у буфер (стара версія Viber чернетку не підставить)
              return l.href ? (
                <Button key={l.key} asChild variant="secondary" className="min-w-0 flex-1 basis-0">
                  <a href={l.href} target="_blank" rel="noreferrer" onClick={l.key === 'viber' ? () => navigator.clipboard?.writeText(shareText(receipt, place)).catch(() => {}) : undefined}>
                    <Icon aria-hidden="true" />
                    {l.label}
                  </a>
                </Button>
              ) : (
                <Button key={l.key} type="button" variant="secondary" className="min-w-0 flex-1 basis-0" disabled title="Введіть телефон для чека">
                  <Icon aria-hidden="true" />
                  {l.label}
                </Button>
              )
            })}
            {canShare && (
              <Button type="button" variant="secondary" className="min-w-0 flex-1 basis-0" onClick={share}>
                <Share2 aria-hidden="true" />
                Поділитися
              </Button>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
