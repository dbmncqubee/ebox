import { useEffect, useMemo, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { ArrowLeft, FileText, ShieldCheck } from 'lucide-react'

import { AppLogo } from '@/components/app-logo'
import { NAV_ITEM, NAV_ITEM_ACTIVE, NAV_ITEM_IDLE } from '@/components/nav-item'
import { Button } from '@/components/ui/button'
import { LEGAL_DOCS, SELLER } from '@/lib/legal-docs'
import { cn } from '@/lib/utils'

/**
 * Юридичні документи сайту (власник 2026-12-06: «сделай качественную оферту и политику»): #/terms — договір публічної
 * оферти, #/privacy — політика конфіденційності. Відкриваються без входу. Текст — у lib/legal-docs.js.
 * Комп’ютер (від lg): ліворуч меню, що завжди на місці (власник 2026-12-06: «почему бы не сделать это с левой стороны как
 * меню которое всегда есть») — перемикач «Договір-оферта / Політика» і зміст із підсвіченим розділом, який зараз читають.
 * Телефон: зміст — угорі сторінки, другий документ — посиланням унизу.
 */
const DOCS = [
  { id: 'terms', label: 'Договір-оферта', icon: FileText },
  { id: 'privacy', label: 'Політика конфіденційності', icon: ShieldCheck },
]

function Block({ block }) {
  if (typeof block === 'string') return <p>{block}</p>
  if (block.list)
    return (
      <ul className="flex list-disc flex-col gap-1.5 pl-5 marker:text-muted-foreground">
        {block.list.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
    )
  return null
}

const DATE = new Intl.DateTimeFormat('uk-UA', { day: 'numeric', month: 'long', year: 'numeric' })
// висота шапки (h-16) + 12px — під неї прокручуємо розділ і з неї рахуємо «поточний»
const TOP = 76

/** Розділ, який зараз читають: останній, чий заголовок уже під шапкою (у самому низу сторінки — останній). */
function useActiveSection(ids) {
  const [active, setActive] = useState(ids[0])
  useEffect(() => {
    let frame = 0
    const update = () => {
      frame = 0
      const atBottom = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2
      let current = ids[0]
      for (const id of ids) {
        const el = document.getElementById(id)
        if (el && el.getBoundingClientRect().top <= TOP + 24) current = id
      }
      setActive(atBottom ? ids[ids.length - 1] : current)
    }
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(update)
    }
    update()
    window.addEventListener('scroll', onScroll, { passive: true })
    window.addEventListener('resize', onScroll)
    return () => {
      window.removeEventListener('scroll', onScroll)
      window.removeEventListener('resize', onScroll)
      if (frame) cancelAnimationFrame(frame)
    }
  }, [ids])
  return active
}

export function LegalPage() {
  const { pathname, hash } = useLocation()
  const doc = LEGAL_DOCS[pathname.replace(/^\//, '')] ?? LEGAL_DOCS.terms
  const other = doc.id === 'terms' ? LEGAL_DOCS.privacy : LEGAL_DOCS.terms
  const ids = useMemo(() => doc.sections.map((s) => s.id), [doc])
  const active = useActiveSection(ids)

  useEffect(() => {
    document.title = `${doc.title} — EBox`
    // #/terms#kep — одразу до розділу (посилання «Умови» біля завантаження ключа КЕП)
    const target = hash && document.getElementById(hash.slice(1))
    if (target) target.scrollIntoView({ block: 'start' })
    else window.scrollTo(0, 0)
  }, [doc, hash])

  const jump = (event, id) => {
    // HashRouter: адреса вже має «#/terms», тож до розділу — прокруткою, а не зміною адреси
    event.preventDefault()
    document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  const toc = (compact) =>
    doc.sections.map((section, i) => {
      const current = !compact && section.id === active
      return (
        <li key={section.id}>
          <a
            href={`#${section.id}`}
            onClick={(e) => jump(e, section.id)}
            aria-current={current ? 'location' : undefined}
            title={compact ? undefined : section.title}
            className={
              compact
                ? 'text-muted-foreground hover:text-foreground hover:underline'
                : cn(NAV_ITEM, current ? 'bg-gs-a200 font-semibold text-gs-1000' : 'font-medium text-gs-900 hover:bg-gs-a200 hover:text-gs-1000')
            }
          >
            <span className={compact ? undefined : 'truncate'}>
              {i + 1}. {section.title}
            </span>
          </a>
        </li>
      )
    })

  return (
    <div className="safe-area min-h-dvh bg-background text-foreground">
      <header className="glass-bar sticky top-0 z-20">
        <div className="mx-auto flex h-16 w-full max-w-6xl items-center justify-between gap-3 px-3">
          <Link to="/welcome" className="flex items-center gap-2 text-base font-semibold">
            <AppLogo className="size-7" />
            EBox
          </Link>
          <Button asChild variant="secondary">
            <Link to="/welcome">
              <ArrowLeft aria-hidden="true" />
              На головну
            </Link>
          </Button>
        </div>
      </header>

      <div className="mx-auto w-full max-w-6xl px-3 lg:grid lg:grid-cols-[20rem_minmax(0,1fr)] lg:gap-12">
        {/* меню ліворуч — завжди на місці (комп’ютер) */}
        <aside className="hidden lg:block">
          <nav aria-label="Документи й зміст" className="sticky top-16 flex max-h-[calc(100dvh-4rem)] flex-col gap-3 overflow-y-auto py-3 pr-1">
            <ul className="flex flex-col gap-3">
              {DOCS.map(({ id, label, icon: Icon }) => (
                <li key={id}>
                  <Link to={`/${id}`} aria-current={id === doc.id ? 'page' : undefined} className={cn(NAV_ITEM, id === doc.id ? NAV_ITEM_ACTIVE : NAV_ITEM_IDLE)}>
                    <Icon aria-hidden="true" />
                    {label}
                  </Link>
                </li>
              ))}
            </ul>
            <div className="border-t" />
            <p className="px-3.5 text-small font-medium text-muted-foreground">Зміст</p>
            <ol className="flex flex-col gap-3">{toc(false)}</ol>
          </nav>
        </aside>

        <main className="flex min-w-0 max-w-3xl flex-col gap-8 pt-10 pb-16">
          <div className="flex flex-col gap-2">
            <h1 className="text-balance text-3xl font-semibold tracking-tight">{doc.title}</h1>
            <p className="text-sm text-muted-foreground">
              Редакція від {DATE.format(new Date(doc.updated))} · {SELLER.shortName}
            </p>
          </div>

          {/* телефон: зміст угорі сторінки */}
          <nav aria-label="Зміст" className="flex flex-col gap-2 border-y py-3 lg:hidden">
            <p className="text-sm font-medium">Зміст</p>
            <ol className="flex flex-col gap-1 text-sm">{toc(true)}</ol>
          </nav>

          {doc.intro && (
            <div className="flex flex-col gap-3 text-[15px] leading-relaxed">
              {doc.intro.map((block, i) => (
                <Block key={i} block={block} />
              ))}
            </div>
          )}

          {doc.sections.map((section, i) => (
            <section key={section.id} id={section.id} className="flex scroll-mt-20 flex-col gap-3">
              <h2 className="text-xl font-semibold tracking-tight">
                {i + 1}. {section.title}
              </h2>
              <div className="flex flex-col gap-3 text-[15px] leading-relaxed">
                {section.blocks.map((block, j) => (
                  <Block key={j} block={block} />
                ))}
              </div>
            </section>
          ))}

          <p className="border-t pt-3 text-sm text-muted-foreground lg:hidden">
            Дивіться також:{' '}
            <Link to={`/${other.id}`} className="text-foreground underline-offset-4 hover:underline">
              {other.title}
            </Link>
          </p>
        </main>
      </div>
    </div>
  )
}

export default LegalPage
