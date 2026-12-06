import { useEffect } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { ArrowLeft } from 'lucide-react'

import { AppLogo } from '@/components/app-logo'
import { Button } from '@/components/ui/button'
import { LEGAL_DOCS, SELLER } from '@/lib/legal-docs'

/**
 * Юридичні документи сайту (власник 2026-12-06: «сделай качественную оферту и политику»): #/terms — договір публічної
 * оферти, #/privacy — політика конфіденційності. Відкриваються без входу. Текст — у lib/legal-docs.js (розділи, абзаци,
 * списки); тут лише показ для читання: зміст угорі, розділи з якорями, редакція й дата.
 */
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

export function LegalPage() {
  const { pathname, hash } = useLocation()
  const doc = LEGAL_DOCS[pathname.replace(/^\//, '')] ?? LEGAL_DOCS.terms
  const other = doc.id === 'terms' ? LEGAL_DOCS.privacy : LEGAL_DOCS.terms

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

  return (
    <div className="safe-area min-h-dvh bg-background text-foreground">
      <header className="glass-bar sticky top-0 z-20">
        <div className="mx-auto flex h-16 w-full max-w-3xl items-center justify-between gap-3 px-3">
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

      <main className="mx-auto flex w-full max-w-3xl flex-col gap-8 px-3 pt-10 pb-16">
        <div className="flex flex-col gap-2">
          <h1 className="text-balance text-3xl font-semibold tracking-tight">{doc.title}</h1>
          <p className="text-sm text-muted-foreground">
            Редакція від {DATE.format(new Date(doc.updated))} · {SELLER.shortName}
          </p>
        </div>

        <nav aria-label="Зміст" className="flex flex-col gap-2 border-y py-3">
          <p className="text-sm font-medium">Зміст</p>
          <ol className="flex flex-col gap-1 text-sm">
            {doc.sections.map((section, i) => (
              <li key={section.id}>
                <a href={`#${section.id}`} onClick={(e) => jump(e, section.id)} className="text-muted-foreground hover:text-foreground hover:underline">
                  {i + 1}. {section.title}
                </a>
              </li>
            ))}
          </ol>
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

        <p className="border-t pt-3 text-sm text-muted-foreground">
          Дивіться також:{' '}
          <Link to={`/${other.id}`} className="text-foreground underline-offset-4 hover:underline">
            {other.title}
          </Link>
        </p>
      </main>
    </div>
  )
}

export default LegalPage
