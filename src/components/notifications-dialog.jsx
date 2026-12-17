import { plural } from '@/lib/plural'
import { cn } from '@/lib/utils'
import { useState, useSyncExternalStore } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowDownToLine, ArrowUpFromLine, Bell, CalendarDays, Check, ChevronRight, Download, KeyRound, RefreshCw, RotateCw, Send, Sparkles, TriangleAlert, UserCheck, X } from 'lucide-react'

import { PanelIconButton } from '@/components/panel-icon-button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useAccountSettings } from '@/hooks/use-account-settings'
import { useVisibleNotifications } from '@/hooks/use-notifications'
import { canHide, hideNotification } from '@/lib/hidden-notifications'
import { applyFreshInterface, downloadUpdate, installUpdate } from '@/lib/desktop-update'
import { pauseNotices, showNotice } from '@/lib/notices'
import { locationStockPath } from '@/lib/routes'
import { answerAccessRequest } from '@/lib/members'
import { answerWorkplaceNotice } from '@/lib/workplace'
import { receiveTransfer, rejectRequest, sendTransfer } from '@/lib/stock-docs'
import { EmptyState } from '@/components/empty-state'
import { SyncRejected } from '@/components/sync-rejected'
import { retryRejected } from '@/lib/sync'
import { useWhatsNewUnseen, WHATS_NEW, WHATS_NEW_PATH } from '@/lib/whats-new'
import { IconBox, ListBox } from '@/components/list-box'
import { dateTimeShort as dateFormat } from '@/lib/format'

const ICONS = {
  approve: ArrowUpFromLine,
  receive: ArrowDownToLine,
  'web-ready': RefreshCw,
  'update-ready': RefreshCw,
  'update-downloading': RefreshCw,
  'update-available': RefreshCw,
  'staff-request': UserCheck,
  'workplace-request': UserCheck,
  'workplace-outside': TriangleAlert,
  'cashier-key': KeyRound,
  'sync-rejected': TriangleAlert,
  shift: CalendarDays,
}

/* Вікно відкривається звідусіль (кнопка «Сповіщення» в лівій панелі) — живе в каркасі програми,
   а не в панелі, щоб на телефоні не зникати разом із панеллю, що виїжджає. */
const listeners = new Set()
let isOpen = false
const setOpen = (value) => {
  isOpen = value
  pauseNotices(value)
  listeners.forEach((listener) => listener())
}
export const openNotifications = () => setOpen(true)
const subscribe = (listener) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/**
 * Дії просто зі сповіщення (без відкриття документа):
 *   approve — «Відхилити» / «Відправити» (запит товару: відправляємо стільки, скільки просили);
 *   receive — «Прийняти» (усе, що відправили);
 * Після дії — вікно закривається і ПЕРЕНОСИТЬ туди, де документ тепер: «Облік» цієї точки з ним
 * праворуч (запрошення прийняли — сторінка мережі; відхилили — лишаємось у вікні); унизу —
 * сповіщення «що сталося і де це». run → { notice, to }.
 */
