// перевірка готового файлу: розмір, довжина, пік, збіг музики із сіткою, склейки, кадри
import { open } from './srv.mjs'
import { writeFileSync } from 'node:fs'
const { b, p, s } = await open()
console.log(await p.evaluate(async () => {
  const SR = 48000, dec = async (f) => new OfflineAudioContext(2, SR, SR).decodeAudioData(await (await fetch(f)).arrayBuffer())
  const [A, N, M] = await Promise.all(['ebox-dopyt.mp4', 'ebox-dopyt-bez-muzyky.mp4', 'mus.mp3'].map(dec)), a = A.getChannelData(0), n = N.getChannelData(0), m = M.getChannelData(0)
  let o = 'звук ' + A.duration.toFixed(3) + ' с, LEN ' + LEN, pk = 0; for (const v of a) pk = Math.max(pk, Math.abs(v)); o += ', пік ' + pk.toFixed(2)
  const hp = (x) => { const y = new Float32Array(x.length); let l = 0; for (let i = 0; i < x.length; i++) { l += (x[i] - l) * .35; y[i] = x[i] - l } return y }, ha = hp(a), hm = hp(m)
  for (const t of [3, 5.1, 7, 10, 14, 18, 20, 25.1, 28, 31, 36]) {
    const q = t < 21 ? SONGCFG[0] : SONGCFG[1], i0 = t * SR | 0, j0 = Math.round((t - q.at + q.off) * SR); let B = -9, bl = 0
    for (let g = -1500; g <= 1500; g += 2) { let u = 0, v = 0, w = 0; for (let k = 0; k < SR * .8; k += 5) { const x = ha[i0 + k], y = hm[j0 + k + g] || 0; u += x * y; v += x * x; w += y * y } const z = u / Math.sqrt(v * w); if (z > B) { B = z; bl = g } }
    o += '\nмузика у ' + t + ' с: зсув ' + (bl / 48).toFixed(1) + ' мс, схожість ' + B.toFixed(2) }
  o += '\nсклейки від найближчої восьмої, мс: ' + CUTS.map((t) => Math.round((t - Math.round((t - D0) / .25) * .25 - D0) * 1000)).join(' ')
  const ton = (x, a0, z) => { let re = 0, im = 0, e = 0; const i = a0 * SR | 0, c = (z - a0) * SR | 0; for (let j = 0; j < c; j++) { const v = x[i + j], w = 2 * Math.PI * 1000 * j / SR; re += v * Math.cos(w); im += v * Math.sin(w); e += v * v } return Math.round(200 * (re * re + im * im) / c / e) }
  o += '\nзапікування (частка сигналу 1 кГц): ' + BL.map(([x, z]) => ton(n, x + .03, z - .03) + '%').join(', ') + '; контроль на звичайному слові ' + ton(n, .5, .7) + '%'
  return o }))
const f = await p.evaluate(async () => {
  const v = document.createElement('video'); v.muted = true; v.src = URL.createObjectURL(await (await fetch('ebox-dopyt.mp4')).blob()); await new Promise((r, j) => { v.onloadeddata = r; v.onerror = () => j(Error('відео')) })
  const ts = [0, .4, 1.2, 1.9, 2.7, 4.1, 4.8, 5.4, 6.3, 7.6, 8.4, 9.4, 10.3, 11.4, 12.6, 13.6, 14.6, 15.3, 16.2, 16.7, 17.7, 18.6, 19.5, 20.5, 21.4, 22.4, 23.4, 24.4, 24.9, 25.4, 26.4, 27.3, 28.2, 29.4, 30.4, 31.2, 32.5, 33.6, 34.4, 35.5, 36.5, 37.6], o = document.createElement('canvas'); o.width = 1904; o.height = Math.ceil(ts.length / 14) * 244; const g = o.getContext('2d')
  for (let i = 0; i < ts.length; i++) { v.currentTime = ts[i] + .012; await new Promise((r) => v.onseeked = r); await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))); g.drawImage(v, i % 14 * 136, (i / 14 | 0) * 244, 134, 240) }
  return [v.videoWidth + '×' + v.videoHeight + ', ' + v.duration.toFixed(2) + ' с', o.toDataURL('image/jpeg', .9).split(',')[1]] })
console.log(f[0]); writeFileSync('f.jpg', Buffer.from(f[1], 'base64')); await b.close(); s.close()
