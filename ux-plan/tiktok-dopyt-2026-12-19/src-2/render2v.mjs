// node render.mjs [--audio]  → ebox-minus.mp4 (с временным битом) и ebox-minus-bez-muzyky.mp4 (голос и звуки)
import { open } from './srv2.mjs'
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
const VAR = process.env.V || 'a', OUT = { a: 'ebox-dopyt-2-miy-bit', b: 'ebox-dopyt-2-nightcrawler' }[VAR]
const FPS = 30, b64 = (f) => readFileSync(f).toString('base64')
const { b, p, s } = await open()
await p.addScriptTag({ path: '../node_modules/mp4-muxer/build/mp4-muxer.js' })
await p.addScriptTag({ path: 'audio-m.js' })
const V = await p.evaluate(() => window.VOICES), files = {}, SF = await p.evaluate(() => TEMPO.file), HAS = existsSync(SF)
if (!HAS) console.log('немає файлу музики', SF, '— лише версія без музики')
for (const v of V) files[v.file] ??= b64(v.file)
await p.evaluate((f) => { window.FILES = f }, { ...files, song: HAS ? b64(SF) : '' })
await p.evaluate(() => { window.SONGS = (b) => SONGCFG.map((q) => ({ b64: b, ...q })) })
const mix = async (music) => p.evaluate(async (music) => {
  const r = await window.buildMix({ voices: VOICES.map((v) => ({ ...v, b64: FILES[v.file] })), events: SFX.map(([kind, ...args]) => ({ kind, args })), total: LEN, songs: music ? SONGS(FILES.song) : [] })
  window.MIXES = window.MIXES || {}; window.MIXES[music] = window.MIX
  const d = window.MIX.getChannelData(0), e = []; for (let i = 0; i < d.length; i += 24000) { let q = 0; for (let j = i; j < i + 24000 && j < d.length; j++) q += d[j] ** 2; e.push(Math.round(100 * Math.sqrt(q / 24000))) }
  return { peak: r.peak.toFixed(2), rms: e.join(' ') }
}, music)
if (HAS) console.log('с битом', JSON.stringify(await mix(true)))
console.log('без музыки', JSON.stringify(await mix(false)))
if (process.argv.includes('--audio')) { await b.close(); s.close(); process.exit(0) }
const t0 = Date.now()
const codec = await p.evaluate(async (FPS) => {
  const W = 1080, H = 1920, errors = []
  const make = async (music) => {
    const muxer = new Mp4Muxer.Muxer({ target: new Mp4Muxer.ArrayBufferTarget(), video: { codec: 'avc', width: W, height: H, frameRate: FPS }, audio: { codec: 'aac', sampleRate: 48000, numberOfChannels: 2 }, fastStart: 'in-memory' })
    const a = new AudioEncoder({ output: (c, m) => muxer.addAudioChunk(c, m), error: (e) => errors.push(String(e)) }); a.configure({ codec: 'mp4a.40.2', sampleRate: 48000, numberOfChannels: 2, bitrate: 192000 })
    const B = MIXES[music], L = B.getChannelData(0), R = B.getChannelData(1), N = 1024, end = Math.round(LEN * 48000)
    for (let i = 0; i < end; i += N) { const n = Math.min(N, end - i), d = new Float32Array(n * 2); d.set(L.subarray(i, i + n), 0); d.set(R.subarray(i, i + n), n); const ad = new AudioData({ format: 'f32-planar', sampleRate: 48000, numberOfFrames: n, numberOfChannels: 2, timestamp: Math.round((i / 48000) * 1e6), data: d }); a.encode(ad); ad.close() }
    await a.flush(); return muxer
  }
  window.MUX = MIXES[true] ? [await make(true), await make(false)] : [await make(false)]
  const cfg = { width: W, height: H, bitrate: 16e6, bitrateMode: 'variable', latencyMode: 'quality', framerate: FPS, avc: { format: 'avc' } }
  let codec = null; for (const c of ['avc1.640033', 'avc1.640032', 'avc1.640028']) if ((await VideoEncoder.isConfigSupported({ ...cfg, codec: c })).supported) { codec = c; break }
  if (!codec) throw new Error('H.264 не поддерживается')
  const enc = new VideoEncoder({ output: (c, m) => MUX.forEach((x) => x.addVideoChunk(c, m)), error: (e) => errors.push(String(e)) }); enc.configure({ ...cfg, codec })
  window.frames = async (a, z) => { for (let n = a; n < z; n++) { setTime(n / FPS); const f = new VideoFrame(cv, { timestamp: Math.round((n * 1e6) / FPS), duration: Math.round(1e6 / FPS) }); enc.encode(f, { keyFrame: n % 60 === 0 }); f.close(); while (enc.encodeQueueSize > 4) await new Promise((r) => setTimeout(r, 4)); if (errors.length) throw new Error(errors.join('; ')) } }
  window.finish = async (i) => { if (i === 0) await enc.flush(); MUX[i].finalize(); const u = new Uint8Array(MUX[i].target.buffer); let s = ''; for (let k = 0; k < u.length; k += 0x8000) s += String.fromCharCode(...u.subarray(k, k + 0x8000)); return btoa(s) }
  if (errors.length) throw new Error(errors.join('; '))
  return codec
}, FPS)
const n = await p.evaluate((f) => Math.round(LEN * f), FPS)
for (let i = 0; i < n; i += 60) await p.evaluate(([a, z]) => window.frames(a, z), [i, Math.min(n, i + 60)])
for (const [i, f] of (HAS ? [OUT + '.mp4', OUT + '-bez-muzyky.mp4'] : [OUT + '-bez-muzyky.mp4']).entries()) { const d = Buffer.from(await p.evaluate((i) => window.finish(i), i), 'base64'); writeFileSync(f, d); console.log(f, Math.round(d.length / 1024), 'КБ') }
console.log('кодек', codec, 'кадров', n, 'время', Math.round((Date.now() - t0) / 1000), 'с')
await b.close(); s.close()