const docPlace = (n) => `${locationStockPath(n.networkId, n.locationKind, n.locationId)}?doc=${n.docId}`
const ACTIONS = {
  // власник просить ключ касира — «Налаштування» → «Ключ касира» (там «Хто видав ключ» → файл → пароль)
  'cashier-key': [
    {
      key: 'add',
      label: 'Додати ключ',
      icon: KeyRound,
      run: async () => ({ notice: null, to: null, settingsTab: 'cashier-key' }),
    },
  ],
  // працівник просить продавати сьогодні в іншому магазині: «Відхилити» → «Дозволити на сьогодні»
  'workplace-request': [
    {
      key: 'decline',
      label: 'Відхилити',
      icon: X,
      variant: 'secondary',
      run: async (n) => {
        await answerWorkplaceNotice(n.noticeId, 'decline')
        return { notice: { title: `Запит від «${n.staffName}» відхилено`, text: 'Доступ працівника не змінився.' }, to: null }
      },
    },
    {
      key: 'allow',
      label: 'Дозволити на сьогодні',
      icon: Check,
      run: async (n) => {
        await answerWorkplaceNotice(n.noticeId, 'allow')
        return { notice: { title: `«${n.staffName}» може працювати в «${n.store}»`, text: 'До кінця дня. Правила — як у магазині, де продає завжди.' }, to: null }
      },
    },
  ],
  'workplace-outside': [
    {
      key: 'seen',
      label: 'Зрозуміло',
      icon: Check,
      variant: 'secondary',
      run: async (n) => {
        await answerWorkplaceNotice(n.noticeId, 'seen')
        return { notice: null, to: null }
      },
    },
  ],
  // працівник просить дозволу працювати (неробочий час / призупинено): «Відхилити» → «Дозволити»
  'staff-request': [
    {
      key: 'decline',
      label: 'Відхилити',
      icon: X,
      variant: 'secondary',
      run: async (n) => {
        await answerAccessRequest(n.networkId, n.staffId, false)
        return { notice: { title: `Запит від «${n.staffName}» відхилено`, text: 'Працівник лишається в режимі «лише перегляд».' }, to: null }
      },
    },
    {
      key: 'allow',
      label: 'Дозволити',
      icon: Check,
      run: async (n) => {
        await answerAccessRequest(n.networkId, n.staffId, true)
        return {
          notice: {
            title: n.requestKind === 'paused' ? `Роботу «${n.staffName}» відновлено` : `«${n.staffName}» може працювати до кінця дня`,
            text: 'Програма працівника відкриється для роботи сама за кілька секунд.',
          },
          to: null,
        }
      },
    },
  ],
  // сервер не прийняв зміни — надіслати всі ще раз (кожну окремо прибирають у списку під текстом)
  'sync-rejected': [
    {
      key: 'retry',
      label: 'Повторити',
      icon: RotateCw,
      run: async () => {
        await retryRejected()
        return { notice: null, to: null }
      },
    },
  ],
  // нова версія інтерфейсу (сайт і програма) — оновиться сама в спокійний момент (lib/desktop-update.js); тут — одразу
  'web-ready': [
    {
      key: 'reload',
      label: 'Оновити зараз',
      icon: RotateCw,
      run: async () => {
        await applyFreshInterface()
        return { notice: null, to: null }
      },
    },
  ],
  // оновлення програми для Windows: готове — «Перезапустити»; доступне (автозавантаження вимкнено) — «Завантажити»
  'update-ready': [
    {
      key: 'restart',
      label: 'Перезапустити й оновити',
      icon: RotateCw,
      run: () => {
        installUpdate()
        return { notice: null, to: null }
      },
    },
  ],
  'update-available': [
    {
      key: 'download',
      label: 'Завантажити',
      icon: Download,
      run: () => {
        downloadUpdate()
        return { notice: null, to: null }
      },
    },
  ],
  approve: [
    {
      key: 'reject',
      label: 'Відхилити',
      icon: X,
      variant: 'secondary',
      run: (n) => {
        const done = rejectRequest(n.docId)
        return {
          notice: { title: `Запит від «${done.toName}» відхилено`, text: `Він у «Облік» точки «${done.fromName}» зі статусом «відхилено».` },
          to: docPlace(n),
        }
      },
    },
    {
      key: 'send',
      label: 'Відправити',
      icon: Send,
      run: (n) => {
        const done = sendTransfer(n.docId)
        return {
          notice: {
            title: `Запит схвалено — товар відправлено в «${done.toName}»`,
            text: `Переміщення № ${done.number} — у «Облік» точки «${done.fromName}» зі статусом «в дорозі», доки його не приймуть.`,
          },
          to: docPlace(n),
        }
      },
    },
  ],
  receive: [
    {
      key: 'receive',
      label: 'Прийняти',
      icon: Check,
      run: (n) => {
        const done = receiveTransfer(n.docId)
        return {
          notice: {
            title: `Товар від «${done.fromName}» прийнято`,
            text: `Переміщення № ${done.number} — у «Облік» точки «${done.toName}» зі статусом «прийнято». Залишки оновлено.`,
          },
          to: docPlace(n),
        }
      },
    },
  ],
}

