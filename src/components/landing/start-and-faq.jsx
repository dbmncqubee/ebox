import { Check, FileSpreadsheet, Monitor, Smartphone } from 'lucide-react'

import { cn } from '@/lib/utils'

/*
 * «Почати — за один вечір» і «Питання» на головній (власник 2026-12-09: «главная слишком пустая но в тоже время её нельзя
 * перегрузить»): кроки з мініатюрою (вибір «B»); питання — заголовок ліворуч, усі відповіді праворуч рядками через тонку
 * лінію, без карток і без розгортання (вибір «Q2»). Кожен блок — один екран (screen — SCREEN з landing-page.jsx).
 */

/* Мініатюри кроків — у стилі каси на першому екрані (рядки bg-gs-a100, акцентна смуга, зелене «готово»). */
function SignupMini() {
  return (
    <div className="flex flex-col gap-1" aria-hidden="true">
      <span className="rounded-lg bg-gs-a100 px-3 py-2 text-left text-sm text-muted-foreground">shop@gmail.com</span>
      <span className="rounded-lg bg-gs-a100 px-3 py-2 text-left text-sm tracking-widest text-muted-foreground">••••••••</span>
      <span className="accent-fill mt-2 flex h-10 items-center justify-center rounded-ctl text-sm font-semibold text-gs-accent-fg">Зареєструватися</span>
    </div>
  )
}

function ImportMini() {
  return (
    <div className="flex flex-col gap-1" aria-hidden="true">
      <span className="flex items-center gap-2 rounded-lg bg-gs-a100 px-3 py-2 text-sm">
        <FileSpreadsheet className="size-4 text-gs-green-fg" />
        товари.xlsx
        <span className="ml-auto text-muted-foreground tabular-nums">248 рядків</span>
      </span>
      <span className="flex justify-between rounded-lg bg-gs-a100 px-3 py-2 text-sm">
        Кава зернова 1 кг<span className="text-muted-foreground tabular-nums">420,00</span>
      </span>
      <span className="mt-2 flex h-10 items-center justify-center gap-2 rounded-ctl bg-gs-green/15 text-sm font-semibold text-gs-green-fg">
        <Check className="size-4" /> 248 товарів додано
      </span>
    </div>
  )
}

function SellMini() {
  return (
    <div className="flex flex-col gap-1" aria-hidden="true">
      <span className="flex items-center justify-between rounded-lg bg-gs-a100 px-3 py-2 text-sm">
        <span className="flex items-center gap-2 text-muted-foreground">
          <Monitor className="size-4" />
          <Smartphone className="size-4" />
        </span>
        Каса · Садова
      </span>
      <span className="flex items-end justify-between rounded-lg bg-gs-a100 px-3 py-2 text-sm">
        <span className="text-muted-foreground">Разом</span>
        <span className="font-bold tabular-nums">765,00 ₴</span>
      </span>
      <span className="mt-2 flex h-10 items-center justify-center gap-2 rounded-ctl bg-gs-green/15 text-sm font-semibold text-gs-green-fg">
        <Check className="size-4" /> Чек № 1024 — у ДПС
      </span>
    </div>
  )
}

const MINIS = [SignupMini, ImportMini, SellMini]

export function StartSection({ steps, Section, Reveal }) {
  return (
    <Section id="start" title="Почати — за один вечір">
      <ol className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {steps.map((s, i) => {
          const Mini = MINIS[i]
          return (
            <Reveal as="li" key={s.title} delay={i * 110} className="glass-card flex flex-col items-center gap-3 p-3 text-center">
              {Mini && (
                <div className="w-full">
                  <Mini />
                </div>
              )}
              <span className="accent-fill flex size-10 items-center justify-center rounded-full text-lg font-bold text-gs-accent-fg tabular-nums">
                {i + 1}
              </span>
              <div>
                <h3 className="text-base font-semibold">{s.title}</h3>
                <p className="mt-1 text-sm text-muted-foreground">{s.text}</p>
              </div>
            </Reveal>
          )
        })}
      </ol>
    </Section>
  )
}

export function FaqSection({ faq, screen, Reveal }) {
  return (
    // останній блок: разом з підвалом (45px на ПК) — рівно один екран, щоб унизу не лишалось більше місця, ніж угорі
    <section id="faq" className={cn('mx-auto w-full max-w-6xl px-3', screen, 'sm:min-h-[calc(100svh-4rem-45px)]')}>
      <div className="grid grid-cols-1 gap-8 lg:grid-cols-[1fr_2fr] lg:gap-12">
        <Reveal className="text-center lg:text-left">
          <h2 className="text-2xl font-semibold tracking-tight sm:text-3xl">Питання</h2>
          <p className="mt-2 text-muted-foreground">Коротко про головне — перед тим, як почати.</p>
        </Reveal>
        <Reveal as="dl" className="flex flex-col divide-y border-y">
          {faq.map(({ q, a, icon: Icon }) => (
            <div key={q} className="flex items-center gap-3 py-6">
              {Icon && <Icon className="size-5 shrink-0 text-gs-accent-ink" />}
              <div>
                <dt className="text-base font-semibold">{q}</dt>
                <dd className="mt-1 text-sm text-muted-foreground">{a}</dd>
              </div>
            </div>
          ))}
        </Reveal>
      </div>
    </section>
  )
}
