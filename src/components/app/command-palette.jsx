import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { useNavigate } from 'react-router-dom'
import { Bell, Cloud, Lock, Moon, PanelLeft, Plus, Search, Settings, ShoppingCart, Sun } from 'lucide-react'

import { splitGroups, useBusiness, useMenuSearch } from '@/components/app/app-menu'
import { openSyncDialog } from '@/components/app/sync-dialog'
import { openNotifications } from '@/components/notifications-dialog'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { useAccountSettings } from '@/hooks/use-account-settings'
import { lockDevice, useLock } from '@/lib/lock'
import { homeOf } from '@/lib/settings-menu'
import { getPanelOpen, openTab, setPanelOpen, subscribeTabs } from '@/lib/tabs'
import { effectiveTheme, setThemePref } from '@/lib/theme'
import { cn } from '@/lib/utils'

/*
 * «Пошук і команди» (Obsidian, етап 4, 2026-11-28): ОДНЕ вікно — і дії («Нова вкладка», «Мої налаштування», «Темна тема»…),
 * і записи (розділи всіх мереж, точки, товари). Відкривається значком «Пошук» у стрічці — гарячих клавіш немає (рішення
 * власника 2026-11-15); у полі ↑ / ↓ вибирають рядок, Enter виконує, Esc закриває.
 * Сітка: вікно 576, кут 12; поле 48; рядки 32 з кутом 4 у полі 8 (12 = 4 + 8); низ 32; текст — у 16 від краю.
 */

const listeners = new Set()
let open = false
const setOpen = (value) => {
  open = value
  listeners.forEach((l) => l())
}
const subscribe = (l) => {
  listeners.add(l)
  return () => listeners.delete(l)
}
const getOpen = () => open

/** Відкрити вікно «Пошук і команди» (стрічка, телефон). */
export const openCommandPalette = () => setOpen(true)

const isDesktopApp = typeof window !== 'undefined' && Boolean(window.ebox?.desktop)

function useActions(close) {
  const navigate = useNavigate()
  const { network, workplace, groups } = useBusiness()
  const { primary } = splitGroups(groups)
  const { enabled: canLock } = useLock()
  const openAccountSettings = useAccountSettings()
  const panelOpen = useSyncExternalStore(subscribeTabs, getPanelOpen, getPanelOpen)
  const run = (fn) => () => {
    close()
    fn()
  }
  const landing = network ? homeOf(network, workplace.storeId) : '/'
  const dark = effectiveTheme() === 'dark'
  return [
    primary && { key: 'sale', label: 'Відкрити касу', icon: ShoppingCart, run: run(() => navigate(primary.to)) },
    landing && { key: 'tab', label: 'Нова вкладка', icon: Plus, run: run(() => navigate(openTab(landing))) },
    { key: 'panel', label: panelOpen ? 'Сховати панель' : 'Показати панель', icon: PanelLeft, run: run(() => setPanelOpen(!panelOpen)) },
    { key: 'notes', label: 'Сповіщення', icon: Bell, run: run(openNotifications) },
    isDesktopApp && { key: 'sync', label: 'Синхронізація', icon: Cloud, run: run(openSyncDialog) },
    { key: 'theme', label: dark ? 'Світла тема' : 'Темна тема', icon: dark ? Sun : Moon, run: run(() => setThemePref(dark ? 'light' : 'dark')) },
    { key: 'settings', label: 'Мої налаштування', icon: Settings, run: run(() => openAccountSettings()) },
    canLock && { key: 'lock', label: 'Заблокувати', icon: Lock, run: run(lockDevice) },
  ].filter(Boolean)
}

