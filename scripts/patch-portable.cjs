/**
 * Правки шаблону запускача установника (portable, NSIS) перед збиранням; повторний запуск нічого не міняє.
 *  1. ManifestDPIAware — інакше Windows при 125 % / 150 % розтягує заставку (розмито).
 *  2. Тихе оновлення (EBOX_UPDATE=1 від програми) — запускач без вікна й заставки: інакше після
 *     оновлення на 1–2 с блимає маленьке біле вікно запускача.
 *  3. Заставка — як вікно програми (власник 2026-12-04: «нету программы в трее… края окна не закруглены»):
 *     кнопка EBox на панелі задач (вікно заставки BgImage — «інструментальне», без кнопки; робимо WS_EX_APPWINDOW,
 *     значок установника — свій, не з кешу Windows; назва «EBox») і заокруглені кути Windows 11 (DWM).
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
const SPLASH_WINDOW = [
  '    ; EBox: заставка — кнопка на панелі задач і заокруглені кути Windows 11',
  '    FindWindow $1 "NSISBGImage"',
  '    IntCmp $1 0 ebox_splash_done',
  "    System::Call 'user32::ShowWindow(p r1, i 0)'",
  "    System::Call 'user32::GetWindowLongW(p r1, i -20)i .r2'",
  '    IntOp $2 $2 & 0xFFFFFF7F',
  '    IntOp $2 $2 | 0x40000',
  "    System::Call 'user32::SetWindowLongW(p r1, i -20, i r2)'",
  "    System::Call 'user32::SetWindowTextW(p r1, w \"EBox\")'",
  "    System::Call 'kernel32::GetModuleHandleW(p 0)p .r3'",
  "    System::Call 'user32::LoadImageW(p r3, p 103, i 1, i 0, i 0, i 0x40)p .r4'",
  '    SendMessage $1 0x80 1 $4',
  "    System::Call 'user32::LoadImageW(p r3, p 103, i 1, i 16, i 16, i 0)p .r4'",
  '    SendMessage $1 0x80 0 $4',
  "    System::Call 'dwmapi::DwmSetWindowAttribute(p r1, i 33, *i 2, i 4)'",
  "    System::Call 'user32::ShowWindow(p r1, i 8)'",
  '    ebox_splash_done:',
  '',
].join('\n')
if (!text.includes('FindWindow $1 "NSISBGImage"')) {
  text = text.replace('    BgImage::Redraw\n', `    BgImage::Redraw\n${SPLASH_WINDOW}`)
}
if (!text.includes('ManifestDPIAware true') || !text.includes('ReadEnvStr $0 EBOX_UPDATE') || !text.includes('NSISBGImage')) {
  throw new Error('portable.nsi: не вдалося внести правки (змінився шаблон electron-builder?)')
}
if (text !== before) fs.writeFileSync(file, text)
console.log(text === before ? 'portable.nsi: правки вже є' : 'portable.nsi: правки внесено')
