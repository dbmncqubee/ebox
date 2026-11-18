/**
 * Правки шаблону запускача установника (portable, NSIS) перед збиранням; повторний запуск нічого не міняє.
 *  1. ManifestDPIAware — інакше Windows при 125 % / 150 % розтягує заставку (розмито).
 *  2. Тихе оновлення (EBOX_UPDATE=1 від програми) — запускач без вікна й заставки: інакше після
 *     оновлення на 1–2 с блимає маленьке біле вікно запускача.
 */
const fs = require('fs')
const path = require('path')

const file = path.join(__dirname, '..', 'node_modules', 'app-builder-lib', 'templates', 'nsis', 'portable.nsi')
let text = fs.readFileSync(file, 'utf8')
const before = text

if (!text.includes('ManifestDPIAware true')) {
  text = text.replace('CRCCheck off', 'CRCCheck off\nManifestDPIAware true')
}
const SILENT_UPDATE = '  ; EBox: тихе оновлення — без вікна й заставки\n  ReadEnvStr $0 EBOX_UPDATE\n  StrCmp $0 "1" 0 +2\n  SetSilent silent\n'
if (!text.includes('ReadEnvStr $0 EBOX_UPDATE')) {
  text = text.replace('Function .onInit\n', `Function .onInit\n${SILENT_UPDATE}`)
}
if (!text.includes('ManifestDPIAware true') || !text.includes('ReadEnvStr $0 EBOX_UPDATE')) {
  throw new Error('portable.nsi: не вдалося внести правки (змінився шаблон electron-builder?)')
}
if (text !== before) fs.writeFileSync(file, text)
console.log(text === before ? 'portable.nsi: правки вже є' : 'portable.nsi: правки внесено')
