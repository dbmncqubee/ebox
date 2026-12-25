// Нарізка дублів на фрази → ../golosy/*.wav.  node cut.mjs
// Боксік (Марічка Квітка) — RATE 1.07: вище й швидше, «мультяшно», як у «Допиті».
// Стара каса (Остап) — RATE 0.94 (нижче й повільніше) + луна.
import { createRequire } from 'node:module'
const { chromium } = createRequire(import.meta.url)('C:/Users/dbmncqubee/AppData/Roaming/npm/node_modules/@playwright/cli/node_modules/playwright-core')
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
const SR = 44100, OUT = '../golosy'
mkdirSync(OUT, { recursive: true })

const PLAN = {
  'boksik-a.mp3': { rate: 1.07, echo: 0, lines: [
    ['b1-try-dni', 0.08, 3.48], ['b2-nu-ni', 4.24, 4.96], ['b3-u-mene-plan', 5.2, 6.28],
    ['b5-pershyi-chek', 12.45, 17.92], ['b6-ya-zh-tebe', 19.12, 21.36]] },
  'boksik-b.mp3': { rate: 1.07, echo: 0, lines: [
    ['alt-b1-try-dni', 0.08, 3.58], ['alt-b2-nu-ni', 4.32, 5.04], ['alt-b3-u-mene-plan', 5.267, 6.48],
    ['alt-b5-pershyi-chek', 12.72, 18.36], ['alt-b6-ya-zh-tebe', 19.2, 21.36]] },
  'peretiahuiu2-a.mp3': { rate: 1.07, echo: 0, lines: [['b4-peretiahuiu', 0.08, 4.88]] },
  'peretiahuiu2-b.mp3': { rate: 1.07, echo: 0, lines: [['alt-b4-peretiahuiu', 0.144, 4.88]] },
  'kasa-a.mp3': { rate: 0.94, echo: 1, lines: [
    ['k1-nikudy', 0.08, 1.88], ['k2-onovlennia', 3.36, 7.08], ['k3-sumuiemo', 8.39, 11.04]] },
}

function writeWav(f, x) {
  const b = Buffer.alloc(44 + x.length * 2)
  b.write('RIFF', 0); b.writeUInt32LE(36 + x.length * 2, 4); b.write('WAVE', 8); b.write('fmt ', 12)
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(SR, 24); b.writeUInt32LE(SR * 2, 28)
  b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(x.length * 2, 40)
  for (let i = 0; i < x.length; i++) b.writeInt16LE(Math.max(-32767, Math.min(32767, Math.round(x[i] * 32767))), 44 + i * 2)
  writeFileSync(f, b)
}
const peak = (x) => x.reduce((m, v) => Math.max(m, Math.abs(v)), 0)

const browser = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe' })
const page = await browser.newPage()
const report = []
for (const [file, { rate, echo, lines }] of Object.entries(PLAN)) {
  let all
  try {
    all = await page.evaluate(async ({ b64, SR }) => {
      const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))
      return Array.from((await new OfflineAudioContext(1, SR, SR).decodeAudioData(bytes.buffer)).getChannelData(0))
    }, { b64: readFileSync(file).toString('base64'), SR })
  } catch { console.log('пропуск', file); continue }
  for (const [name, a, b] of lines) {
    const s = Math.max(0, Math.round((a - 0.05) * SR)), e = Math.min(all.length, Math.round((b + 0.12) * SR))
    const seg = all.slice(s, e)
    // RATE: перевибірка (як asetrate) — висота й темп разом
    const n = Math.floor(seg.length / rate), y = new Float32Array(n)
    for (let i = 0; i < n; i++) { const p = i * rate, k = Math.floor(p), f = p - k; y[i] = (seg[k] || 0) * (1 - f) + (seg[k + 1] || 0) * f }
    let z = y
    if (echo) { // луна: 3 відбиття, хвіст 0,6 с
      z = new Float32Array(y.length + Math.round(0.6 * SR)); z.set(y)
      for (const [d, g] of [[0.11, 0.35], [0.23, 0.2], [0.37, 0.1]]) { const o = Math.round(d * SR); for (let i = 0; i < y.length; i++) z[i + o] += y[i] * g }
    }
    const fade = Math.round(0.015 * SR)
    for (let i = 0; i < fade; i++) { z[i] *= i / fade; z[z.length - 1 - i] *= i / fade }
    const g = 0.89 / (peak(z) || 1); for (let i = 0; i < z.length; i++) z[i] *= g
    writeWav(`${OUT}/${name}.wav`, z)
    report.push(`${name}.wav  ${(z.length / SR).toFixed(2)} с`)
  }
}
await browser.close()
console.log(report.join('\n'))
