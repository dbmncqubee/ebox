import { useState } from 'react'
import qrcode from 'qrcode-generator'
import { Check, Copy, Mail, MessageCircle, MessageSquareText, Send, Share2 } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { emailLink, receiptUrl, shareLinks, shareText } from '@/lib/ereceipt'
import { formatUah } from '@/lib/currencies'
import { attachCustomerEmail, formatPhone, isEmail, phoneDigits } from '@/lib/customers'
import { useCustomers } from '@/hooks/use-customers'
import { showNotice } from '@/lib/notices'
import { AddonButton, AddonField, AddonInput } from '@/components/addon-field'
import { Label } from '@/components/ui/label'

const ICONS = { viber: MessageCircle, telegram: Send, sms: MessageSquareText }

/**
 * Вікно «Електронний чек» (sm:max-w-md): QR на білому тлі (покупець сканує телефоном — чек відкривається в нього) →
 * поле з посиланням і «Скопіювати» → «Пошта покупця» — поле й «Надіслати» → кнопки: Viber · Telegram · SMS на номер
 * покупця · «Поділитися» (системне меню, де є). Надсилає пристрій касира — без платних сервісів.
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
  // відкрили вікно (чи інший чек) — у полі пошта покупця
  const [shownFor, setShownFor] = useState(null)
  const key = open ? `${receipt?.publicId ?? ''}|${customer?.email ?? ''}` : null
  if (key !== shownFor) {
    setShownFor(key)
    if (open) {
      setEmail(customer?.email ?? '')
      setEmailError('')
    }
  }
  const url = receipt?.publicId ? receiptUrl(receipt.publicId) : ''
  const svg = (() => {
    if (!url) return ''
    const qr = qrcode(0, 'M')
    qr.addData(url)
    qr.make()
    return qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true })
  })()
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
  // номер покупця чека, інакше — введений у кошику
  const smsPhone = receipt?.customer?.phone || phoneDigits(phone)
  const links = receipt ? shareLinks(receipt, place, smsPhone) : []
  const mail = receipt ? emailLink(receipt, place, email.trim()) : ''

  // «Надіслати» на пошту: поштова програма відкривається з адресою; покупець чека — пошта прив’язується до нього
  const sendEmail = (event) => {
    const value = email.trim()
    if (value && !isEmail(value)) {
      event.preventDefault()
      setEmailError('Неправильний формат пошти, наприклад: name@example.com')
      return
    }
    setEmailError('')
    if (value && receipt?.customer?.id && attachCustomerEmail(receipt.customer.id, value)) {
      showNotice({ title: 'Пошту збережено в покупця', text: `${receipt.customer.name || 'Покупець'} — ${value.toLowerCase()}` })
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
            <AddonButton onClick={copy} aria-label={copied ? 'Скопійовано' : 'Копіювати посилання'}>
              {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
              <span className="max-sm:hidden">{copied ? 'Скопійовано' : 'Копіювати'}</span>
            </AddonButton>
          </AddonField>
          {/* пошта покупця: прив’язана — уже в полі; «Надіслати» — у полі, як «Копіювати» */}
          {mail && (
            <div className="flex flex-col gap-2">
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
                <AddonButton asChild>
                  <a href={mail} target="_blank" rel="noreferrer" onClick={sendEmail}>
                    <Mail aria-hidden="true" />
                    <span>Надіслати</span>
                  </a>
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
            </div>
          )}
          <div className="flex flex-wrap gap-3">
            {links.map((l) => {
              const Icon = ICONS[l.key] ?? Send
              return (
                <Button key={l.key} asChild variant="secondary" className="flex-1">
                  <a href={l.href} target="_blank" rel="noreferrer">
                    <Icon aria-hidden="true" />
                    {l.key === 'sms' ? <span className="tabular-nums">SMS · {formatPhone(smsPhone)}</span> : l.label}
                  </a>
                </Button>
              )
            })}
            {canShare && (
              <Button type="button" variant="secondary" className="flex-1" onClick={share}>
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
