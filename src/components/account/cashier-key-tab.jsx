import { KeyRound } from 'lucide-react'

import { IconBox } from '@/components/list-box'
import { PAGE, SettingsSection } from '@/components/networks/settings-blocks'
import { KepKeyForm } from '@/components/account/kep-tab'
import { maskedTaxId, uploadMine, useMyCashierKey } from '@/lib/cashier-keys'

const dateFormat = new Intl.DateTimeFormat('uk', { dateStyle: 'medium' })

/**
 * «Ключ касира» у налаштуваннях працівника (власник 2026-12-10: «если уведомление удалить … в настройках … будет свечится
 * точка красная на настройках и появится вкладка»). Вкладка є, поки власник просить ключ або ключ уже додано:
 *   запит чекає — хто просить і для якої мережі → «Хто видав ключ» → файл → пароль → «Додати ключ» (ключ бачить лише касир);
 *   ключ є — рядок ключа: ім’я з сертифіката · РНОКПП ••••1234 · діє до …
 */
export function CashierKeyTab() {
  const { requests, key } = useMyCashierKey()
  const expired = Boolean(key?.validTo && new Date(key.validTo) < new Date())
  return (
    <div className={PAGE}>
      {requests.map((r) => (
        <SettingsSection
          key={r.networkId}
          title="Додати ключ касира"
          text={`${r.owner || 'Власник'} просить додати ваш ключ КЕП${r.network ? ` для «${r.network}»` : ''}: тоді чеки будуть від вашого імені. Файл ключа й пароль бачите лише ви.`}
        >
          <KepKeyForm id={`cashier-key-${r.networkId}`} submitLabel="Додати ключ" onSave={(form) => uploadMine(r.networkId, form)} />
        </SettingsSection>
      ))}
      {key && (
        <SettingsSection title="Мій ключ касира" text="Новий ключ додають, коли власник попросить знову.">
          <div className="flex items-center gap-3">
              <IconBox icon={KeyRound} />
              <span className="flex min-w-0 flex-col gap-0.5">
                <span className="truncate text-sm font-medium">{key.owner || 'Ключ касира'}</span>
                <span className="text-xs text-muted-foreground tabular-nums">
                  РНОКПП {maskedTaxId(key.taxId)}
                  {key.validTo && (
                    <span className={expired ? 'text-gs-amber-fg' : undefined}>
                      {' · '}
                      {expired ? 'прострочено' : 'діє до'} {dateFormat.format(new Date(key.validTo))}
                    </span>
                  )}
                </span>
              </span>
            </div>
        </SettingsSection>
      )}
    </div>
  )
}
