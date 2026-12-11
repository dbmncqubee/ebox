import { useLayoutEffect, useRef, useState } from 'react'

import { BASE_CURRENCY, formatAmount, formatUah, kindOf, resolveRate, toUah } from '@/lib/currencies'
import { DEFAULT_LABEL_TEMPLATE, labelHtml, printPageSize } from '@/lib/label-templates'
import { getPrinterSettings, printLabelHtml } from '@/lib/printers'
import { roundPrice } from '@/lib/rounding'
import { cn } from '@/lib/utils'

const PX_PER_MM = 96 / 25.4

/**
 * Попередній перегляд етикетки — рівно та сама HTML-сторінка, що піде на друк (iframe без скриптів),
 * зменшена під місце. Завжди біла (і в темній темі) — як справжня етикетка.
 *   fit="container" — на всю ширину батька (не вище maxHeight);
 *   fit={ width, height } — вписати в рамку цього розміру (мініатюра в списку).
 */
export function LabelPreview({ template, product, priceText, context, fit = 'container', maxHeight = 480, label, frameClassName, frameStyle }) {
  const ref = useRef(null)
  const fixed = fit !== 'container'
  const [available, setAvailable] = useState(fixed ? fit.width : 0)

  useLayoutEffect(() => {
    if (fixed || !ref.current) return
    const element = ref.current
    setAvailable(element.clientWidth)
    const observer = new ResizeObserver(([entry]) => setAvailable(entry.contentRect.width))
    observer.observe(element)
    return () => observer.disconnect()
  }, [fixed])

  const width = template.width * PX_PER_MM
  const height = template.height * PX_PER_MM
  const scale = available ? Math.min(available / width, (fixed ? fit.height : maxHeight) / height) : 0

  return (
    <div
      ref={ref}
      // shrink-0 — у колонці (панель товару) не стискається по висоті; w-full min-w-0 — по ширині
      // береться ширина батька, тож у вузькому вікні перегляд зменшується, а не розпирає його
      className={cn('flex shrink-0 items-center justify-center', !fixed && 'w-full min-w-0 overflow-hidden')}
      style={fixed ? { width: fit.width, height: fit.height } : undefined}
      aria-hidden={label ? undefined : true}
      role={label ? 'img' : undefined}
      aria-label={label}
    >
      <div
        className={cn('relative overflow-hidden bg-white', frameClassName ?? 'rounded-sm ring-1 ring-border')}
        style={{ width: width * scale, height: height * scale, ...frameStyle }}
      >
        {scale > 0 && (
          <iframe
            title={label ?? 'Етикетка'}
            srcDoc={labelHtml(product, priceText, template, context)}
            sandbox=""
            scrolling="no"
            tabIndex={-1}
            aria-hidden="true"
            className="pointer-events-none absolute top-0 left-0 origin-top-left border-0"
            style={{ width, height, transform: `scale(${scale})` }}
          />
        )}
      </div>
    </div>
  )
}

/**
 * Надрукувати етикетку за шаблоном принтером етикеток (або через системне вікно друку).
 * context — { storeName } для елемента «Магазин»; copies — кількість етикеток. Напрямок друку шаблону враховано: сторінка
 * для 90° / 270° — боком, а принтер отримує її розмір.
 */
export function printLabel(product, priceText, template = DEFAULT_LABEL_TEMPLATE, context = {}, copies = 1) {
  const settings = getPrinterSettings()
  const page = printPageSize(template)
  return printLabelHtml((count) => labelHtml(product, priceText, template, context, { forPrint: true, copies: count }), {
    printer: settings.labelPrinter,
    width: page.width,
    height: page.height,
    copies,
  })
}

/** Ціна для етикетки — у гривнях (ціну в іншій валюті перераховуємо за курсом). */
export function labelPrice(product, currencies, rates, rounding = null) {
  const code = product.saleCurrency || BASE_CURRENCY
  if (code === BASE_CURRENCY) return formatUah(roundPrice(Number(product.salePrice ?? 0), rounding))
  const uah = roundPrice(toUah(product.salePrice, resolveRate(currencies, code, rates)), rounding)
  return uah == null ? formatAmount(product.salePrice, code, kindOf(currencies, code)) : formatUah(uah)
}
