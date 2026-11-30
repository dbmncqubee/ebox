import { useState } from 'react'
import qrcode from 'qrcode-generator'
import { Check, Copy, Mail, MessageCircle, MessageSquareText, Send, Share2 } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { receiptUrl, shareLinks, shareText } from '@/lib/ereceipt'
import { formatUah } from '@/lib/currencies'
import { AddonButton, AddonField, AddonInput } from '@/components/addon-field'

const ICONS = { viber: MessageCircle, telegram: Send, email: Mail, sms: MessageSquareText }

/**
 * Вікно «Електронний чек» (sm:max-w-md): QR на білому тлі (покупець сканує телефоном — чек відкривається в нього) →
 * поле з посиланням і «Скопіювати» → кнопки «надіслати»: Viber · Telegram · Пошта · SMS (є телефон покупця) ·
 * «Поділитися» (системне меню, де є). Надсилає пристрій касира — без платних сервісів.
 * receipt — чек з publicId; place — реквізити (назва магазину в тексті повідомлення).
 */
export function EReceiptDialog({ receipt, place, open, onOpenChange }) {
  const [copied, setCopied] = useState(false)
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
  const links = receipt ? shareLinks(receipt, place, receipt.customer?.phone) : []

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
          <div className="flex flex-wrap gap-3">
            {links.map((l) => {
              const Icon = ICONS[l.key] ?? Send
              return (
                <Button key={l.key} asChild variant="secondary" className="flex-1">
                  <a href={l.href} target="_blank" rel="noreferrer">
                    <Icon aria-hidden="true" />
                    {l.label}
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
