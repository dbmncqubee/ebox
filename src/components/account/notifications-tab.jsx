import { useEffect, useState } from 'react'
import { Loader2 } from 'lucide-react'

import { FormBox, NoteRow, SettingRow, SwitchRow } from '@/components/list-box'
import { Blocks, PAGE } from '@/components/networks/settings-blocks'
import { Button } from '@/components/ui/button'
import { useNetworks } from '@/hooks/use-networks'
import { disablePush, enablePush, fetchShiftSettings, pushSupport, saveAppNotices } from '@/lib/push'
import { worksForOthers } from '@/lib/shift-notices'

const phone = () => /iPhone|Android.*Mobile/.test(navigator.userAgent)

/**
 * Вкладка «Сповіщення»: один перемикач для ЦЬОГО пристрою (власник 2026-12-17: «удали все параметры настрйоки только включить и выключить
 * автоматически в 20:00»; того ж дня — «на каждом устройстве своя настройка»). Що й коли приходить, вирішує server/shift-notices.js.
 */
export function NotificationsTab() {
  const networks = useNetworks()
  const employee = worksForOthers(networks)
  const owner = !employee || networks.some((n) => n.access?.isOwner)
  const about =
    employee && owner
      ? 'О\u00a020:00\u00a0— ваша зміна або вихідні й хто завтра працює. Зміни в графіку й запити\u00a0— одразу.'
      : employee
        ? 'О\u00a020:00 напередодні\u00a0— коли й де ваша зміна або які дні вихідні. Зміни в графіку й відповіді на запити\u00a0— одразу.'
        : 'О\u00a020:00\u00a0— хто завтра працює. Запити на вихідний\u00a0— одразу.'
  const [state, setState] = useState(null)
  const [support, setSupport] = useState(pushSupport)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const load = () => {
    setError('')
    fetchShiftSettings().then(setState, (err) => setError(err.message))
  }
  useEffect(load, [])

  const toggleDevice = async (on) => {
    setBusy(true)
    setError('')
    try {
      if (support === 'app') await saveAppNotices(on)
      else if (on) await enablePush(state.key)
      else await disablePush()
      setState((s) => ({ ...s, on }))
    } catch (err) {
      setError(err.message)
    } finally {
      setSupport(pushSupport())
      setBusy(false)
    }
  }

  if (!state) {
    return (
      <div className={PAGE}>
        {error ? (
          <div className="flex flex-col gap-3">
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
            <div className="flex justify-end">
              <Button type="button" variant="secondary" onClick={load}>
                Спробувати ще раз
              </Button>
            </div>
          </div>
        ) : (
          <NoteRow>
            <Loader2 aria-label="Завантажуємо" className="size-4 animate-spin" />
          </NoteRow>
        )}
      </div>
    )
  }

  const here = phone() ? 'На цьому телефоні' : support === 'app' ? 'На цьому комп’ютері' : 'На цьому пристрої'
  const can = support === 'ready' || support === 'app'
  return (
    <div className={PAGE}>
      <Blocks
        blocks={[
          {
            title: 'Сповіщення про зміни',
            content: (
              <FormBox>
                {can && (
                  <SwitchRow
                    id="push-here"
                    label={here}
                    description={about}
                    checked={state.on}
                    disabled={busy}
                    onChange={toggleDevice}
                  />
                )}
                {support === 'denied' && <SettingRow label={here} hint="Сповіщення заборонено в браузері. Дозвольте їх для ebox.org.ua у налаштуваннях сайту й відкрийте цю сторінку знову." />}
                {support === 'none' && <SettingRow label={here} hint="Цей браузер не показує сповіщень. Відкрийте EBox у Chrome, Edge, Firefox або Safari." />}
                {support === 'ios-home' && (
                  <SettingRow label={here} hint="На iPhone сповіщення працюють лише з EBox на початковому екрані:">
                    <ol className="flex list-decimal flex-col gap-2 pl-5 text-sm">
                      <li>У Safari натисніть «Поділитися» → «На початковий екран».</li>
                      <li>Відкрийте EBox з нового значка й увійдіть.</li>
                      <li>Увімкніть сповіщення на цій самій вкладці.</li>
                    </ol>
                  </SettingRow>
                )}
              </FormBox>
            ),
          },
        ]}
      />
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  )
}
