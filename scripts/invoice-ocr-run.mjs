// Справжнє розпізнавання накладної (tesseract.js, як у телефоні) на знімках — скільки рядків і полів прочитано правильно.
//   node scripts/invoice-ocr-run.mjs сторінка1.png [сторінка2.png …]  (PNG; накладна макета — 15 рядків, див. EXPECTED)
// Підготовка фото (нахил, поріг, без ліній) — та сама, що в телефоні (src/lib/invoice-image.js), розбір — src/lib/invoice-parse.js.
// Довге (~5–15 с на сторінку) — у release-check не входить.
import { readFileSync, writeFileSync } from 'node:fs'
import { createRequire, registerHooks } from 'node:module'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

import { decodePng, encodeGrayPng } from './invoice-png.mjs'

const ROOT = path.resolve(import.meta.dirname, '..')
registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith('@/')) {
      const file = path.join(ROOT, 'src', specifier.slice(2))
      return next(pathToFileURL(/\.[cm]?jsx?$/.test(file) ? file : `${file}.js`).href, context)
    }
    return next(specifier, context)
  },
})
const { binToGray, toGray } = await import('@/lib/invoice-image')
const { readInvoicePages, wordsOfBlocks } = await import('@/lib/invoice-read')
const { checkMath } = await import('@/lib/invoice-match')
const { createWorker } = createRequire(path.join(ROOT, 'package.json'))('tesseract.js')

// мови — як їх віддає сервер (/ocr/<версія>/lang/…): обидві в одній папці
const { mkdirSync, copyFileSync, existsSync } = await import('node:fs')
const langDir = path.join(ROOT, 'node_modules', '.cache', 'ebox-ocr-lang')
mkdirSync(langDir, { recursive: true })
for (const lang of ['ukr', 'eng']) {
  const target = path.join(langDir, `${lang}.traineddata.gz`)
  if (!existsSync(target)) copyFileSync(path.join(ROOT, 'node_modules', '@tesseract.js-data', lang, '4.0.0_best_int', `${lang}.traineddata.gz`), target)
}

const ean = (base) => base + ((10 - ([...base].reduce((s, d, i) => s + Number(d) * (i % 2 ? 3 : 1), 0) % 10)) % 10)
// накладна макета (src/pages/mock-photo-receipt-page.jsx): як надруковано
const EXPECTED = [
  [1, 'Свічка запалювання NGK CR7HSA', '1407', ean('482024510006'), 20, 54],
  [2, 'Масло моторне 4T 10W-40 1л', '1435', ean('482024510005'), 12, 92],
  [3, 'Колодки гальм. перед. CG125', 'КГ-125П', '', 10, 270],
  [4, 'Ланцюг привідний 428H-120', '1414', ean('482024510004'), 6, 387],
  [5, 'Фільтр повітряний CG 125', '1421', ean('482024510008'), 8, 244],
  [6, 'Камера 3.00-18', '1442', ean('482024510002'), 10, 362],
  [7, 'Акумулятор гелевий 12V 9Ah YTX9-BS', '1400', ean('482024510001'), 4, 503],
  [8, 'Трос зчеплення CG 150', '1449', ean('482024510007'), 10, 154],
  [9, 'Масло моторне 2T, 1 л', '1436', ean('482024510005'), 12, 98],
  [10, 'Покришка 3.00-18 TT', '1443', ean('482024510009'), 4, 1150],
  [11, 'Лампа фари H4 12V 35/35W', '1460', ean('482024510010'), 15, 48],
  [12, 'Колодки гальмівні задні', '1429', ean('482024510011'), 16, 236],
  [13, 'Дзеркало ліве M10', '1470', ean('482024510013'), 6, 185],
  [14, 'Ручка зчеплення ліва', 'РЗ-01', ean('482310240014'), 5, 120],
  [15, 'Чохол сидіння CG 125', 'ЧС-125', ean('482310240015'), 3, 340],
].map(([n, name, sku, code, qty, price]) => ({ n, name, sku, code, qty, price, sum: qty * price }))

