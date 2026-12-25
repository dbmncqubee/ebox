// перевірка готових файлів варіанта V: розмір, довжина, пік, збіг музики із сіткою, склейки, запікування, кадри
import { open } from './srv2.mjs'
import { writeFileSync, existsSync } from 'node:fs'
const V = process.env.V || 'a', N = { a: 'ebox-dopyt-2-miy-bit', b: 'ebox-dopyt-2-nightcrawler' }[V], full = existsSync(N + '.mp4')
const { b, p, s } = await open()
console.log(N, full ? 'з музикою і без' : 'лише без музики')
console.log(await p.evaluate(async ([N, full]) => {
  const SR = 48000, dec = async (f) => (await new OfflineAudioContext(2, SR, SR).decodeAudioData(await (await fetch(f)).arrayBuffer())), n = (await dec(N + '-bez-muzyky.mp4')).getChannelData(0)
  const pk = (x) => x.reduce((m, v) => Math.max(m, Math.abs(v)), 0).toFixed(2)
  let o = 'звук ' + (n.length / SR).toFixed(3) + ' с, LEN ' + LEN.toFixed(3) + ', пік без музики ' + pk(n)
  if (full) {
    const a = (await dec(N + '.mp4')).getChannelData(0), m = (await dec(TEMPO.file)).getChannelData(0); o += ', з музикою ' + pk(a)
    const hp = (x) => { const y = new Float32Array(x.length); let l = 0; for (let i = 0; i < x.length; i++) { l += (x[i] - l) * .35; y[i] = x[i] - l } return y }, ha = hp(a), hm = hp(m)
    for (const t of [3, 5.1, 7, 13.9, 18.8, 25.9, 29, 32.8, 36.1, 39, 40.2, 44.5]) {
      const q = SONGCFG.find((q) => t >= q.at && t < q.stop); if (!q) continue
      const i0 = t * SR | 0, j0 = Math.round((t - q.at + q.off) * SR); let B = -9, bl = 0
      for (let g = -1500; g <= 1500; g += 2) { let u = 0, v = 0, w = 0; for (let k = 0; k < SR * .7; k += 5) { const x = ha[i0 + k], y = hm[j0 + k + g] || 0; u += x * y; v += x * x; w += y * y } const z = u / Math.sqrt(v * w); if (z > B) { B = z; bl = g } }
      o += '\nмузика у ' + t + ' с: зсув ' + (bl / 48).toFixed(1) + ' мс, схожість ' + B.toFixed(2)
    }
  }
  o += '\nсклейки від найближчої половини удару, мс: ' + CUTS.map((t) => Math.round((t / RB * 2 - Math.round(t / RB * 2)) * RB * 500)).join(' ')
  const ton = (a0, z) => { let re = 0, im = 0, e = 0; const i = a0 * SR | 0, c = (z - a0) * SR | 0; for (let j = 0; j < c; j++) { const v = n[i + j], w = 2 * Math.PI * 1000 * j / SR; re += v * Math.cos(w); im += v * Math.sin(w); e += v * v } return Math.round(200 * (re * re + im * im) / c / e) }
  return o + '\nзапікування (частка 1 кГц): ' + BL.map(([x, z]) => x.toFixed(2) + '–' + z.toFixed(2) + ' ' + ton(x + .03, z - .03) + '%').join(', ') + '; контроль на звичайному слові ' + ton(.5, .7) + '%'
}, [N, full]))
const f = await p.evaluate(async (file) => {
  const v = document.createElement('video'); v.muted = true; v.src = URL.createObjectURL(await (await fetch(file)).blob()); await new Promise((r, j) => { v.onloadeddata = r; v.onerror = () => j(Error('відео')) })
  const ts = Array.from({ length: 56 }, (_, i) => i * .84 + .05), o = document.createElement('canvas'); o.width = 1904; o.height = 4 * 244; const g = o.getContext('2d')
  for (let i = 0; i < ts.length; i++) { v.currentTime = Math.min(ts[i], v.duration - .05); await new Promise((r) => v.onseeked = r); await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))); g.drawImage(v, i % 14 * 136, (i / 14 | 0) * 244, 134, 240) }
  return [v.videoWidth + '×' + v.videoHeight + ', ' + v.duration.toFixed(2) + ' с', o.toDataURL('image/jpeg', .9).split(',')[1]]
}, full ? N + '.mp4' : N + '-bez-muzyky.mp4')
console.log(f[0]); writeFileSync('f2' + V + '.jpg', Buffer.from(f[1], 'base64')); await b.close(); s.close()
