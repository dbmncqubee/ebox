import { Children, createContext, useCallback, useContext, useEffect, useId, useState } from 'react'
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { ChevronRight } from 'lucide-react'

import { Breadcrumbs } from '@/components/breadcrumbs'
import { Switch } from '@/components/ui/switch'
import { useMediaQuery } from '@/hooks/use-media-query'
import { cn } from '@/lib/utils'

/*
 * ЗВЕДЕННЯ → ПІДСТОРІНКА (власник 2026-12-09: для «Магазинів і складів» — «нравится вариант б но чтобы не окнами открывались а
 * именно страницей в самом верху путь по которому можно перейти назад на любой шаг»; для форм і налаштувань усього сайту — те саме).
 * У спокої розділи — рядки зведення «значок · назва · стан · ›»; те, що вмикається одним рухом, — рядок з перемикачем просто тут.
 * Натиск — підсторінка розділу: угорі шлях («Валюти й заокруглення › Заокруглення»; у вікні акаунта — у шапці вікна
 * «Профіль › Особисті дані»), під ним назва й поля. Підсторінка — в адресі (?sub=ключ): «Назад» браузера теж повертає.
 * У вікні налаштувань — свій ключ адреси (?section=ключ), щоб не зачепити підсторінку сторінки під вікном; закрили вікно чи
 * перейшли на іншу вкладку — він зникає (useClearDialogSub).
 */

/** Ключ адреси підсторінки у вікні налаштувань. */
const DIALOG_SUB = 'section'
/** Ключ адреси підсторінки: у вікні налаштувань — свій, на сторінці — sub. */
function useSubParam() {
  return useContext(SettingsCrumbsContext) ? DIALOG_SUB : 'sub'
}

/**
 * Прибрати підсторінку вікна з адреси (вікно закрили, перейшли на іншу вкладку). Адресу беремо з window.location у мить
 * виклику: вікно могло закритись переходом на іншу сторінку — туди й лишаємось.
 */