const files = process.argv.slice(2)
if (!files.length) {
  console.log('Вкажіть PNG сторінок накладної')
  process.exit(1)
}
const worker = await createWorker(['ukr', 'eng'], 1, { langPath: langDir, cachePath: langDir, gzip: true })
const started = Date.now()
let pngCache = null
const result = await readInvoicePages(
  files.map((file) => toGray(decodePng(readFileSync(file)))),
  {
    onPage: (i, prepared) => {
      console.log(`${path.basename(files[i])}: нахил ${((prepared.angle * 180) / Math.PI).toFixed(2)}°, ${Date.now() - started} мс від початку`)
      pngCache = encodeGrayPng(binToGray(prepared.bin, prepared.gray.width, prepared.gray.height))
      if (process.env.SAVE_PREPARED) writeFileSync(`${files[i]}.prepared.png`, pngCache)
    },
    recognize: async (page, { psm, rect }) => {
      await worker.setParameters({ tessedit_pageseg_mode: psm, preserve_interword_spaces: '1' })
      const { data } = await worker.recognize(pngCache, rect ? { rectangle: rect } : {}, { blocks: true })
      const words = wordsOfBlocks(data.blocks)
      if (process.env.DUMP_WORDS) console.log(psm, rect ? JSON.stringify(rect) : '', words.length, 'слів', rect ? words.map((w) => w.text + '@' + w.y0).join(' ') : '')
      return words
    },
  }
)
await worker.terminate()
const fold = (s) =>
  String(s ?? '')
    .toLocaleLowerCase('uk')
    .replace(/[^\p{L}\p{N}]/gu, '')
    .replace(/[аеорсухікмнтвгпз]/gu, (c) => ({ а: 'a', е: 'e', о: 'o', р: 'p', с: 'c', у: 'y', х: 'x', і: 'i', к: 'k', м: 'm', н: 'h', т: 't', в: 'b', г: 'r', п: 'n', з: '3' })[c])
const score = { rows: 0, name: 0, sku: 0, code: 0, qty: 0, qtyFixed: 0, price: 0, sum: 0 }
const expected = EXPECTED.filter((e) => (files.length === 1 ? e.n <= 11 || !/1/.test(path.basename(files[0])) : true))
for (const e of expected) {
  const got = result.lines.find((l) => fold(l.name) === fold(e.name)) ?? result.lines[e.n - 1 - (expected[0].n - 1)]
  if (!got) {
    console.log(`  ✗ рядок ${e.n}: не знайдено`)
    continue
  }
  score.rows += 1
  const ok = {
    name: fold(got.name) === fold(e.name),
    sku: fold(got.sku) === fold(e.sku),
    code: got.code === e.code,
    qty: got.qty === e.qty,
    // кількість після звірки «кількість × ціна = сума» (lib/invoice-match checkMath: підказка «З N сума сходиться»)
    qtyFixed: (got.qty === e.qty) || checkMath(got).qty === e.qty,
    price: got.price === e.price,
    sum: got.sum === e.sum,
  }
  for (const k of Object.keys(ok)) if (ok[k]) score[k] += 1
  const bad = Object.keys(ok).filter((k) => !ok[k])
  console.log(`  ${bad.length ? '·' : '✓'} ${e.n}: ${got.name} | ${got.sku} | ${got.code} | ${got.qty} × ${got.price} = ${got.sum}${bad.length ? `   ← не так: ${bad.join(', ')}` : ''}`)
}
console.log('Шапка:', JSON.stringify(result.header))
console.log(`Рядків знайдено ${result.lines.length} (у накладній ${expected.length}); поля правильно: ${Object.entries(score).map(([k, v]) => `${k} ${v}/${expected.length}`).join(', ')}; усього ${Date.now() - started} мс`)