/**
 * Вікно «Сповіщення» — усе, що чекає дії саме цього користувача в усіх мережах, магазинах і
 * складах, де він є й має на це правило (lib/notifications.js), нові зверху.
 * Рядок (ListBox — як усі списки: без рамки, лінії між рядками; плашка наведення 6px урівень із краями вмісту вікна, поле 12px): значок IconBox → що треба зробити
 * (назва), де це (мережа · точка · дата) і що в документі (позиції · кількість), 4px → кнопки-іконки
 * 40px праворуч НАВПРОТИ, через 8px, без тексту (назва — підказкою): «Відхилити» з рамкою → головна
 * дія заповнена. Натиснули на сповіщення (будь-де, крім кнопок) — вікно закривається і відкривається
 * саме там («Облік» точки з документом праворуч; запрошення — «Торгові мережі»). Помилка — під текстом.
 * Першим рядком завжди «Що нового в EBox» (власник 2026-12-12, варіант C: «всегда был вверху»): поки сторінку не відкривали
 * на цьому пристрої — синій кружок у рядку й на дзвіночку; відкрили — рядок лишається, але вже без синього.
 * Немає сповіщень — під ним «Сповіщень немає». Список прокручується у вікні.
 */
const dayFormat = new Intl.DateTimeFormat('uk-UA', { day: 'numeric', month: 'long' })

/** «Що нового в EBox» — перший і єдиний такий рядок «Сповіщень», завжди; скільки оновлень вийшло останнім днем — під назвою. Синій кружок — лише поки не відкривали. */
function WhatsNewRow({ onOpen }) {
  const unseen = useWhatsNewUnseen()
  const last = WHATS_NEW[0]
  const count = WHATS_NEW.filter((x) => x.date === last.date).length
  return (
    <li className="flex flex-col gap-1">
      <div className="relative flex items-center gap-3 rounded-md p-3 transition-colors has-[button[data-open]:hover]:bg-gs-100">
        <IconBox icon={Sparkles} />
        <button
          type="button"
          data-open=""
          onClick={onOpen}
          aria-label={unseen ? 'Що нового в EBox — є нове' : 'Що нового в EBox'}
          className="flex min-w-0 flex-1 flex-col gap-1 text-left outline-none after:absolute after:inset-0 after:rounded-md focus-visible:after:ring-[3px] focus-visible:after:ring-ring focus-visible:after:ring-inset"
        >
          <span className="text-sm font-medium">Що нового в EBox</span>
          <span className="text-xs text-muted-foreground">
            {dayFormat.format(new Date(last.date))} · {plural(count, ['оновлення', 'оновлення', 'оновлень'])}
          </span>
        </button>
        {/* вийшло нове — рядок просто світиться синім кружком (власник 2026-12-12: «просто эта панелька загораеться синим кружком») */}
        {unseen && <span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-gs-accent" />}
        <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
      </div>
    </li>
  )
}

export function NotificationsDialog() {
  const open = useSyncExternalStore(subscribe, () => isOpen)
  const { list } = useVisibleNotifications()
  const navigate = useNavigate()
  const openAccountSettings = useAccountSettings()

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Сповіщення{list.length > 0 ? ` · ${list.length}` : ''}</DialogTitle>
        </DialogHeader>
        {/* обгортка: список — останній у ній, тож без лінії під ним (рядки без ліній, варіант C) */}
        <div className="flex min-h-0 flex-col">
          <ListBox as="ul" aria-label="Сповіщення" className="-mx-1 max-h-[60vh] gap-3 overflow-y-auto pt-3 pb-0">
            <WhatsNewRow
              onOpen={() => {
                setOpen(false)
                navigate(WHATS_NEW_PATH)
              }}
            />
            {list.map((n) => (
              <NotificationRow
                // інший вид (оновлення: доступне → завантажується → готове) — новий рядок, без стану попередньої кнопки
                key={`${n.id}:${n.kind}`}
                notification={n}
                onOpen={() => {
                  setOpen(false)
                  // оновлення програми — «Налаштування» → «Про програму»
                  if (n.settingsTab) openAccountSettings(n.settingsTab)
                  else if (n.to) navigate(n.to)
                }}
                onDone={(to, settingsTab) => {
                  if (!to && !settingsTab) return
                  setOpen(false)
                  if (settingsTab) openAccountSettings(settingsTab)
                  else navigate(to)
                }}
              />
            ))}
          </ListBox>
        </div>
        {list.length === 0 && <EmptyState icon={Bell} title="Сповіщень немає" className="pt-0" />}

      </DialogContent>
    </Dialog>
  )
}

