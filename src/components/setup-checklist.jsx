import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Check } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { usePlaceSettings } from '@/components/networks/place-settings-provider'
import { useAccountSettings } from '@/hooks/use-account-settings'
import { useAuth } from '@/hooks/use-auth'
import { useKep } from '@/hooks/use-kep'
import { useNetworkProducts } from '@/hooks/use-products'
import { useShiftHistory, useShifts } from '@/hooks/use-shifts'
import { storeCashState } from '@/lib/prro'
import { locationProductsPath, salePath } from '@/lib/routes'
import { cn } from '@/lib/utils'

const HIDDEN_KEY = 'ebox.setupHidden'

function readHidden() {
  try {
    return JSON.parse(localStorage.getItem(HIDDEN_KEY) ?? '{}') ?? {}
  } catch {
    return {}
  }
}

/**
 * Кроки до першого продажу (рішення власника 2026-11-17): магазин → товари → ключ КЕП → каса з ДПС → перший чек.
 * steps: [{ key, title, text, done, action?: { label, onClick } }]
 */
export function useSetupSteps(network, store) {
  const navigate = useNavigate()
  const openAccount = useAccountSettings()
  const openPlace = usePlaceSettings()
  const kep = useKep()
  const products = useNetworkProducts(network?.id)
  const shifts = useShifts()
  const history = useShiftHistory()
  if (!network || !store) return null
  const sold = [...Object.values(shifts ?? {}), ...(history ?? [])].some(
    (s) => s?.storeId === store.id && (s.receipts ?? []).some((r) => r.type !== 'return')
  )
  return [
    { key: 'store', title: 'Створіть магазин', text: store.name, done: true },
    {
      key: 'products',
      title: 'Додайте товари',
      text: 'Вручну, сканером або з Excel',
      done: products.length > 0,
      action: { label: 'Додати товари', onClick: () => navigate(locationProductsPath(network.id, 'stores', store.id)) },
    },
    {
      key: 'kep',
      title: 'Завантажте ключ КЕП',
      text: 'Електронний підпис ФОП — для чеків у податковій',
      done: Boolean(kep),
      action: { label: 'Завантажити', onClick: () => openAccount('kep') },
    },
    {
      key: 'cash',
      title: 'Підключіть касу',
      text: 'Програмна каса (ПРРО) з податкової для цього магазину',
      done: ['ok', 'test'].includes(storeCashState(network, store.id)),
      action: { label: 'Підключити', onClick: () => openPlace(network.id, 'cash') },
    },
    {
      key: 'sale',
      title: 'Проведіть перший продаж',
      text: 'Зміна відкриється сама з першим чеком',
      done: sold,
      action: { label: 'Відкрити касу', onClick: () => navigate(salePath(network.id, store.id)) },
    },
  ]
}

/**
 * Блок «Почнімо» для власника (Головна, сторінка магазину): «Почнімо» і «N з 5» → «Сховати» праворуч (запам’ятовується
 * для цього магазину на пристрої) → кроки рядками в блоці (зроблений — зелена галочка й сірий текст; перший незроблений —
 * зелений номер і головна кнопка; інші — сірий номер і кнопка outline). Усе зроблено — блоку немає.
 */
export function SetupChecklist({ network, store, className }) {
  const { currentUser } = useAuth()
  const steps = useSetupSteps(network, store)
  const hideKey = `${currentUser?.id}:${store?.id}`
  const [hidden, setHidden] = useState(() => Boolean(readHidden()[hideKey]))
  if (!steps || !network?.access?.isOwner || hidden) return null
  const done = steps.filter((s) => s.done).length
  if (done === steps.length) return null
  const current = steps.find((s) => !s.done)?.key

  const hide = () => {
    setHidden(true)
    try {
      localStorage.setItem(HIDDEN_KEY, JSON.stringify({ ...readHidden(), [hideKey]: true }))
    } catch {
      // не вдалося запам’ятати — блок повернеться після перезавантаження
    }
  }

  return <StepsBlock title="Почнімо" progress={`${done} з ${steps.length}`} steps={steps} current={current} onHide={hide} className={className} />
}

/** Розмітка кроків — спільна для «Почнімо» нового власника (ще без магазину) і SetupChecklist. */
export function StepsBlock({ title, progress, steps, current, onHide, className }) {
  return (
    <section aria-label={title} className={cn('flex w-full flex-col gap-4', className)}>
      <div className="flex min-h-10 items-center gap-2">
        <h2 className="text-xl leading-tight font-semibold tracking-tight">{title}</h2>
        {progress && <span className="text-sm text-muted-foreground tabular-nums">{progress}</span>}
        {onHide && (
          <Button type="button" variant="secondary" className="ml-auto text-muted-foreground" onClick={onHide}>
            Сховати
          </Button>
        )}
      </div>
      <ol className="surface flex flex-col divide-y overflow-hidden rounded-[24px]">
        {steps.map((step, index) => {
          const isCurrent = step.key === current
          return (
            <li key={step.key} className="flex min-h-14 flex-wrap items-center gap-2 p-2">
              <span
                aria-hidden="true"
                className={cn(
                  'flex size-8 shrink-0 items-center justify-center rounded-full text-sm font-semibold',
                  step.done || isCurrent ? 'bg-primary text-primary-foreground' : 'bg-control text-muted-foreground'
                )}
              >
                {step.done ? <Check className="size-4" /> : index + 1}
              </span>
              <span className="flex min-w-0 flex-1 flex-col gap-1">
                <span className={cn('text-sm font-medium', (step.done || !isCurrent) && 'text-muted-foreground')}>
                  {step.title}
                  {step.done && <span className="sr-only"> — зроблено</span>}
                </span>
                <span className="text-xs text-muted-foreground">{step.text}</span>
              </span>
              {!step.done && step.action && (
                <Button type="button" variant={isCurrent ? 'default' : 'secondary'} onClick={step.action.onClick} className="max-sm:w-full">
                  {step.action.icon && <step.action.icon aria-hidden="true" />}
                  {step.action.label}
                </Button>
              )}
            </li>
          )
        })}
      </ol>
    </section>
  )
}
