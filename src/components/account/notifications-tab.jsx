import { useEffect, useState } from 'react'
import { Loader2 } from 'lucide-react'

import { FormBox, NoteRow, SettingRow, SwitchRow } from '@/components/list-box'
import { Blocks, PAGE } from '@/components/networks/settings-blocks'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useNetworks } from '@/hooks/use-networks'
import { disablePush, enablePush, fetchShiftSettings, pushSupport, saveShiftSettings } from '@/lib/push'
import { setWindowsToast, windowsToastOn, worksForOthers } from '@/lib/shift-notices'

const TIMES = ['17:00', '18:00', '19:00', '20:00', '21:00', '22:00']
const phone = () => /iPhone|Android.*Mobile/.test(navigator.userAgent)

/** Час під перемикачем. */
function TimeSelect({ id, value, onChange }) {
  return (
    <SettingRow
      label="О котрій"
      htmlFor={id}
      control={
        <Select value={value} onValueChange={onChange}>
          <SelectTrigger id={id} className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {(TIMES.includes(value) ? TIMES : [...TIMES, value].sort()).map((t) => (
              <SelectItem key={t} value={t}>
                {t}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      }
    />
  )
}

/**
 * Вкладка «Сповіщення» — у кожного своя, за бажанням (власник 2026-12-16). Перший перемикач — про ЦЕЙ пристрій (браузер питає дозвіл),
 * решта — про акаунт: працівнику — його зміни й лист, якщо сповіщень не ввімкнув (варіант A); власнику — хто завтра працює і де
 * нікому (варіант B). Час — рівно під своїм перемикачем; вимкнули — поле сховалось («если переключатель выключить то поле скроетя»).
 */
export function NotificationsTab() {
  const networks = useNetworks()
  const employee = worksForOthers(networks)
  const owner = !employee || networks.some((n) => n.access?.isOwner)
  const [state, setState] = useState(null)
  const [support, setSupport] = useState(pushSupport)
  const [toast, setToast] = useState(windowsToastOn)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const load = () => {
    setError('')
    fetchShiftSettings().then(setState, (err) => setError(err.message))
  }
  useEffect(load, [])

  const save = async (patch) => {
    const before = state
    setError('')
    setState({ ...state, ...patch })
    try {
      const saved = await saveShiftSettings(patch)
      setState((s) => ({ ...s, ...saved }))
    } catch (err) {
      setState(before)
      setError(err.message)
    }
  }

  const toggleDevice = async (on) => {
    setBusy(true)
    setError('')
    try {
      if (on) await enablePush(state.key)
      else await disablePush()
      // власник увімкнув уперше — одразу обидва: інакше пристрій увімкнено, а приходити нема чому
      const first = on && owner && state.team == null && state.empty == null ? await saveShiftSettings({ team: true, empty: true }) : {}
      setState((s) => ({ ...s, ...first, on }))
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
  return (
    <div className={PAGE}>
      <Blocks
        blocks={[
          {
            title: 'Сповіщення про зміни',
            content: (
              <FormBox>
                {support === 'ready' && (
                  <SwitchRow id="push-here" label={here} description="Приходять, навіть коли EBox закрито" checked={state.on} disabled={busy} onChange={toggleDevice} />
                )}
                {support === 'app' && (
                  <SwitchRow
                    id="push-here"
                    label={here}
                    description="Сповіщення Windows, коли програма відкрита або в треї"
                    checked={toast}
                    onChange={(on) => {
                      setWindowsToast(on)
                      setToast(on)
                    }}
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
                {employee && (
                  <>
                    <SwitchRow id="shift-evening" label="Нагадувати про завтра" description="Перед робочим днем і перед першим вихідним" checked={state.evening} onChange={(evening) => save({ evening })}>
                      {state.evening && <TimeSelect id="shift-at" value={state.at} onChange={(at) => save({ at })} />}
                    </SwitchRow>
                    <SwitchRow id="shift-changes" label="Зміни в графіку" description="Одразу, коли власник змінив" checked={state.changes} onChange={(changes) => save({ changes })} />
                    {state.mailReady && (
                      <SwitchRow id="shift-mail" label="Лист на пошту" description="Лише коли сповіщення не ввімкнено на жодному телефоні чи в браузері" checked={state.mail} onChange={(mail) => save({ mail })} />
                    )}
                  </>
                )}
                {owner && (
                  <>
                    <SwitchRow id="shift-team" label="Хто завтра працює" description="Щовечора: люди, години й магазини" checked={Boolean(state.team)} onChange={(team) => save({ team })}>
                      {state.team && <TimeSelect id="shift-team-at" value={state.teamAt} onChange={(teamAt) => save({ teamAt })} />}
                    </SwitchRow>
                    <SwitchRow id="shift-empty" label="Завтра нікому працювати" description="Коли у відчиненому магазині немає жодної зміни" checked={Boolean(state.empty)} onChange={(empty) => save({ empty })} />
                  </>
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