export function useClearDialogSub() {
  const navigate = useNavigate()
  return useCallback(() => {
    const [pathname, query = ''] = window.location.hash.replace(/^#/, '').split('?')
    const params = new URLSearchParams(query)
    if (!params.has(DIALOG_SUB)) return
    params.delete(DIALOG_SUB)
    const search = params.toString()
    navigate({ pathname: pathname || '/', search: search ? `?${search}` : '' }, { replace: true })
  }, [navigate])
}

/** Рядок зведення: 64px, поля 12px (як клітинки «Чистої» таблиці), значок 20px (чи media 40px) → назва й стан → ›. */
// заокруглений 12px: тло наведення — як у пунктів випадного списку (власник 2026-12-10, варіант C)
export const SUMMARY_ROW = 'flex min-h-16 w-full items-center gap-3 rounded-md px-3 py-3'

/** Рядок зведення, що веде на свою сторінку (to). tone="warning" — стан жовтим (чеки не фіскальні, немає каси). */
export function SummaryRow({ icon: Icon, media, title, status, tone, to }) {
  return (
    <Link to={to} className={cn(SUMMARY_ROW, 'text-left outline-none transition-colors hover:bg-gs-a100 focus-visible:bg-gs-a100 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-gs-blue')}>
      {media ?? <Icon aria-hidden="true" className="size-5 shrink-0 text-muted-foreground" />}
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-sm font-medium [overflow-wrap:anywhere]">{title}</span>
        {status && <span className={cn('text-xs [overflow-wrap:anywhere]', tone === 'warning' ? 'text-gs-amber-fg' : 'text-muted-foreground')}>{status}</span>}
      </span>
      <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
    </Link>
  )
}

/**
 * Рядок зведення з перемикачем: значок → назва й пояснення → перемикач; діє одразу. Не SwitchRow: тут ліворуч поле 12px і значок
 * 20px, як у сусідніх рядків; перемикач — 12px від краю, як у кожній формі (власник 2026-12-17). onChange може повернути Promise — помилка стає під назвою.
 */
export function SummarySwitchRow({ icon: Icon, title, status, checked, onChange, disabled }) {
  const id = useId()
  const [error, setError] = useState('')
  const change = (on) => Promise.resolve(onChange(on)).then(() => setError(''), () => setError('Не вдалося зберегти. Спробуйте ще раз.'))
  return (
    <div className={cn(SUMMARY_ROW, 'pr-0')}>
      <Icon aria-hidden="true" className="size-5 shrink-0 text-muted-foreground" />
      <label htmlFor={id} className={cn('flex min-w-0 flex-1 flex-col gap-0.5', !disabled && 'cursor-pointer')}>
        <span className="text-sm font-medium">{title}</span>
        <span role={error ? 'alert' : undefined} className={cn('text-xs', error ? 'text-destructive' : 'text-muted-foreground')}>
          {error || status}
        </span>
      </label>
      <Switch id={id} checked={checked} disabled={disabled} onCheckedChange={change} />
    </div>
  )
}

/** Значок у колонці 40px — коли в тому ж зведенні є фото 40px (профіль): тексти рядків починаються рівно. */
export function IconSlot({ icon: Icon }) {
  return (
    <span aria-hidden="true" className="flex size-10 shrink-0 items-center justify-center text-muted-foreground">
      <Icon className="size-5" />
    </span>
  )
}

/** Рядки зведення — без ліній, через 12px, як від краю сторінки (власник 2026-12-10, варіант C: як пункти випадного списку й рядки таблиць). */
export function SummaryList({ label, children }) {
  return (
    <ul aria-label={label} className="flex flex-col gap-3">
      {Children.toArray(children)
        .filter(Boolean)
        .map((child) => (
          <li key={child.key}>{child}</li>
        ))}
    </ul>
  )
}

/* ---------- підсторінка розділу ---------- */

/** Адреса зведення: та сама сторінка без ?sub. */
function useBackTo() {
  const location = useLocation()
  const key = useSubParam()
  const params = new URLSearchParams(location.search)
  params.delete(key)
  const search = params.toString()
  return { pathname: location.pathname, search: search ? `?${search}` : '' }
}

/** Повернутись з підсторінки до зведення (напр. після «Зберегти»). */
export function useCloseSub() {
  const navigate = useNavigate()
  const to = useBackTo()
  return () => navigate(to)
}

/** Адреса підсторінки розділу key: та сама сторінка з ?sub=key. */
function useSubTo() {
  const location = useLocation()
  const param = useSubParam()
  return (key) => {
    const params = new URLSearchParams(location.search)
    params.set(param, key)
    return { pathname: location.pathname, search: `?${params}` }
  }
}

/** Відкритий розділ (blocks[].summary і key збігся з ?sub), або null. */
export function useOpenBlock(blocks) {
  const [params] = useSearchParams()
  const sub = params.get(useSubParam())
  return (sub && blocks.find((b) => b && b.summary && !b.summary.inline && b.key === sub)) || null
}

/** Шлях підсторінки: «Назва сторінки (вкладки) › Розділ»; перший крок — назад до зведення. */
export function useSubCrumbs(pageTitle, block) {
  const back = useBackTo()
  return [{ label: pageTitle, to: back }, { label: block.title }]
}

/**
 * Вікно налаштувань (SettingsLayout) дає підсторінкам місце для шляху в шапці: { label — назва вкладки, setCrumbs }.
 * Поза вікном — null.
 */
export const SettingsCrumbsContext = createContext(null)

/**
 * Розділи з blocks[].summary — рядками зведення (сусідні — однією стрічкою), решта — як є (renderBlock), у тому ж порядку.
 * Відкрито розділ (?sub) — його вміст: на сторінці шапку з шляхом ставить сама сторінка (SubpageHeader), у вікні налаштувань —
 * шлях у шапці вікна (на телефоні — над вмістом).
 *   summary: { icon | media, status, tone, title?, group? } — рядок → підсторінка; { inline } — рядок як є (перемикач, фото);
 *   group — назва над стрічкою (у першого розділу стрічки), коли над нею є інші розділи.
 */
export function SummaryBlocks({ blocks, renderBlocks }) {
  const open = useOpenBlock(blocks)
  const subTo = useSubTo()
  if (open) return <DialogSubpage block={open} />
  // сусідні розділи зі зведенням — одна стрічка; між стрічкою й іншими розділами — 24px
  const groups = []
  for (const b of blocks) {
    const last = groups[groups.length - 1]
    if (b.summary && last?.summary) last.items.push(b)
    else if (b.summary) groups.push({ summary: true, items: [b] })
    else if (last && !last.summary) last.items.push(b)
    else groups.push({ summary: false, items: [b] })
  }
  return (
    <div className="flex flex-col gap-6">
      {groups.map((g) => {
        if (!g.summary) return <div key={g.items[0].title}>{renderBlocks(g.items)}</div>
        // назва над стрічкою (summary.group у першого розділу): «Організації» під формою ключа
        const group = g.items[0].summary.group
        const list = (
          <SummaryList key={g.items[0].key} label={group}>
            {g.items.map((b) =>
              b.summary.inline ? (
                // кілька рядків в одному розділі (масив) — кожен окремим рядком стрічки, з лінією між ними
                Children.toArray(b.summary.inline).map((row, i) => <div key={`${b.key}:${i}`}>{row}</div>)
              ) : (
                <SummaryRow key={b.key} icon={b.summary.icon} media={b.summary.media} title={b.summary.title ?? b.title} status={b.summary.status} tone={b.summary.tone} to={subTo(b.key)} />
              )
            )}
          </SummaryList>
        )
        if (!group) return list
        return (
          <section key={g.items[0].key} aria-label={group} className="flex flex-col gap-3">
            <h2 className="text-lg leading-6 font-semibold">{group}</h2>
            {list}
          </section>
        )
      })}
    </div>
  )
}

/** Підсторінка у вікні налаштувань: шлях — у шапці вікна; на телефоні шапки немає — шлях і назва розділу над вмістом. */
function DialogSubpage({ block }) {
  const dialog = useContext(SettingsCrumbsContext)
  const crumbs = useSubCrumbs(dialog?.label ?? 'Назад', block)
  const phone = useMediaQuery('(max-width: 639.98px)')
  const setCrumbs = dialog?.setCrumbs
  const crumbKey = `${crumbs[0].label}›${block.title}›${crumbs[0].to.search}`
  useEffect(() => {
    if (!setCrumbs) return undefined
    setCrumbs(crumbs)
    return () => setCrumbs(null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [setCrumbs, crumbKey])
  return (
    <div className="flex min-w-0 flex-col gap-6">
      {/* шлях і назва прикріплені вгорі вікна (власник 2026-12-12: «пути … закрепи»), тло вікна ховає рядки під ними */}
      {(phone || !dialog) && (
        <div className={cn('sticky -top-3 z-10 -mx-3 -mt-3 -mb-3 flex flex-col gap-1 p-3 pointer-fine:-mr-0.5 pointer-fine:pr-0.5', dialog ? 'bg-popover' : 'bg-background')}>
          <Breadcrumbs items={crumbs} />
          <h2 className="text-lg leading-6 font-semibold">{block.title}</h2>
        </div>
      )}
      {block.content}
    </div>
  )
}
