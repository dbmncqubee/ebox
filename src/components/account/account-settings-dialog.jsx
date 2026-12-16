import { lazy, useCallback, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { BellRing, FileKey, Info, KeyRound, LogOut, MonitorCog, Palette, ShieldCheck, UserRound, Volume2 } from 'lucide-react'

import { ConfirmDeleteButton } from '@/components/confirm-delete-button'
// вкладки вантажаться, коли їх уперше відкрили (швидший старт програми; components/settings-dialog.jsx — Suspense)
const named = (load, name) => lazy(() => load().then((m) => ({ default: m[name] })))
const AppearanceTab = named(() => import('@/components/account/appearance-tab'), 'AppearanceTab')
const KepTab = named(() => import('@/components/account/kep-tab'), 'KepTab')
const CashierKeyTab = named(() => import('@/components/account/cashier-key-tab'), 'CashierKeyTab')
const NotificationsTab = named(() => import('@/components/account/notifications-tab'), 'NotificationsTab')
const ProfileTab = named(() => import('@/components/account/profile-tab'), 'ProfileTab')
const SecurityTab = named(() => import('@/components/account/security-tab'), 'SecurityTab')
const SoundTab = named(() => import('@/components/account/sound-tab'), 'SoundTab')
const SystemTab = named(() => import('@/components/account/system-tab'), 'SystemTab')
const AboutTab = named(() => import('@/components/account/about-tab'), 'AboutTab')
/** Програма для Windows (є міст window.ebox.system) — як isDesktop у system-tab, без завантаження вкладки. */
const isDesktop = () => typeof window !== 'undefined' && typeof window.ebox?.system?.get === 'function'
import { SettingsDialog, SettingsLayout } from '@/components/settings-dialog'
import { CountBadge } from '@/components/count-badge'
import { useMyCashierKey } from '@/lib/cashier-keys'
import { useSettingsDots } from '@/hooks/use-notifications'
import { useAuth } from '@/hooks/use-auth'
import { useNetworks } from '@/hooks/use-networks'
import { worksForOthers } from '@/lib/shift-notices'
import { AccountSettingsContext } from '@/lib/account-settings-context'
import { useSafeLogout } from '@/components/app/safe-logout'
import { formatShortName } from '@/lib/user-name'

/**
 * Окно «Налаштування» активного профиля — тот же каркас, что у сетей:
 *   «Профіль» — имя и почта;
 *   «Безпека» — смена пароля, устройства, выход с устройств (с паролем);
 *   «Організації» — ключі КЕП власника: один ключ = одна організація (ФОП чи юрособа), дані з кабінету ДПС;
 *     працівник вкладки не бачить);
 *   «Сповіщення» — лише працівнику: нагадування про зміни на цей пристрій чи поштою (власник 2026-12-16);
 *   «Вигляд» — тема: системна / світла / темна (на этом устройстве);
 *   «Система» — лише програма для Windows: запуск разом з Windows, у треї, що робить хрестик;
 *   «Про програму» — лише програма для Windows: версія, перевірка й автозавантаження оновлень;
 *   «Звук» — сигналы сканера на этом устройстве (вкл./выкл., проверка);
 *   принтерів і терміналів тут немає (власник 2026-12-09): принтер вибирають у вікні друку, термінал — на касі;
 * В самом низу списка вкладок — «Вийти з акаунта» (красная, с подтверждением): выход из этого
 * профиля на этом устройстве; остался другой профиль — работаем в нём, иначе страница входа.
 * Живёт в каркасе приложения (а не в панели), чтобы на телефоне не пропадать
 * вместе с выезжающей панелью. Открыть: useAccountSettings()().
 */
export function AccountSettingsProvider({ children }) {
  const [open, setOpen] = useState(false)
  // відкрити на потрібній вкладці: useAccountSettings()('about')
  const [tab, setTab] = useState(null)
  const openSettings = useCallback((value) => {
    setTab(typeof value === 'string' ? value : null)
    setOpen(true)
  }, [])
  const { currentUser } = useAuth()
  const navigate = useNavigate()
  // вихід: спершу надіслати незбережене, не вийшло — питаємо (components/app/safe-logout.jsx); лишився інший профіль — працюємо
  // в ньому; ні — головна: на сайті привітання, у програмі «Вхід» (RequireAuth)
  const { requestLogout, dialog: logoutDialog } = useSafeLogout(() => {
    setOpen(false)
    navigate('/', { replace: true })
  })
  // ключ касира (працівник): вкладка — поки власник просить ключ або ключ уже є; запит чекає — червона крапка
  const cashierKey = useMyCashierKey()
  const keyAsked = cashierKey.requests.length
  const employee = worksForOthers(useNetworks())
  // справа на вкладці (ключ касира, оновлення) — червона крапка біля її назви, і коли сповіщення сховали
  const dots = useSettingsDots().tabs
  const withDots = (tabs) => tabs.map((t) => (dots[t.value] && !t.badge ? { ...t, badge: <CountBadge count={dots[t.value]} dot className="static ml-auto ring-0" /> } : t))

  return (
    <AccountSettingsContext.Provider value={openSettings}>
      {children}
      <SettingsDialog
        item={currentUser}
        open={open && Boolean(currentUser)}
        onOpenChange={setOpen}
      >
        {(user) => (
          <SettingsLayout
            key={`${user.id}:${tab ?? ''}`}
            defaultTab={tab ?? undefined}
            titlePrefix="Налаштування акаунта: "
            bottomAction={
              <ConfirmDeleteButton
                look="panel"
                icon={LogOut}
                label="Вийти з акаунта"
                title={`Вийти з акаунта «${formatShortName(user)}»?`}
                description="Ви вийдете з цього профілю на цьому пристрої. Інші профілі на пристрої залишаться."
                confirmLabel="Вийти"
                busyLabel="Виходимо…"
                errorMessage="Не вдалося вийти. Спробуйте ще раз."
                onDelete={() => requestLogout(user.id)}
              />
            }
            tabs={withDots([
              {
                value: 'profile',
                group: 'Обліковий запис',
                label: 'Профіль',
                keywords: ['ім’я', 'прізвище', 'пошта'],
                icon: UserRound,
                description: 'Ваше ім’я та дані акаунта',
                content: <ProfileTab user={user} onClose={() => setOpen(false)} />,
              },
              {
                value: 'security',
                group: 'Обліковий запис',
                label: 'Безпека',
                keywords: ['пароль', 'пристрої', 'вихід', 'сесії'],
                icon: ShieldCheck,
                description: 'Пароль і пристрої, на яких виконано вхід',
                content: <SecurityTab user={user} />,
              },
              employee && {
                value: 'notifications',
                group: 'Обліковий запис',
                label: 'Сповіщення',
                keywords: ['пуш', 'нагадування', 'графік', 'зміна', 'вихідний', 'телефон', 'лист'],
                icon: BellRing,
                description: 'Коли на роботу, коли вихідний і що змінилось у графіку',
                content: <NotificationsTab />,
              },
              ...(user.staffOf && (keyAsked || cashierKey.key)
                ? [
                    {
                      value: 'cashier-key',
                      group: 'Обліковий запис',
                      label: 'Ключ касира',
                      keywords: ['ключ', 'КЕП', 'касир', 'підпис', 'РНОКПП', 'ДПС'],
                      icon: KeyRound,
                      content: <CashierKeyTab />,
                    },
                  ]
                : []),
              // організації (один ключ КЕП = одна організація) — лише власник бізнесу (рішення власника 2026-12-01); у працівника вкладки немає
              ...(user.staffOf
                ? []
                : [
                    {
                      value: 'kep',
                      group: 'Обліковий запис',
                      label: 'Організації',
                      keywords: ['ключ', 'КЕП', 'підпис', 'сертифікат', 'ФОП', 'РНОКПП', 'ЄДРПОУ', 'ДПС'],
                      description: 'Один ключ КЕП — одна організація (ФОП)',
                      icon: FileKey,
                      content: <KepTab user={user} />,
                    },
                  ]),
              // «Мої місця» тут НЕМАЄ (рішення власника 2026-11-18): налаштування магазину / складу / мережі — лише
              // з самого місця («Налаштування магазину» на його сторінці, олівець на «Головній», «Підключити касу» тощо)
              {
                value: 'appearance',
                group: 'Програма',
                label: 'Вигляд',
                icon: Palette,
                keywords: ['тема', 'темна', 'світла', 'системна', 'оформлення', 'колір'],
                content: <AppearanceTab />,
              },
              {
                value: 'sound',
                group: 'Програма',
                label: 'Звук',
                icon: Volume2,
                keywords: ['сканер', 'сигнал', 'штрихкод', 'вібрація', 'гучність'],
                content: <SoundTab />,
              },
              // лише в програмі для комп’ютера: версія, «Перевірити оновлення», автозавантаження оновлень
              isDesktop() && {
                value: 'about',
                group: 'Програма',
                label: 'Про програму',
                icon: Info,
                keywords: ['версія', 'оновлення', 'оновити', 'перевірити', 'автоматично'],
                content: <AboutTab />,
              },
              // принтери — не тут: принтер вибирають і перевіряють прямо у вікні друку чека, етикетки чи документа
              // (власник 2026-12-09: «удали привязку принтеров из настроек полностью вкладку»; components/print/print-parts.jsx)
              // термінали — не тут: їх вибирають і додають прямо на касі (власник 2026-12-09: «удали вкладку эту полностью»)
              // запуск разом з Windows, трей, хрестик вікна — налаштування ЦЬОГО комп’ютера (як і принтери), не акаунта
              // (рішення власника 2026-11-17: у групі «Цей пристрій»); лише програма для комп’ютера
              isDesktop() && {
                value: 'system',
                group: 'Цей пристрій',
                label: 'Система',
                icon: MonitorCog,
                keywords: ['windows', 'автозапуск', 'трей', 'хрестик', 'закрити', 'запуск'],
                content: <SystemTab />,
              },
            ].filter(Boolean))}
          />
        )}
      </SettingsDialog>
      {logoutDialog}
    </AccountSettingsContext.Provider>
  )
}
