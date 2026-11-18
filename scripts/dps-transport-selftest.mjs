// Перевірка контейнера звітності ДПС без ключа і без надсилання (DPS-FILING.md):
// наш TRANSPORTABLE + CERTCRYPT + UA1_CRYPT має розбирати сама бібліотека ІІТ (ParseTransportHeader / ParseCryptoHeader).
// node scripts/dps-transport-selftest.mjs [--cert]  (--cert — ще й завантажити в пам'ять сертифікат ДПС з tax.gov.ua і звірити)
import { DECLARATION_FILE, parseTransport, transportContainer, transportHeader } from '../server/dps-transport.js'
import { parseDpsContainer } from '../server/fiscal/signer.js'
import { findCertificates } from '../src/lib/x509.js'

let failed = 0
const check = (ok, what) => {
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${what}`)
  if (!ok) failed++
}

const fileName = '15010000000001F0103309100000001140920261501.xml'
check(DECLARATION_FILE.test(fileName) && fileName.length === 47, 'ім’я файлу за стандартом № 729 (43 знаки + .xml)')

const encCert = new Uint8Array(Array.from({ length: 700 }, (_, i) => (i * 7) & 0xff))
const envelope = new Uint8Array(Array.from({ length: 1500 }, (_, i) => (i * 13) & 0xff))
const date = new Date('2026-11-15T10:20:30Z')
const container = transportContainer({ tin: '0000000001', fileName, prgVersion: '0.1.17', encCert, envelope, date })

const header = transportHeader({ tin: '0000000001', fileName, prgVersion: '0.1.17', date }).toString('latin1')
check(header.endsWith('\r\n\0') && header.includes('SND_DATE=20261115122030'), 'заголовок закінчується \\0, час — київський')
check(container.readUInt32LE(14) === header.length, 'довжина TRANSPORTABLE рахує й завершальний \\0 (як ІІТ)')

const ours = parseTransport(container)
check(ours.header.EDRPOU === '0000000001' && ours.header.FILENAME === fileName.toUpperCase() && ours.header.CERTYPE === 'UA1', 'наш розбір: теги заголовка')
check(ours.blocks.map((b) => b.tag).join(',') === 'TRANSPORTABLE,CERTCRYPT,UA1_CRYPT', 'наш розбір: порядок блоків')
check(Buffer.compare(ours.blocks[2].data, Buffer.from(envelope)) === 0, 'наш розбір: конверт без змін')

const lib = await parseDpsContainer(container)
console.log('     бібліотека ІІТ:', JSON.stringify(lib))
check(lib.blocks.length === 2 && lib.blocks[0].type === 4 && lib.blocks[0].size === encCert.length, 'ІІТ: перший блок — CERTCRYPT потрібної довжини')
check(lib.blocks[1]?.type === 2 && lib.blocks[1].caType === 'UA1' && lib.blocks[1].size === envelope.length, 'ІІТ: далі UA1_CRYPT потрібної довжини')

if (process.argv.includes('--cert')) {
  const res = await fetch('https://tax.gov.ua/data/files/574408.cer', { signal: AbortSignal.timeout(20000) })
  const cert = findCertificates(new Uint8Array(await res.arrayBuffer()))[0]
  console.log('     сертифікат ДПС:', cert && JSON.stringify({ subject: cert.subject, notAfter: cert.notAfter }))
  check(Boolean(cert) && /податков|ДПС/i.test([cert.subject?.O, cert.subject?.CN].join(' ')) && new Date(cert.notAfter) > new Date(), 'сертифікат шифрування ДПС з tax.gov.ua чинний')
}

console.log(failed ? `\n${failed} перевірок не пройшли` : '\nУсе гаразд')
process.exit(failed ? 1 : 0)
