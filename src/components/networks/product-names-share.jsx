import { useState } from 'react'

import { FormBox, SwitchRow } from '@/components/list-box'
import { sharesProductNames } from '@/lib/barcode-names'
import { setShareProductNames } from '@/lib/networks'
import { showNotice } from '@/lib/notices'

/**
 * «Ділитися назвами товарів» (власник 2026-12-09: «делиться можно выключить и включить»). Увімкнено — назви товарів мережі
 * (лише назви, за заводським штрихкодом) підказуються іншим мережам, коли ті створюють такий самий товар. Ціни, залишки,
 * постачальники — ніколи. Вимкнено — підказки для себе мережа бачить і далі. Для всієї мережі: товари в мережі спільні.
 */
export function ProductNamesShare({ network }) {
  const [busy, setBusy] = useState(false)
  const on = sharesProductNames(network)
  const change = async (next) => {
    setBusy(true)
    try {
      await setShareProductNames(network.id, next)
    } catch (err) {
      showNotice({ title: 'Не вдалося зберегти', text: err?.message || 'Спробуйте ще раз.' })
    } finally {
      setBusy(false)
    }
  }
  return (
    <FormBox>
      <SwitchRow
        id={`share-names-${network.id}`}
        label="Ділитися назвами товарів"
        description="Коли інший магазин вписує такий самий штрихкод, йому підкажуть, як ви назвали товар. Лише назву — без цін, залишків і постачальників. Внутрішні коди (вагові, свої етикетки) не діляться."
        checked={on}
        disabled={busy}
        onChange={change}
      />
    </FormBox>
  )
}
