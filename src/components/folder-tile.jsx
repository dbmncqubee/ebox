import { Children, isValidElement } from 'react'
import { Link } from 'react-router-dom'
import { Folder, Plus } from 'lucide-react'

import { CountBadge } from '@/components/count-badge'
import { cn } from '@/lib/utils'

/*
 * Місця й розділи КВАДРАТНИМИ ПЛИТКАМИ-ЗНАЧКАМИ (рішення власника 2026-11-22, варіант I з ux-plan/tiles-2026-11-22):
 * як ярлики на робочому столі — квадрат (тло, тонка лінія, радіус 12), по центру значок 32 → 12px → назва (14 medium,
 * до 2 рядків). Сітка на всю ширину: колонки від 136px (auto-fill), між плитками 12px. Лічильник сповіщень — у
 * правому верхньому куті, тривога («Немає каси») — червона крапка в лівому верхньому. «Додати…» — остання плитка без тла.
 */

const isAdd = (child) => isValidElement(child) && child.type === AddTile

const TILE =
  'relative flex aspect-square w-full flex-col items-center justify-center gap-3 rounded-xl p-3 text-center text-sm transition-colors'
const ICON = 'size-8 shrink-0'

/** Сітка плиток на всю ширину; «Додати…» — завжди останньою. */
export function FolderGrid({ children }) {
  const items = Children.toArray(children).filter(Boolean)
  if (items.length === 0) return null
  const ordered = [...items.filter((c) => !isAdd(c)), ...items.filter(isAdd)]
  return (
    <ul className="grid grid-cols-[repeat(auto-fill,minmax(8.5rem,1fr))] gap-3">
      {ordered.map((child) => (
        <li key={child.key}>{child}</li>
      ))}
    </ul>
  )
}

/** Розділ: заголовок (16px, рядок 36px) → плитки. */
export function FolderSection({ title, children }) {
  const has = Children.toArray(children).some(Boolean)
  return (
    <section className="flex flex-col gap-3">
      <h2 className="flex min-h-9 items-center text-base font-semibold text-gs-1000">{title}</h2>
      {has && <FolderGrid>{children}</FolderGrid>}
    </section>
  )
}

/**
 * Плитка місця / розділу. Уся плитка — посилання (to); без to — без переходу (точка в архіві).
 * warning — червона крапка в куті (текст — у підказці й для читачів екрана); count — лічильник у куті;
 * description — лише для читачів екрана й у підказці, видимим (під назвою, сірим) — якщо showDescription;
 * action — кнопки під назвою (архів); icon — значок (tone "warning" — жовтий).
 */
export function FolderTile({ to, title, description, showDescription = false, warning, action, count = 0, icon: Icon = Folder, tone }) {
  const Body = to ? Link : 'div'
  const hint = [title, description, warning].filter(Boolean).join(' · ')
  return (
    <div
      title={hint}
      className={cn(
        TILE,
        'bg-gs-bg text-gs-1000 shadow-gs-border',
        to && 'has-[a:hover]:bg-gs-100 has-[a:focus-visible]:outline-2 has-[a:focus-visible]:outline-offset-2 has-[a:focus-visible]:outline-gs-blue'
      )}
    >
      <Icon
        className={cn(ICON, tone === 'warning' ? 'text-amber-600 dark:text-amber-400' : 'text-gs-1000')}
        strokeWidth={1.5}
        aria-hidden="true"
      />
      <Body {...(to ? { to } : {})} className={cn('flex min-w-0 max-w-full flex-col gap-1 outline-none', to && 'after:absolute after:inset-0 after:rounded-xl')}>
        <span className="line-clamp-2 font-medium break-words">{title}</span>
        {description &&
          (showDescription ? (
            <span className="line-clamp-2 text-gs-900">{description}</span>
          ) : (
            <span className="sr-only">{description}</span>
          ))}
        {warning && <span className="sr-only">{warning}</span>}
      </Body>
      {warning && <span aria-hidden="true" className="absolute top-3 left-3 size-2 rounded-full bg-gs-red" />}
      {count > 0 && <CountBadge count={count} className="absolute top-3 right-3" />}
      {action && <div className="relative z-10 flex justify-center">{action}</div>}
    </div>
  )
}

/** «Додати…» — остання плитка сітки, без тла: плюс 32 і назва сірим. */
export function AddTile({ title, onClick }) {
  return (
    <button
      type="button"
      aria-haspopup="dialog"
      onClick={onClick}
      className={cn(
        TILE,
        'text-gs-900 outline-none hover:bg-gs-a100 hover:text-gs-1000 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gs-blue'
      )}
    >
      <Plus className={ICON} strokeWidth={1.5} aria-hidden="true" />
      <span className="line-clamp-2 font-medium">{title}</span>
    </button>
  )
}
