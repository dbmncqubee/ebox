/**
 * Підпис для фіскального сервера ДПС (ПРРО) ключем КЕП (документи надсилає lib/fiscal/transport.js;
 * господарські одиниці й касирів з ДПС читає сервер — server/fops.js).
 *
 * Як це працює за документацією ДПС («Опис API фіскального сервера контролюючого органу»):
 *   - запити — JSON-команди { "Command": "…" }, що надсилаються POST на /fs/cmd;
 *   - кожну команду (крім ServerState) платник ПІДПИСУЄ своїм ключем КЕП: підпис ДСТУ 4145,
 *     формат CAdES (PKCS#7 signedData з вкладеними даними), тіло запиту — байти підпису
 *     (application/octet-stream); відповідь — JSON;
 *   - Objects   — господарські одиниці платника з їхніми ПРРО (фіскальний і локальний номер, назва);
 *   - Operators — касири (оператори) платника, ключі яких зареєстровані формою 5-ПРРО.
 *
 * Підпис ДСТУ 4145 робить бібліотека ІІТ «Користувач ЦСК» (lib/eusign.js) ключем КЕП
 * активного профілю. Жодних вигаданих даних: що відповіла ДПС, те й показуємо.
 */

import { signInternal } from '@/lib/eusign'
import { getKepMaterial, getKepSnapshot, obtainKepMaterial } from '@/lib/kep'

export class DpsError extends Error {
  constructor(message, { code = 'UNKNOWN' } = {}) {
    super(message)
    this.name = 'DpsError'
    this.code = code
  }
}

/**
 * Функція підпису: (байти JSON-команди: Uint8Array) → Promise<Uint8Array> (CAdES ДСТУ 4145).
 * За замовчуванням — бібліотека ІІТ з ключем КЕП активного профілю.
 */
let signer = async (bytes, { timestamp = false } = {}) => {
  // ключ на пристрої (відкрита зміна) або з сервера EBox на цю дію
  let material = getKepMaterial()
  if (!material) {
    try {
      material = await obtainKepMaterial()
    } catch (error) {
      throw new DpsError(error?.message || 'Спершу завантажте ключ КЕП у налаштуваннях акаунта', { code: 'NO_KEY' })
    }
  }
  return signInternal(material, bytes, { timestamp, issuer: getKepSnapshot()?.issuer })
}

/**
 * Підписати дані ключем КЕП активного профілю (CAdES, дані всередині).
 * timestamp — з позначкою часу (онлайн документи ПРРО; офлайн і команди — без неї).
 */
export function signForDps(bytes, options) {
  return signer(bytes, options)
}

// для перевірок у браузері без ключа КЕП: localStorage['ebox.dps.unsignedForTest'] = '1'
// (працює лише в режимі розробки — npm run dev; у зібраній програмі вимкнено)
try {
  if (import.meta.env.DEV && localStorage.getItem('ebox.dps.unsignedForTest') === '1') signer = async (bytes) => bytes
} catch {
  // без сховища — звичайний підпис
}

