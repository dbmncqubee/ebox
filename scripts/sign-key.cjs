/**
 * Секретний ключ підпису оновлень програми (electron/update-sign.cjs) — лише на комп’ютері, з якого випускаємо:
 * ~/.ebox/desktop-sign-key.pem (або шлях у змінній EBOX_SIGN_KEY). Не в git, не на Railway. Загубили — програми, що вже
 * встановлені, нових оновлень не приймуть (доведеться перевстановити вручну), тож копію ключа тримати окремо (флешка / менеджер паролів).
 */
const crypto = require('node:crypto')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const KEY_FILE = process.env.EBOX_SIGN_KEY || path.join(os.homedir(), '.ebox', 'desktop-sign-key.pem')

/** Підписати текст → base64; немає ключа — null. */
function sign(payload) {
  if (!fs.existsSync(KEY_FILE)) return null
  const key = crypto.createPrivateKey(fs.readFileSync(KEY_FILE))
  return crypto.sign(null, Buffer.from(payload, 'utf8'), key).toString('base64')
}

module.exports = { KEY_FILE, sign }
