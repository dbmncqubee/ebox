import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { flushSync } from 'react-dom'
import { Link, useLocation } from 'react-router-dom'
import {
  ArrowRight,
  BadgeCheck,
  BadgePercent,
  Check,
  ChevronDown,
  ClipboardCheck,
  CloudOff,
  FileSpreadsheet,
  Monitor,
  Moon,
  Package,
  ReceiptText,
  ScanBarcode,
  Send,
  Smartphone,
  Store,
  Sun,
  Truck,
  UserCheck,
  Users,
  X,
} from 'lucide-react'

import { AppLogo } from '@/components/app-logo'
import { FeatureDetailsBody } from '@/components/landing/feature-details'
import { canDownloadDesktop, useDesktopRelease, WindowsDownloadButton, WindowsSection } from '@/components/landing/windows-section'
import { StockBadge } from '@/components/stock-badge'
import { Button } from '@/components/ui/button'
import { useAuth } from '@/hooks/use-auth'
import { effectiveTheme, getThemePref, setThemePref, subscribeTheme } from '@/lib/theme'
import { cn } from '@/lib/utils'
// «Підтримка» (власник 2026-12-08, варіант C): у шапці й підвалі → розділ перед закликом із формою (components/support)
import { LandingSupportSection, scrollToSection } from '@/components/support/support'

/*
 * Світла / темна тема в шапці (рішення власника 2026-12-02): спершу — як у системі; вибір запам’ятовується на пристрої
 * (lib/theme, той самий ключ, що «Вигляд» у програмі — після входу тема та сама).
 */
function ThemeToggle() {
  const theme = useSyncExternalStore(subscribeTheme, () => effectiveTheme(getThemePref()))
  const dark = theme === 'dark'
  return (
    <Button
      variant="secondary"
      size="icon"
      aria-label={dark ? 'Світла тема' : 'Темна тема'}
      title={dark ? 'Світла тема' : 'Темна тема'}
      onClick={() => setThemePref(dark ? 'light' : 'dark')}
    >
      {dark ? <Sun /> : <Moon />}
    </Button>
  )
}

/*
 * Головна сторінка для гостя сайту (рішення власника 2026-12-02: «одна сторінка перед входом — що вміє, переваги;
 * у стилі сайту, але сучасніше й живіше»). Програма для Windows її не показує — одразу «Вхід» (route-guards).
 * Стиль — той самий: сірі тони, помаранчевий перехід (.accent-fill, значок EBox), скляні картки (.glass-card), 36px кнопки.
 * «Живе» — макет каси, що сам «продає» (товари → сума → чек у ДПС → е-чек), і плавна поява блоків при прокрутці.
 * Плям-бликів на тлі немає (рішення власника 2026-11-30: «не подобаються»). Дані в макеті — вигадані.
 */

const FEATURES = [
  {
    icon: ReceiptText,
    title: 'Каса з ПРРО',
    text: 'Чек одразу в ДПС з вашим ключем КЕП. Сервер ДПС не відповідає — каса продає в офлайн-режимі ДПС і доправить чеки сама.',
  },
  {
    icon: Package,
    title: 'Залишки по всіх точках',
    text: 'Скільки товару в кожному магазині й на складі. Що закінчується — видно одразу.',
    extra: (
      <div className="mt-3 flex flex-wrap gap-1.5">
        <StockBadge state="ok" text="24 шт" />
        <StockBadge state="low" text="2 шт" />
        <StockBadge state="out" />
      </div>
    ),
  },
  {
    icon: Truck,
    title: 'Прихід і облік',
    text: 'Прихід від постачальника, списання, переміщення й інвентаризація — документами, з історією.',
  },
  {
    icon: Users,
    title: 'Покупці й е-чеки',
    text: 'База покупців, знижки, бонуси. Чек — у Viber, Telegram, SMS чи на пошту замість паперу.',
  },
  {
    icon: BadgePercent,
    title: 'Акції й знижки',
    text: 'Знижки на групи й товари, акції на дати, бонусна програма — каса рахує сама.',
  },
  {
    icon: UserCheck,
    title: 'Працівники',
    text: 'Кожному — свої права й робочий час. Журнал показує, хто що зробив.',
  },
]

const STEPS = [
  { title: 'Зареєструйтесь', text: 'Пошта й пароль — дві хвилини.' },
  { title: 'Додайте товари', text: 'З Excel одним файлом або вручну.' },
  { title: 'Продавайте', text: 'З комп’ютера, ноутбука чи телефона.' },
]

