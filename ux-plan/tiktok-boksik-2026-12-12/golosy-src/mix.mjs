// Чорнова доріжка голосів на 30 с (лише голоси, без музики) → ../golosy/A-golosy-chernetka.wav.  node mix.mjs
import { readFileSync, writeFileSync } from 'node:fs'
const SR = 44100, DIR = '../golosy'
// [файл, секунда початку]
const TL = [
  ['k1-nikudy', 0.0], ['b1-try-dni', 1.9], ['k2-onovlennia', 5.3], ['b2-nu-ni', 9.8], ['b3-u-mene-plan', 10.8],
  ['b4-peretiahuiu', 12.1], ['b5-pershyi-chek', 17.2], ['k3-sumuiemo', 23.6], ['b6-ya-zh-tebe', 27.6],
]
const read = (f) => { const b = readFileSync(f), n = b.readUInt32LE(40) / 2, x = new Float32Array(n); for (let i = 0; i < n; i++) x[i] = b.readInt16LE(44 + i * 2) / 32768; return x }
const out = new Float32Array(Math.round(30.0 * SR))
for (const [name, at] of TL) { const x = read(`${DIR}/${name}.wav`), o = Math.round(at * SR); for (let i = 0; i < x.length && o + i < out.length; i++) out[o + i] += x[i] * 0.9; console.log(name, at.toFixed(1), '→', (at + x.length / SR).toFixed(2)) }
const b = Buffer.alloc(44 + out.length * 2)
b.write('RIFF', 0); b.writeUInt32LE(36 + out.length * 2, 4); b.write('WAVE', 8); b.write('fmt ', 12)
b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(SR, 24); b.writeUInt32LE(SR * 2, 28)
b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(out.length * 2, 40)
for (let i = 0; i < out.length; i++) b.writeInt16LE(Math.max(-32767, Math.min(32767, Math.round(out[i] * 32767))), 44 + i * 2)
writeFileSync(`${DIR}/A-golosy-chernetka.wav`, b)
