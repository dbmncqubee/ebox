import { useCallback, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { FileKey, Info, Lock, LogOut, MonitorCog, Palette, Printer, ShieldCheck, UserRound, Volume2, Wallet } from 'lucide-react'

import { ConfirmDeleteButton } from '@/components/confirm-delete-button'
import { AppearanceTab } from '@/components/account/appearance-tab'
import { KepTab } from '@/components/account/kep-tab'
import { BankTab } from '@/components/account/bank-tab'
import { PrintersTab } from '@/components/account/printers-tab'
import { ProfileTab } from '@/components/account/profile-tab'
import { SecurityTab } from '@/components/account/security-tab'
import { SoundTab } from '@/components/account/sound-tab'
import { isDesktop, SystemTab } from '@/components/account/system-tab'
import { AboutTab } from '@/components/account/about-tab'
import { SettingsDialog, SettingsLayout } from '@/components/settings-dialog'
import { useAuth } from '@/hooks/use-auth'
import { AccountSettingsContext } from '@/lib/account-settings-context'
import { logout } from '@/lib/auth'
import { canChoosePrinter } from '@/lib/printers'
import { isStaff } from '@/lib/staff'
import { formatShortName } from '@/lib/user-name'

/**
 * Окно «Налаштування» активного профиля — тот же каркас, что у сетей:
 *   «Профіль» — имя и почта;
 *   «Безпека» — смена пароля, устройства, выход с устройств (с паролем);
 *   «Ключ КЕП» — один ключ электронной подписи на акаунт: загрузить с паролем, заменить, удалить (лише власник;
 *     працівник вкладки не бачить);
 *   «Вигляд» — тема: системна / світла / темна (на этом устройстве);
 *   «Система» — лише програма для Windows: запуск разом з Windows, у треї, що робить хрестик;
 *   «Про програму» — лише програма для Windows: версія, перевірка й автозавантаження оновлень;
 *   «Звук» — сигналы сканера на этом устройстве (вкл./выкл., проверка);
 *   «Принтери» (група «Цей пристрій»; вкладки «Блокування» немає — програма вирішує сама, lib/lock) — принтери цього комп’ютера, не акаунта: спільні для всіх профілів, є й у працівника.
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
                onDelete={async () => {
                  const next = await logout()
                  setOpen(false)
                  // остался другой профиль — продолжаем в нём; иначе страница входа
                  navigate(next ? '/' : '/login', { replace: true })
                }}
              />
            }
            tabs={[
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
              // ключ КЕП — лише власника бізнесу; у працівника вкладки немає
              !isStaff(user) && {
                value: 'kep',
                group: 'Обліковий запис',
                label: 'Ключ КЕП',
                keywords: ['підпис', 'ключ', 'сертифікат', 'РНОКПП', 'ДПС'],
                icon: FileKey,
                content: <KepTab user={user} />,
              },
              // банк — виписки для декларації (дохід на рахунок без чека); лише власник
              !isStaff(user) && {
                value: 'bank',
                group: 'Обліковий запис',
                label: 'Банк',
                keywords: ['виписка', 'рахунок', 'приват', 'моно', 'ощад', 'токен', 'декларація', 'дохід'],
                icon: Wallet,
                description: 'Виписка з розрахункового рахунку — дохід без чека в декларацію',
                content: <BankTab />,
              },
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
              // принтери — не акаунта, а цього комп’ютера: зберігаються лише тут (ebox.printers), спільні для всіх
              // профілів на ньому, не синхронізуються; є й у працівника (касир друкує чеки). Лише програма для комп’ютера.
              canChoosePrinter() && {
                value: 'printers',
                group: 'Цей пристрій',
                label: 'Принтери',
                keywords: ['принтер', 'друк', 'етикетка', 'чек', 'стрічка'],
                icon: Printer,
                content: <PrintersTab />,
              },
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
            ].filter(Boolean)}
          />
        )}
      </SettingsDialog>
    </AccountSettingsContext.Provider>
  )
}