const FAQ = [
  {
    q: 'Чи потрібен касовий апарат?',
    a: 'Ні. EBox — програмний РРО: чек реєструється в ДПС через інтернет. Потрібен лише ключ КЕП, як для кабінету платника.',
  },
  {
    q: 'Що буде, якщо не відповідає сервер ДПС?',
    a: 'Каса перейде в офлайн-режим ДПС і продовжить продавати. Щойно сервер ДПС запрацює, чеки підуть туди самі. Для роботи EBox потрібен інтернет.',
  },
  {
    q: 'У мене кілька магазинів і склад — підійде?',
    a: 'Так. Товар один на всю мережу, а залишок — свій у кожній точці. Працівникам можна дати доступ лише до своїх точок.',
  },
  {
    q: 'Як перенести товари з іншої програми?',
    a: 'Вивантажте їх у Excel і завантажте в EBox одним файлом — назви, ціни, штрихкоди, залишки.',
  },
  {
    q: 'На чому працює?',
    a: 'У браузері на комп’ютері й телефоні, а також окремою програмою для Windows. Нічого встановлювати не обов’язково.',
  },
]

/* ── плавна поява при прокрутці ─────────────────────────────────────────────── */

function useShown() {
  const ref = useRef(null)
  const [shown, setShown] = useState(false)
  useEffect(() => {
    const el = ref.current
    if (!el || typeof IntersectionObserver !== 'function') {
      setShown(true)
      return
    }
    const io = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setShown(true)
          io.disconnect()
        }
      },
      { rootMargin: '0px 0px -10% 0px' },
    )
    io.observe(el)
    return () => io.disconnect()
  }, [])
  return [ref, shown]
}

function Reveal({ as: Tag = 'div', delay = 0, className, style, children, ...props }) {
  const [ref, shown] = useShown()
  return (
    <Tag
      ref={ref}
      style={{ transitionDelay: `${delay}ms`, ...style }}
      className={cn(
        'transition-[opacity,translate] duration-700 ease-out',
        shown ? 'translate-y-0 opacity-100' : 'translate-y-6 opacity-0',
        className,
      )}
      {...props}
    >
      {children}
    </Tag>
  )
}

/* ── «жива» каса: товари з’являються, сума росте, чек іде в ДПС, е-чек — покупцю ── */