export function CommandPalette() {
  const isOpen = useSyncExternalStore(subscribe, getOpen, getOpen)
  const navigate = useNavigate()
  const [query, setQuery] = useState('')
  const [hl, setHl] = useState(0)
  const listRef = useRef(null)
  const close = () => setOpen(false)
  const actions = useActions(close)
  const found = useMenuSearch(query)

  // новий пошук — з чистого аркуша
  useEffect(() => {
    if (isOpen) {
      setQuery('')
      setHl(0)
    }
  }, [isOpen])

  const groups = useMemo(() => {
    const words = query.trim().toLocaleLowerCase('uk').split(/\s+/).filter(Boolean)
    const acts = actions.filter((a) => words.every((w) => a.label.toLocaleLowerCase('uk').includes(w)))
    const out = []
    if (acts.length) out.push({ title: 'Дії', items: acts.map((a) => ({ key: `a:${a.key}`, label: a.label, icon: a.icon, run: a.run })) })
    for (const g of found ?? []) out.push({ title: g.title, items: g.items.map((x) => ({ key: x.key, label: x.label, sub: x.sub, icon: x.icon, run: () => (close(), navigate(x.to)) })) })
    return out
  }, [query, actions, found, navigate])
  const flat = groups.flatMap((g) => g.items)
  const at = Math.min(hl, Math.max(0, flat.length - 1))

  // вибраний рядок — у видимій частині списку
  useEffect(() => {
    listRef.current?.querySelector('[data-hl="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [at, query])

  let i = -1
  return (
    <Dialog open={isOpen} onOpenChange={setOpen}>
      <DialogContent bare className="sm:top-20 sm:max-w-xl sm:translate-y-0" onOpenAutoFocus={(e) => (e.preventDefault(), e.currentTarget.querySelector('input')?.focus())}>
        <DialogTitle className="sr-only">Пошук і команди</DialogTitle>
        <div className="flex h-12 shrink-0 items-center gap-2 px-4 shadow-[inset_0_-1px_0_var(--ob-line)]">
          <Search aria-hidden="true" className="size-4 shrink-0 text-gs-700" />
          <input
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
              setHl(0)
            }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') (e.preventDefault(), setHl((at + 1) % Math.max(1, flat.length)))
              if (e.key === 'ArrowUp') (e.preventDefault(), setHl((at - 1 + flat.length) % Math.max(1, flat.length)))
              if (e.key === 'Enter' && flat[at]) (e.preventDefault(), flat[at].run())
            }}
            placeholder="Дія, розділ, точка або товар…"
            aria-label="Пошук і команди"
            aria-controls="command-list"
            aria-activedescendant={flat[at] ? `cmd-${at}` : undefined}
            autoComplete="off"
            spellCheck={false}
            className="min-w-0 flex-1 bg-transparent text-base text-gs-1000 outline-none placeholder:text-gs-700"
          />
        </div>
        <div ref={listRef} id="command-list" role="listbox" aria-label="Результати" className="flex max-h-88 min-h-0 flex-col overflow-y-auto p-2">
          {!flat.length && <p className="flex h-8 items-center px-2 text-sm text-muted-foreground">Нічого не знайдено</p>}
          {groups.map((g) => (
            <div key={g.title} role="group" aria-label={g.title} className="flex flex-col">
              <div className="flex h-7 items-center px-2 text-xs font-medium text-gs-700">{g.title}</div>
              {g.items.map((x) => {
                i += 1
                const me = i
                return (
                  <div
                    key={x.key}
                    id={`cmd-${me}`}
                    role="option"
                    aria-selected={me === at}
                    data-hl={me === at}
                    onMouseMove={() => me !== at && setHl(me)}
                    onClick={x.run}
                    className={cn('flex h-8 shrink-0 cursor-pointer items-center gap-2 rounded-md px-2 text-sm', me === at && 'bg-gs-a200')}
                  >
                    {x.icon && <x.icon aria-hidden="true" className="size-4 shrink-0 text-gs-700" />}
                    <span className="min-w-0 flex-1 truncate">{x.label}</span>
                    {x.sub && <span className="max-w-48 truncate text-xs text-gs-700">{x.sub}</span>}
                  </div>
                )
              })}
            </div>
          ))}
        </div>
        <div className="flex h-8 shrink-0 items-center px-4 text-xs text-gs-700 shadow-[inset_0_1px_0_var(--ob-line)]">↑ ↓ — вибрати · Enter — виконати · Esc — закрити</div>
      </DialogContent>
    </Dialog>
  )
}