function NotificationRow({ notification: n, onOpen, onDone }) {
  const Icon = ICONS[n.kind] ?? Bell
  const [busy, setBusy] = useState(null)
  const [error, setError] = useState('')
  const actions = ACTIONS[n.kind] ?? []
  const Open = n.still ? 'div' : 'button'

  const run = async (action) => {
    setBusy(action.key)
    setError('')
    try {
      const { notice, to, settingsTab } = await action.run(n)
      // переносимо туди, де документ тепер (або сторінка мережі); лишаємось у вікні — кнопки знову доступні
      // (оновлення: «Завантажити» → смуга → «Перезапустити» одразу, без повторного відкриття вікна)
      setBusy(null)
      onDone(to, settingsTab)
      // після закриття вікна — «що сталося і де це»; вікно лишилось відкритим — не показуємо (рядок і так зник)
      if (notice) showNotice(notice)
    } catch (err) {
      setError(err?.message || 'Не вдалося виконати дію. Спробуйте ще раз.')
      setBusy(null)
    }
  }

  return (
    // увесь рядок — посилання туди, де сповіщення (розтягнута кнопка); дії — іконками праворуч, поверх неї.
    // Наведення — заокруглена (6px) плашка gs-100 урівень із заголовком і × (список -mx-1 знімає його поле 4px); усередині 12px
    // з усіх боків — як поле вікна й відступ × від краю (рішення власника 2026-12-02); між рядками — лінії списку
    // останній рядок — без нижніх 4px: плашка до краю вікна 12px, як зліва, справа й до × згори (власник 2026-12-06)
    <li className="flex flex-col gap-1">
      <div className={cn('relative flex items-center gap-3 rounded-md p-3 transition-colors has-[button[data-open]:hover]:bg-gs-100', 'max-sm:flex-wrap')}>
        <IconBox icon={Icon} />
        {/* still — відкривати нікуди (сервер не прийняв зміни): текст, а не кнопка, інакше натискання просто закривало б вікно */}
        <Open
          {...(n.still ? {} : { type: 'button', 'data-open': '', onClick: onOpen })}
          className={cn('flex min-w-0 flex-1 flex-col gap-1 text-left', !n.still && 'outline-none after:absolute after:inset-0 after:rounded-md focus-visible:after:ring-[3px] focus-visible:after:ring-ring focus-visible:after:ring-inset')}
        >
          <span className="text-sm font-medium">{n.title}</span>
          <span className="truncate text-xs text-muted-foreground">
            {n.place}
            {n.date ? ` · ${dateFormat.format(new Date(n.date))}` : ''}
          </span>
          {n.summary && <span className="text-xs whitespace-pre-line text-muted-foreground">{n.summary}</span>}
          {/* завантаження оновлення — смуга, як у «Про програму» */}
          {n.progress != null && (
            <span role="progressbar" aria-label="Завантаження оновлення" aria-valuemin={0} aria-valuemax={100} aria-valuenow={n.progress} className="mt-1 block h-2 overflow-hidden rounded-full bg-gs-200">
              <span className="block h-full rounded-full bg-primary transition-[width]" style={{ width: `${n.progress}%` }} />
            </span>
          )}
        </Open>
        {/* дії — словами (власник 2026-12-16), на телефоні — рядком під текстом; «Сховати» (×) — найтихіша, першою: сповіщення просто зникає (власник 2026-12-10: «если удалил оно пропало и все»);
            справа лишається червоною крапкою на своєму місці, доки її не зроблено; важливі (оновлення) — без кошика */}
        <div className={cn('relative z-10 flex shrink-0 items-center gap-3', actions.length > 0 && 'max-sm:w-full max-sm:justify-end')}>
          {canHide(n) && <PanelIconButton label="Сховати сповіщення" text="Сховати" icon={X} variant="ghost" disabled={Boolean(busy)} onClick={() => hideNotification(n)} />}
          {actions.map((action) => (
              <PanelIconButton
                key={action.key}
                label={action.label}
                icon={action.icon}
                variant={action.variant ?? 'default'}
                busy={busy === action.key}
                disabled={Boolean(busy)}
                onClick={() => run(action)}
              />
          ))}
        </div>
      </div>
      {n.kind === 'sync-rejected' && (
        // під текстом сповіщення, як і помилка нижче; від тексту й до краю — 12px, як усюди в рядку
        <div className="relative z-10 -mt-1 pr-3 pb-3 pl-11">
          <SyncRejected />
        </div>
      )}
      {error && (
        <p role="alert" className="relative z-10 px-3 pb-1 pl-11 text-sm text-destructive">
          {error}
        </p>
      )}
    </li>
  )
}