const DEMO_ITEMS = [
  { name: 'Кава зернова 1 кг', qty: 1, price: 420 },
  { name: 'Чашка керамічна', qty: 2, price: 90 },
  { name: 'Шоколад чорний', qty: 3, price: 55 },
]
const money = (n) => n.toLocaleString('uk-UA', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const LAST_STEP = DEMO_ITEMS.length + 2

function useDemoStep() {
  const [step, setStep] = useState(() =>
    typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? LAST_STEP : 0,
  )
  useEffect(() => {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return
    // тиша на останньому кроці — довше, потім знову з порожнього кошика
    const wait = step === LAST_STEP ? 3200 : step === 0 ? 700 : 1100
    const t = setTimeout(() => setStep((s) => (s >= LAST_STEP ? 0 : s + 1)), wait)
    return () => clearTimeout(t)
  }, [step])
  return step
}

function LiveRegister() {
  const step = useDemoStep()
  const items = DEMO_ITEMS.slice(0, Math.min(step, DEMO_ITEMS.length))
  const total = items.reduce((s, it) => s + it.qty * it.price, 0)
  const paid = step >= DEMO_ITEMS.length + 1
  const sent = step >= DEMO_ITEMS.length + 2

  return (
    <div className="glass-card relative w-full max-w-md p-3" aria-hidden="true">
      <div className="mb-3 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Store className="size-4 text-muted-foreground" />
          <span className="text-sm font-medium">Каса · Магазин на Садовій</span>
        </div>
        <span className="flex items-center gap-1.5 text-xs text-gs-green-fg">
          <span className="size-1.5 rounded-full bg-gs-green" />
          Зміна відкрита
        </span>
      </div>

      <ul className="flex min-h-[8.25rem] flex-col gap-1">
        {items.map((it) => (
          <li
            key={it.name}
            className="animate-fade flex items-center justify-between gap-3 rounded-lg bg-gs-a100 px-3 py-2 text-sm"
          >
            <span className="truncate">{it.name}</span>
            <span className="shrink-0 text-muted-foreground tabular-nums">
              {it.qty} × {money(it.price)}
            </span>
          </li>
        ))}
        {items.length === 0 && (
          <li className="flex flex-1 items-center justify-center py-8 text-sm text-muted-foreground">Скануйте товар…</li>
        )}
      </ul>

      <div className="mt-3 flex items-end justify-between border-t pt-3">
        <span className="text-sm text-muted-foreground">Разом</span>
        <span className="text-2xl font-bold tracking-tight tabular-nums">{money(total)} ₴</span>
      </div>

      <div
        className={cn(
          'mt-3 flex h-10 items-center justify-center gap-2 rounded-md text-sm font-semibold transition-all duration-500',
          paid ? 'bg-gs-green/15 text-gs-green-fg' : 'accent-fill text-gs-accent-fg',
        )}
      >
        {paid ? (
          <>
            <Check className="size-4" /> Чек № 1024 — у ДПС
          </>
        ) : (
          'Оплатити'
        )}
      </div>

      {/* е-чек покупцю — спливає збоку */}
      <div
        className={cn(
          'glass-card absolute -right-2 -bottom-5 flex items-center gap-2 p-3 text-xs font-medium transition-all duration-500 sm:-right-6',
          sent ? 'translate-y-0 opacity-100' : 'translate-y-3 opacity-0',
        )}
      >
        <Send className="size-3.5 text-gs-accent-ink" />
        Е-чек надіслано у Viber
      </div>
    </div>
  )
}

/* ── можливість: картка розгортається на місці ───────────────────────────────── */

/*
 * Натиснули картку — вона сама збільшується на всю ширину сітки (інші плавно розсуваються), а вміст — що вміє й приклад —
 * м’яко з’являється (рішення власника 2026-12-02: «не окреме вікно, а картка збільшується; відкрили іншу — ця повертається»).
 * Рух — View Transitions (index.css, клас feature-card); де їх немає чи в системі «менше руху» — одразу, без анімації.
 */
/**
 * Головна кнопка заклику (рішення власника 2026-12-02): гість — «Спробувати безкоштовно» (реєстрація); хто вже ввійшов —
 * «Продовжити роботу» (у програму, туди, де зупинився).
 */
function MainCta({ signedIn, className, variant }) {
  return (
    <Button asChild variant={variant} className={className}>
      <Link to={signedIn ? '/' : '/register'}>
        {signedIn ? 'Продовжити роботу' : 'Спробувати безкоштовно'}
        <ArrowRight />
      </Link>
    </Button>
  )
}

function FeatureCard({ feature, index, open, onToggle, signedIn }) {
  const { icon: Icon, title, text, extra } = feature
  const openRef = useRef(null)
  const closedRef = useRef(null)
  const wasOpen = useRef(open)
  useEffect(() => {
    // фокус — на «Згорнути» при розгортанні й назад на картку при згортанні (клавіатура)
    if (open) openRef.current?.focus({ preventScroll: true })
    else if (wasOpen.current) closedRef.current?.focus({ preventScroll: true })
    wasOpen.current = open
  }, [open])

  return (
    <Reveal
      id={`feature-${index}`}
      delay={(index % 3) * 90}
      style={{ viewTransitionName: `feature-${index}`, viewTransitionClass: 'feature-card' }}
      className={cn('glass-card scroll-mt-20', open ? 'sm:col-span-2 lg:col-span-3' : 'hover:-translate-y-1')}
    >
      {open ? (
        <div className="p-3">
          <div className="flex items-start justify-between gap-4">
            <div className="flex items-center gap-3">
              <span className="accent-fill flex size-12 shrink-0 items-center justify-center rounded-2xl text-gs-accent-fg">
                <Icon className="size-6" />
              </span>
              <h3 className="text-xl font-semibold tracking-tight sm:text-2xl">{title}</h3>
            </div>
            <Button ref={openRef} variant="secondary" size="icon" aria-label="Згорнути" onClick={onToggle}>
              <X />
            </Button>
          </div>
          <div className="landing-rise mt-6">
            <FeatureDetailsBody title={title} />
          </div>
          <div className="landing-rise mt-6 flex justify-end [animation-delay:340ms]">
            <MainCta signedIn={signedIn} />
          </div>
        </div>
      ) : (
        <button
          ref={closedRef}
          type="button"
          onClick={onToggle}
          aria-expanded="false"
          className="group flex h-full w-full cursor-pointer flex-col items-start rounded-[inherit] p-3 text-left outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gs-blue"
        >
          <span className="accent-fill flex size-10 items-center justify-center rounded-xl text-gs-accent-fg">
            <Icon className="size-5" />
          </span>
          <h3 className="mt-4 text-base font-semibold">{title}</h3>
          <p className="mt-1.5 text-sm text-muted-foreground">{text}</p>
          {extra}
          <span className="mt-auto flex items-center gap-1 pt-4 text-small font-medium text-gs-accent-ink">
            Детальніше
            <ArrowRight className="size-4 transition-transform group-hover:translate-x-0.5" />
          </span>
        </button>
      )}
    </Reveal>
  )
}

/** Відкрити / закрити картку з рухом (View Transitions), потім — показати її, якщо вона не видна. */
function useFeatureToggle() {
  const [openTitle, setOpenTitle] = useState(null)
  const toggle = (title) => {
    const next = openTitle === title ? null : title
    const apply = () => flushSync(() => setOpenTitle(next))
    const reveal = () => {
      if (!next) return
      const el = document.getElementById(`feature-${FEATURES.findIndex((f) => f.title === next)}`)
      const r = el?.getBoundingClientRect()
      if (r && (r.top < 64 || r.top > window.innerHeight * 0.6)) el.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    if (!document.startViewTransition || reduce) {
      apply()
      reveal()
      return
    }
    document.startViewTransition(apply).finished.then(reveal, reveal)
  }
  // Esc — згорнути
  useEffect(() => {
    if (!openTitle) return
    const onKey = (e) => e.key === 'Escape' && toggle(openTitle)
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })
  return [openTitle, toggle]
}

/* ── сторінка ───────────────────────────────────────────────────────────────── */

function Section({ id, title, lead, children, className }) {
  return (
    <section id={id} className={cn('mx-auto w-full max-w-6xl scroll-mt-20 px-3', className)}>
      <Reveal className="mx-auto mb-8 max-w-2xl text-center">
        <h2 className="text-2xl font-semibold tracking-tight sm:text-3xl">{title}</h2>
        {lead && <p className="mt-2 text-muted-foreground">{lead}</p>}
      </Reveal>
      {children}
    </section>
  )
}

function FaqItem({ q, a }) {
  return (
    <details className="group glass-card px-3 [&_summary::-webkit-details-marker]:hidden">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-4 py-3 text-sm font-medium">
        {q}
        <ChevronDown className="size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180" />
      </summary>
      <p className="pb-3 text-sm text-muted-foreground">{a}</p>
    </details>
  )
}

export function LandingPage() {
  const [openFeature, toggleFeature] = useFeatureToggle()
  const release = useDesktopRelease()
  // сторінка відкривається й після входу: тоді замість «Увійти» / «Спробувати» — «Продовжити роботу»
  const signedIn = Boolean(useAuth().currentUser)
  useEffect(() => {
    document.title = 'EBox — каса з ПРРО й облік для магазину'
  }, [])
  // #/welcome?to=faq — одразу до розділу («Питання й відповіді» з вікна підтримки в програмі)
  const { search } = useLocation()
  useEffect(() => {
    const to = new URLSearchParams(search).get('to')
    if (to) requestAnimationFrame(() => document.getElementById(to)?.scrollIntoView({ block: 'start' }))
  }, [search])

  return (
    <div className="safe-area min-h-dvh overflow-x-clip">
      {/* шапка — скло, прилипає */}
      <header className="glass-bar sticky top-0 z-20">
        <div className="mx-auto flex h-16 w-full max-w-6xl items-center justify-between gap-3 px-3">
          <a href="#top" className="flex items-center gap-2 text-base font-semibold">
            <AppLogo className="size-7" />
            EBox
          </a>
          <nav className="hidden items-center gap-3 md:flex" aria-label="Розділи">
            {[
              ['#features', 'Можливості'],
              ['#windows', 'Для Windows'],
              ['#start', 'Як почати'],
              ['#faq', 'Питання'],
            ].map(([href, label]) => (
              <Button key={href} asChild variant="secondary" size="sm">
                <a href={href}>{label}</a>
              </Button>
            ))}
            {/* «Підтримка» — до розділу внизу головної */}
            <Button asChild variant="secondary" size="sm">
              <a href="#/welcome?to=support" onClick={(e) => scrollToSection(e, 'support')}>
                Підтримка
              </a>
            </Button>
          </nav>
          <div className="flex items-center gap-3">
            <ThemeToggle />
            {signedIn ? (
              <Button asChild>
                <Link to="/">Продовжити роботу</Link>
              </Button>
            ) : (
              <>
                <Button asChild variant="secondary">
                  <Link to="/login">Увійти</Link>
                </Button>
                <Button asChild className="hidden sm:inline-flex">
                  <Link to="/register">Спробувати</Link>
                </Button>
              </>
            )}
          </div>
        </div>
      </header>

      <main id="top">
        {/* перший екран */}
        <section className="mx-auto grid w-full max-w-6xl items-center gap-12 px-3 pt-10 pb-16 sm:pt-16 lg:grid-cols-2 lg:gap-8 lg:pt-24 lg:pb-24">
          <div className="flex flex-col items-center text-center lg:items-start lg:text-left">
            <Reveal>
              <span className="inline-flex items-center gap-2 rounded-full bg-gs-a100 px-3 py-1 text-small font-medium text-muted-foreground">
                <span className="size-1.5 rounded-full bg-gs-accent" />
                Каса з ПРРО · облік · залишки
              </span>
            </Reveal>
            {/* заголовок, опис і кнопки — одразу, без появи з прозорого: це перше, що читають (аудит 2026-12-04, LCP) */}
            <h1 className="mt-5 font-display text-4xl leading-[1.1] font-bold tracking-tight sm:text-5xl lg:text-6xl">
              Каса й облік для{' '}
              {/* акцентне слово — «чорнило» акценту: темно-зелене на світлому тлі, салатове на темному (салатовий перехід на кремовому не читався) */}
              <span className="text-gs-accent-ink">
                вашого магазину
              </span>
            </h1>
            <p className="mt-5 max-w-xl text-base text-muted-foreground sm:text-lg">
              Продаж з чеком у ДПС, залишки в усіх точках, прихід, покупці й акції — в одній програмі, перевіреній у щоденній
              роботі справжнього магазину.
            </p>
            <div className="mt-8 flex w-full flex-col gap-3 sm:w-auto sm:flex-row">
              <MainCta signedIn={signedIn} />
              {canDownloadDesktop(release) ? (
                <WindowsDownloadButton release={release} variant="secondary" />
              ) : (
                <Button asChild variant="secondary">
                  <a href="#features">Що вміє EBox</a>
                </Button>
              )}
            </div>
            <div className="mt-6 flex flex-wrap justify-center gap-x-5 gap-y-2 text-small text-muted-foreground lg:justify-start">
              {[
                [Monitor, 'Комп’ютер'],
                [Smartphone, 'Телефон'],
                [CloudOff, 'Офлайн-режим ДПС'],
                [FileSpreadsheet, 'Товари з Excel'],
              ].map(([Icon, label]) => (
                <span key={label} className="flex items-center gap-1.5">
                  <Icon className="size-4" />
                  {label}
                </span>
              ))}
            </div>
          </div>

          <Reveal delay={60} className="flex justify-center lg:justify-end">
            <LiveRegister />
          </Reveal>
        </section>

        {/* можливості */}
        <Section id="features" title="Усе для магазину — в одному місці" lead="Без окремих програм для каси, складу й покупців.">
          {/* dense — розгорнута картка займає ряд, а наступні заповнюють місце, що звільнилось */}
          <div className="grid grid-flow-row-dense gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {FEATURES.map((f, i) => (
              <FeatureCard key={f.title} feature={f} index={i} open={openFeature === f.title} onToggle={() => toggleFeature(f.title)} signedIn={signedIn} />
            ))}
          </div>
        </Section>

        <div style={{ viewTransitionName: 'landing-rest' }}>
        {/* програма для Windows — завантаження */}
        <section id="windows" className="mx-auto w-full max-w-6xl scroll-mt-20 px-3 pt-20">
          <Reveal>
            <WindowsSection release={release} />
          </Reveal>
        </section>

        {/* перевірено в роботі — без слів про автора (рішення власника 2026-12-02) */}
        <section className="mx-auto w-full max-w-6xl px-3 py-20">
          <Reveal className="glass-card mx-auto flex max-w-3xl flex-col items-center gap-4 p-3 text-center">
            <span className="accent-fill flex size-12 items-center justify-center rounded-2xl text-gs-accent-fg">
              <BadgeCheck className="size-6" />
            </span>
            <h2 className="text-2xl font-semibold tracking-tight sm:text-3xl">Перевірено в справжньому магазині</h2>
            <p className="max-w-xl text-muted-foreground">
              Кожну функцію EBox перевірили в щоденній роботі — за касою, на складі й з покупцями. Лишилось те, що справді зручно.
            </p>
            <div className="mt-2 flex flex-wrap justify-center gap-2">
              {[
                [ScanBarcode, 'Продажі щодня'],
                [ClipboardCheck, 'Прихід та інвентаризація'],
                [Users, 'Покупці й бонуси'],
              ].map(([Icon, label]) => (
                <span key={label} className="flex items-center gap-1.5 rounded-full bg-gs-a100 px-3 py-1.5 text-small font-medium">
                  <Icon className="size-4 text-gs-accent-ink" />
                  {label}
                </span>
              ))}
            </div>
          </Reveal>
        </section>

        {/* як почати */}
        <Section id="start" title="Почати — за один вечір">
          <ol className="grid gap-3 sm:grid-cols-3">
            {STEPS.map((s, i) => (
              <Reveal as="li" key={s.title} delay={i * 110} className="glass-card flex flex-col items-center p-3 text-center">
                <span className="accent-fill flex size-10 items-center justify-center rounded-full text-lg font-bold text-gs-accent-fg tabular-nums">
                  {i + 1}
                </span>
                <h3 className="mt-4 text-base font-semibold">{s.title}</h3>
                <p className="mt-1 text-sm text-muted-foreground">{s.text}</p>
              </Reveal>
            ))}
          </ol>
        </Section>

        {/* питання */}
        <Section id="faq" title="Питання" className="py-20">
          <Reveal className="mx-auto flex max-w-3xl flex-col gap-3">
            {FAQ.map((f) => (
              <FaqItem key={f.q} {...f} />
            ))}
          </Reveal>
        </Section>

        {/* підтримка — свій розділ перед закликом */}
        <Section id="support" title="Підтримка" lead="Пишіть з будь-якого питання — відповімо на пошту." className="pb-20">
          <Reveal>
            <LandingSupportSection />
          </Reveal>
        </Section>

        {/* заклик */}
        <section className="mx-auto w-full max-w-6xl px-3 pb-20">
          {/* на акцентному (індиго) — текст кольору тексту на акценті, кнопка навпаки: тло цього кольору, напис індиго (палітра «Індиго», 2026-12-04) */}
          <Reveal className="accent-fill relative overflow-hidden rounded-xl p-3 text-center text-gs-accent-fg">
            <h2 className="text-2xl font-semibold tracking-tight sm:text-3xl">{signedIn ? 'Ваш магазин — в EBox' : 'Спробуйте EBox у своєму магазині'}</h2>
            <p className="mx-auto mt-2 max-w-xl text-gs-accent-fg/80">
              {signedIn ? 'Продовжуйте роботу з того місця, де зупинились.' : 'Реєстрація — дві хвилини. Товари з Excel — одним файлом.'}
            </p>
            <div className="mt-6 flex flex-col justify-center gap-3 sm:flex-row">
              <MainCta signedIn={signedIn} variant="secondary" className="bg-gs-accent-fg text-gs-accent hover:bg-gs-accent-fg/90" />
              {!signedIn && (
                <Button asChild variant="secondary" className="bg-transparent text-gs-accent-fg hover:bg-gs-accent-fg/15 focus-visible:bg-gs-accent-fg/15">
                  <Link to="/login">У мене вже є акаунт</Link>
                </Button>
              )}
            </div>
          </Reveal>
        </section>
        </div>
      </main>

      <footer className="border-t">
        <div className="mx-auto flex w-full max-w-6xl flex-col items-center justify-between gap-3 px-3 py-3 text-small text-muted-foreground sm:flex-row">
          <span className="flex items-center gap-2">
            <AppLogo className="size-5" />© {new Date().getFullYear()} EBox
          </span>
          <nav aria-label="Документи" className="flex flex-wrap items-center justify-center gap-3">
            <Link to="/terms" className="hover:text-foreground hover:underline">
              Договір-оферта
            </Link>
            <Link to="/privacy" className="hover:text-foreground hover:underline">
              Політика конфіденційності
            </Link>
            <a href="#/welcome?to=support" onClick={(e) => scrollToSection(e, 'support')} className="hover:text-foreground hover:underline">
              Підтримка
            </a>
          </nav>
        </div>
      </footer>
    </div>
  )
}
