// Звук «Допит» (нуар): голос + повільний джаз, дощ, звуки допиту. Основа — «Опитування»: голос + спокійний lo-fi (84 уд/хв, Fmaj7–Em7–Dm7–Cmaj7), у кінці — лише м’які акорди; тихі звуки дій. Усе синтез Web Audio.
;(() => {
  const SR = 48000
  const midi = (n) => 440 * 2 ** ((n - 69) / 12)
  function noiseBuffer(ctx, sec = 2) {
    const b = ctx.createBuffer(1, Math.ceil(sec * SR), SR), d = b.getChannelData(0)
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1
    return b
  }
  function impulse(ctx, sec = 2.2, decay = 3) {
    const b = ctx.createBuffer(2, Math.ceil(sec * SR), SR)
    for (let c = 0; c < 2; c++) { const d = b.getChannelData(c); for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length) ** decay }
    return b
  }
  const env = (g, t, a, peak, d, end = 0.0001) => {
    g.gain.setValueAtTime(0.0001, t)
    g.gain.exponentialRampToValueAtTime(peak, t + a)
    g.gain.exponentialRampToValueAtTime(end, t + a + d)
  }

  window.buildMix = async ({ voices, events, total, music = [], cut, songs = [], guide }) => {
    const ctx = new OfflineAudioContext(2, Math.ceil((total + 0.3) * SR), SR)
    const NOISE = noiseBuffer(ctx)
    const master = ctx.createDynamicsCompressor()
    master.threshold.value = -14; master.ratio.value = 6; master.attack.value = 0.003; master.release.value = 0.15
    const gate = ctx.createGain(); master.connect(gate).connect(ctx.destination)
    if (Array.isArray(cut)) { gate.gain.setValueAtTime(1, cut[0] - 0.003); gate.gain.linearRampToValueAtTime(0, cut[0]); gate.gain.setValueAtTime(0, cut[1]); gate.gain.linearRampToValueAtTime(1, cut[1] + 0.003) }
    const verb = ctx.createConvolver(); verb.buffer = impulse(ctx)
    const verbOut = ctx.createGain(); verbOut.gain.value = 0.3; verb.connect(verbOut).connect(master)
    const voiceBus = ctx.createGain(); voiceBus.connect(master)
    const sfxBus = ctx.createGain(); sfxBus.gain.value = 0.5; sfxBus.connect(master)
    const sfxSend = ctx.createGain(); sfxSend.gain.value = 0.2; sfxBus.connect(sfxSend).connect(verb)
    const musicBus = ctx.createGain(); musicBus.connect(master)
    const musicSend = ctx.createGain(); musicSend.gain.value = 0.25; musicBus.connect(musicSend).connect(verb)

    // ---------- голос ----------
    const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 85
    const warmth = ctx.createBiquadFilter(); warmth.type = 'lowshelf'; warmth.frequency.value = 180; warmth.gain.value = 1.5
    const presence = ctx.createBiquadFilter(); presence.type = 'peaking'; presence.frequency.value = 3200; presence.gain.value = 3; presence.Q.value = 0.8
    const vComp = ctx.createDynamicsCompressor(); vComp.threshold.value = -18; vComp.ratio.value = 3; vComp.attack.value = 0.004; vComp.release.value = 0.12
    hp.connect(warmth).connect(presence).connect(vComp).connect(voiceBus)
    const vSend = ctx.createGain(); vSend.gain.value = 0.05; vComp.connect(vSend).connect(verb)
    const regions = []; const sfxRaw = ctx.createGain(); sfxRaw.connect(master)
    for (const v of voices) {
      const bytes = Uint8Array.from(atob(v.b64), (c) => c.charCodeAt(0))
      const buf = await ctx.decodeAudioData(bytes.buffer)
      const src = ctx.createBufferSource(); src.buffer = buf
      const g = ctx.createGain(); g.gain.value = v.gain ?? 1.7
      src.playbackRate.value = v.rate || 1; const dur = v.dur ?? buf.duration - (v.off || 0)
      for (const [a, b] of v.mutes || []) { g.gain.setTargetAtTime(0, v.start + a, 0.004); g.gain.setTargetAtTime(v.gain ?? 1.7, v.start + b, 0.004) }
      const edge = ctx.createGain(); edge.gain.setValueAtTime(0, v.start); edge.gain.linearRampToValueAtTime(1, v.start + 0.012); edge.gain.setValueAtTime(1, v.start + dur - 0.04); edge.gain.linearRampToValueAtTime(0, v.start + dur)
      if(v.muf){const f=ctx.createBiquadFilter();f.type='lowpass';f.frequency.value=900;f.Q.value=1.2;src.connect(f).connect(g)}else src.connect(g);g.connect(edge)
      if (v.raw) edge.connect(sfxRaw); else { edge.connect(hp); regions.push([v.start, v.start + dur]) }
      src.start(v.start, v.off || 0, (dur + 0.02) * (v.rate || 1))
    }

    // ---------- музика по частинах; під голосом — тихіше ----------
    const BASE = 1, DUCK = 0.62
    musicBus.gain.setValueAtTime(BASE, 0)
    for (const [a, b] of regions) { musicBus.gain.setTargetAtTime(DUCK, Math.max(0, a - 0.1), 0.05); musicBus.gain.setTargetAtTime(BASE, b + 0.1, 0.2) }
    // світло вимкнули — музика й луна обриваються
    if (typeof cut === 'number') for (const g of [musicBus, verbOut]) { g.gain.setValueAtTime(g === musicBus ? BASE : 0.3, cut - 0.002); g.gain.linearRampToValueAtTime(0, cut + 0.03) }
    const lp = (f) => { const x = ctx.createBiquadFilter(); x.type = 'lowpass'; x.frequency.value = f; x.connect(musicBus); return x }
    const osc = (dest, t, f, type, peak, a, d) => { const o = ctx.createOscillator(); o.type = type; o.frequency.value = f; const g = ctx.createGain(); env(g, t, a, peak, d); o.connect(g).connect(dest); o.start(t); o.stop(t + a + d + 0.05) }
    const kick = (t, v = 1) => { const o = ctx.createOscillator(); o.frequency.setValueAtTime(150, t); o.frequency.exponentialRampToValueAtTime(42, t + 0.11); const g = ctx.createGain(); env(g, t, 0.003, 0.55 * v, 0.26); o.connect(g).connect(musicBus); o.start(t); o.stop(t + 0.32) }
    const hat = (t, v = 1) => { const s = ctx.createBufferSource(); s.buffer = NOISE; const f = ctx.createBiquadFilter(); f.type = 'highpass'; f.frequency.value = 8000; const g = ctx.createGain(); env(g, t, 0.002, 0.05 * v, 0.04); s.connect(f).connect(g).connect(musicBus); s.start(t, Math.random()); s.stop(t + 0.07) }
    const clap = (t, v = 1) => { for (let i = 0; i < 3; i++) { const s = ctx.createBufferSource(); s.buffer = NOISE; const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 1400; f.Q.value = 0.9; const g = ctx.createGain(); env(g, t + i * 0.011, 0.002, 0.16 * v, i === 2 ? 0.16 : 0.02); s.connect(f).connect(g).connect(musicBus); s.connect(f); s.start(t + i * 0.011, Math.random()); s.stop(t + 0.25) } }
    const TENSE = [33, 33, 29, 31] // A, A, F, G — бас
    const TSTAB = [[57, 60, 64], [57, 60, 64], [53, 57, 60], [55, 59, 62]]
    const HAPPY = [{ b: 36, c: [60, 64, 67, 72] }, { b: 43, c: [59, 62, 67, 71] }, { b: 45, c: [60, 64, 69, 72] }, { b: 41, c: [60, 65, 69, 72] }] // C G Am F
    if (guide) { const { d0, bar, to, from = 0 } = guide, st = bar / 16
      const sub = (t, f, d) => { const o = ctx.createOscillator(); o.frequency.setValueAtTime(f * 2.4, t); o.frequency.exponentialRampToValueAtTime(f, t + 0.05); const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.42, t + 0.006); g.gain.exponentialRampToValueAtTime(0.0001, t + d); const sh = ctx.createWaveShaper(); const cv = new Float32Array(257); for (let i = 0; i < 257; i++) cv[i] = Math.tanh((i / 128 - 1) * 2.2); sh.curve = cv; o.connect(g).connect(sh).connect(musicBus); o.start(t); o.stop(t + d + 0.02) }
      const pad = (t, d, notes) => { const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 900; const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(0.05, t + 0.5); g.gain.setValueAtTime(0.05, t + d - 0.3); g.gain.linearRampToValueAtTime(0.0001, t + d + 0.3); f.connect(g).connect(musicBus); for (const n of notes) for (const k of [-9, 8]) { const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.value = midi(n); o.detune.value = k; o.connect(f); o.start(t); o.stop(t + d + 0.35) } }
      for (let n = 0; d0 + n * bar < to - 0.1; n++) { const t = d0 + n * bar; if (t < from) continue; const r = [33, 33, 29, 31][n % 4]; pad(t, bar, [r + 24, r + 27 + (n % 4 > 1 ? 1 : 0), r + 31]); for (const q of [0, 10]) { kick(t + q * st, 1); sub(t + q * st, midi(r), q ? 0.75 : 1.2) } for (const q of [4, 12]) clap(t + q * st, 0.9); for (let q = 0; q < 16; q += 2) hat(t + q * st, q % 4 ? 0.8 : 1.2) } }
    for (const [from, to, style] of music) {
      if (style === 'drone') {
        const o1 = ctx.createOscillator(), o2 = ctx.createOscillator(); o1.type = 'sawtooth'; o2.type = 'sawtooth'; o1.frequency.value = midi(33); o2.frequency.value = midi(33) * 1.006
        const f = lp(260), g = ctx.createGain()
        g.gain.setValueAtTime(0.0001, from); g.gain.exponentialRampToValueAtTime(0.09, from + 0.8); g.gain.setValueAtTime(0.09, to - 0.25); g.gain.exponentialRampToValueAtTime(0.0001, to + 0.05)
        o1.connect(g); o2.connect(g); g.connect(f); o1.start(from); o2.start(from); o1.stop(to + 0.1); o2.stop(to + 0.1)
        continue
      }
      if (style === 'tense') {
        const beat = 60 / 140, bar = beat * 4, bassF = lp(700), stabF = lp(2400)
        for (let t = from, i = 0; t < to - 0.01; t += bar, i++) {
          const bn = TENSE[i % 4]
          for (let k = 0; k < 4; k++) { const tk = t + k * beat; if (tk < to) kick(tk) }
          for (let s = 0; s < 8; s++) { const ts = t + s * beat / 2; if (ts >= to) break; osc(bassF, ts, midi(bn + (s % 2 ? 12 : 0)), 'sawtooth', 0.11, 0.004, beat / 2 - 0.03) }
          for (let s = 0; s < 16; s++) { const ts = t + s * beat / 4; if (ts >= to) break; hat(ts, s % 4 === 2 ? 1.4 : s % 2 ? 0.6 : 0.9) }
          for (const k of [1, 3]) { const tk = t + k * beat; if (tk < to) clap(tk) }
          for (const k of [0.5, 2.5]) { const tk = t + k * beat; if (tk < to) for (const n of TSTAB[i % 4]) osc(stabF, tk, midi(n + 12), 'square', 0.02, 0.003, 0.12) }
        }
        // підйом перед тишею
        for (let t = to - 1.2, j = 0; t < to - 0.05; t += 0.15 - j * 0.008, j++) clap(t, 0.4 + j * 0.06)
        continue
      }

      if (style === 'lofi' || style === 'pad') {
        const beat = 60 / 84, bar = beat * 4, epF = lp(2200), padF = lp(1200)
        const CH = [{ b: 41, c: [53, 57, 60, 64] }, { b: 40, c: [52, 55, 59, 62] }, { b: 38, c: [50, 53, 57, 60] }, { b: 36, c: [48, 52, 55, 59] }]
        const MEL = [[72, 0, 69, 1.5], [71, 0.5, 67, 2], [69, 0, 65, 1.5], [67, 0.5, 64, 2.5]]
        const ep = (t, n, v, d) => { for (const [type, k, det] of [['sine', 1, 0], ['triangle', 0.35, 4]]) { const o = ctx.createOscillator(); o.type = type; o.frequency.value = midi(n); o.detune.value = det; const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(v * k, t + 0.015); g.gain.exponentialRampToValueAtTime(0.0001, t + d); o.connect(g).connect(epF); o.start(t); o.stop(t + d + 0.05) } }
        const fadeIn = style === 'pad' ? 0.8 : 1.5
        for (let t = from, i = 0; t < to - 0.05; t += bar, i++) {
          const ch = CH[i % 4], fade = Math.min(1, (t - from + 0.01) / fadeIn), endK = Math.min(1, Math.max(0, (to - t) / bar))
          const lv = fade * (0.4 + 0.6 * endK)
          if (style === 'pad') {
            for (const n of ch.c) { const o = ctx.createOscillator(); o.type = 'triangle'; o.frequency.value = midi(n); const g = ctx.createGain(); const e = Math.min(to, t + bar); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.022 * lv, t + 0.6); g.gain.setValueAtTime(0.022 * lv, e - 0.2); g.gain.exponentialRampToValueAtTime(0.0001, e + 0.5); o.connect(g).connect(padF); o.start(t); o.stop(e + 0.55) }
            for (const n of ch.c) ep(t + 0.02, n + 12, 0.018 * lv, 2.2)
            continue
          }
          for (const [k, v] of [[0, 1], [2.5, 0.7]]) { const tk = t + k * beat; if (tk < to) ch.c.forEach((n, j) => ep(tk + j * 0.012, n, 0.03 * v * lv, 1.9)) }
          for (const k of [0, 2]) { const tk = t + k * beat; if (tk < to) osc(musicBus, tk, midi(ch.b), 'sine', 0.14 * lv, 0.02, beat * 1.7) }
          for (const k of [0, 2.5]) { const tk = t + k * beat; if (tk < to) kick(tk, 0.42 * lv) }
          for (const k of [1, 3]) { const tk = t + k * beat; if (tk < to) clap(tk, 0.28 * lv) }
          for (let s8 = 0; s8 < 8; s8++) { const ts = t + s8 * beat / 2 + (s8 % 2 ? 0.07 : 0); if (ts < to) hat(ts, (s8 % 2 ? 0.45 : 0.7) * lv) }
          if (i % 2 === 1) { const m = MEL[(i >> 1) % 4]; for (const [n, at] of [[m[0], m[1]], [m[2], m[3]]]) { const tk = t + at * beat; if (tk < to) ep(tk, n + 12, 0.022 * lv, 1.4) } }
        }
        continue
      }
      // документалка: м’які струнні (дві розлаштовані пилки через фільтр), повільні акорди
      if (style === 'doc' || style === 'swell') {
        const sw = style === 'swell', dur = to - from
        const CH = sw ? [[41, 53, 57, 60, 65], [43, 55, 59, 62, 67], [36, 48, 55, 60, 64, 67, 72]] : [[45, 57, 60, 64], [41, 53, 57, 60], [36, 48, 55, 60, 64], [43, 55, 59, 62]]
        const len = sw ? dur / 3 : 2.6, f = lp(sw ? 1600 : 950)
        if (sw) { f.frequency.setValueAtTime(700, from); f.frequency.exponentialRampToValueAtTime(3200, from + dur * 0.55) }
        for (let t = from, i = 0; t < to - 0.05; t += len, i++) {
          const ch = CH[sw ? Math.min(i, 2) : i % 4], e = Math.min(to, t + len), last = e >= to - 0.01
          const pk = sw ? 0.014 + 0.012 * i : 0.012
          for (const n of ch) for (const det of [-7, 6]) {
            const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.value = midi(n); o.detune.value = det
            const lfo = ctx.createOscillator(), lg = ctx.createGain(); lfo.frequency.value = 4.6 + (n % 5) * 0.13; lg.gain.value = 6; lfo.connect(lg).connect(o.detune)
            const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(pk, t + (sw && i === 0 ? 0.25 : 0.9)); g.gain.setValueAtTime(pk, e - 0.05); g.gain.exponentialRampToValueAtTime(0.0001, e + (last ? 1.2 : 0.7))
            o.connect(g).connect(f); o.start(t); lfo.start(t); o.stop(e + (last ? 1.3 : 0.8)); lfo.stop(e + (last ? 1.3 : 0.8))
          }
          if (sw) for (const n of ch.slice(-3)) { // «хор»: чисті тони октавою вище з вібрато
            const o = ctx.createOscillator(); o.type = 'sine'; o.frequency.value = midi(n + 12)
            const lfo = ctx.createOscillator(), lg = ctx.createGain(); lfo.frequency.value = 5.2; lg.gain.value = 12; lfo.connect(lg).connect(o.detune)
            const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.01 + 0.008 * i, t + 0.5); g.gain.setValueAtTime(0.01 + 0.008 * i, e - 0.05); g.gain.exponentialRampToValueAtTime(0.0001, e + (last ? 1.4 : 0.6))
            o.connect(g).connect(musicBus); o.start(t); lfo.start(t); o.stop(e + 1.5); lfo.stop(e + 1.5)
          }
          if (!sw && i % 2 === 0) for (const [k, n] of [[0.4, ch[ch.length - 1] + 12], [1.3, ch[ch.length - 2] + 12]]) osc(f, t + k, midi(n), 'triangle', 0.02, 0.02, 1.4) // арфа
        }
        continue
      }

      if (style === 'noir' || style === 'noirEnd') {
        const beat = 60 / 76, bar = beat * 4, sec = ctx.createGain(); sec.connect(musicBus)
        sec.gain.setValueAtTime(0.0001, from); sec.gain.exponentialRampToValueAtTime(1, from + 0.25)
        if (style === 'noir') { sec.gain.setValueAtTime(1, to - 0.05); sec.gain.linearRampToValueAtTime(0, to) }
        const mk = (type, f, q = 0.7) => { const x = ctx.createBiquadFilter(); x.type = type; x.frequency.value = f; x.Q.value = q; x.connect(sec); return x }
        const bF = mk('lowpass', 900), pF = mk('lowpass', 2400), sxF = mk('lowpass', 1700)
        const CH = [{ walk: [38, 41, 45, 48], v: [53, 57, 60, 64] }, { walk: [34, 38, 41, 44], v: [50, 53, 56, 60] }, { walk: [33, 37, 40, 43], v: [49, 52, 55, 58] }, { walk: [38, 36, 34, 33], v: [53, 57, 60, 65] }]
        const pluck = (t, n, v) => { for (const [type, k] of [['sine', 1], ['triangle', 0.4]]) { const o = ctx.createOscillator(); o.type = type; o.frequency.value = midi(n); const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(v * k, t + 0.012); g.gain.exponentialRampToValueAtTime(0.0001, t + beat * 0.95); o.connect(g).connect(bF); o.start(t); o.stop(t + beat) } }
        const keys = (t, ns, v, d) => ns.forEach((n, j) => { const t0 = t + j * 0.02, o = ctx.createOscillator(), o2 = ctx.createOscillator(); o.type = 'sine'; o2.type = 'sine'; o.frequency.value = midi(n); o2.frequency.value = midi(n) * 2; const g = ctx.createGain(), g2 = ctx.createGain(); g2.gain.value = 0.25; g.gain.setValueAtTime(0.0001, t0); g.gain.exponentialRampToValueAtTime(v, t0 + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t0 + d); o.connect(g); o2.connect(g2).connect(g); g.connect(pF); o.start(t0); o2.start(t0); o.stop(t0 + d + 0.05); o2.stop(t0 + d + 0.05) })
        const brush = (t, v) => { const b = ctx.createBufferSource(); b.buffer = NOISE; const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 3500; f.Q.value = 0.6; const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.05 * v, t + 0.05); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.22); b.connect(f).connect(g).connect(sec); b.start(t, Math.random()); b.stop(t + 0.3) }
        const ride = (t, v) => { const b = ctx.createBufferSource(); b.buffer = NOISE; const f = ctx.createBiquadFilter(); f.type = 'highpass'; f.frequency.value = 7000; const g = ctx.createGain(); env(g, t, 0.002, 0.022 * v, 0.25); b.connect(f).connect(g).connect(sec); b.start(t, Math.random()); b.stop(t + 0.3) }
        const sax = (t, n, d, v) => { const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(v, t + 0.08); g.gain.setValueAtTime(v, t + Math.max(0.1, d - 0.12)); g.gain.exponentialRampToValueAtTime(0.0001, t + d + 0.3); g.connect(sxF)
          for (const [type, k, det] of [['sawtooth', 0.6, -4], ['square', 0.22, 5], ['sine', 0.8, 0]]) { const o = ctx.createOscillator(); o.type = type; o.frequency.setValueAtTime(midi(n) * 0.97, t); o.frequency.exponentialRampToValueAtTime(midi(n), t + 0.09); o.detune.value = det
            const lfo = ctx.createOscillator(), lg = ctx.createGain(); lfo.frequency.value = 5.2; lg.gain.setValueAtTime(0, t); lg.gain.linearRampToValueAtTime(14, t + d); lfo.connect(lg).connect(o.detune)
            const kg = ctx.createGain(); kg.gain.value = k; o.connect(kg).connect(g); o.start(t); lfo.start(t); o.stop(t + d + 0.35); lfo.stop(t + d + 0.35) } }
        if (style === 'noirEnd') { // фінальний акорд: Dm9 + саксофон A → D
          const d = to - from; CH[0].walk.slice(0, 1).forEach((n) => pluck(from, n, 0.2)); keys(from, [50, 53, 57, 60, 64], 0.022, d); sax(from + 0.1, 69, 0.5, 0.05); sax(from + 0.6, 74, d - 0.7, 0.05)
          continue }
        const MEL = [[[0.5, 69, 1], [1.5, 74, 0.5], [2, 77, 1.5]], [[0.5, 76, 0.5], [1, 74, 0.5], [1.5, 70, 2]], [[0.5, 69, 0.5], [1, 73, 0.5], [1.5, 76, 1], [2.5, 79, 1]], [[0, 77, 0.5], [0.5, 74, 3]]]
        for (let t = from, i = 0; t < to - 0.05; t += bar, i++) {
          const ch = CH[i % 4]
          for (let k = 0; k < 4; k++) { const tk = t + k * beat; if (tk >= to) break; pluck(tk, ch.walk[k], 0.17); if (k % 2) brush(tk, 1); ride(tk, k % 2 ? 0.7 : 1); if (tk + beat * 0.66 < to) ride(tk + beat * 0.66, 0.5) }
          for (const k of [0, 2.66]) { const tk = t + k * beat; if (tk < to) keys(tk, ch.v, 0.016, beat * 1.6) }
          for (const [at, n, d] of MEL[i % 4]) { const tk = t + at * beat; if (tk < to - 0.15) sax(tk, n, Math.min(d * beat, to - tk - 0.05), 0.045) }
        }
        continue
      }
      if (style === 'happy') {
        const beat = 60 / 122, bar = beat * 4, padF = lp(1800), plF = lp(3200)
        for (let t = from, i = 0; t < to - 0.05; t += bar, i++) {
          const ch = HAPPY[i % 4]
          for (const n of ch.c) { const o = ctx.createOscillator(); o.type = 'triangle'; o.frequency.value = midi(n); const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.03, t + 0.08); g.gain.setValueAtTime(0.03, Math.min(to, t + bar) - 0.1); g.gain.exponentialRampToValueAtTime(0.0001, Math.min(to, t + bar) + 0.3); o.connect(g).connect(padF); o.start(t); o.stop(Math.min(to, t + bar) + 0.35) }
          for (let k = 0; k < 4; k++) { const tk = t + k * beat; if (tk >= to) break; kick(tk, 0.8); osc(musicBus, tk, midi(ch.b), 'sine', 0.2, 0.01, beat * 0.9); if (k % 2) clap(tk, 0.8) }
          for (let s = 0; s < 8; s++) { const ts = t + s * beat / 2; if (ts >= to) break; hat(ts + beat / 4, 0.8); osc(plF, ts, midi(ch.c[(s * 3) % 4] + 12), 'triangle', s % 2 ? 0.03 : 0.045, 0.004, 0.25) }
        }
      }
    }

    // ---------- звуки дій ----------
    const out = (node, pan = 0) => { const p = ctx.createStereoPanner(); p.pan.value = pan; node.connect(p).connect(sfxBus) }
    const tone = (t, f, { type = 'sine', a = 0.004, peak = 0.3, d = 0.2, f2 = null, fd = 0.08, pan = 0 } = {}) => {
      const o = ctx.createOscillator(); o.type = type; o.frequency.setValueAtTime(f, t); if (f2) o.frequency.exponentialRampToValueAtTime(f2, t + fd)
      const g = ctx.createGain(); env(g, t, a, peak, d); o.connect(g); out(g, pan); o.start(t); o.stop(t + a + d + 0.05)
    }
    const noise = (t, { d = 0.2, peak = 0.2, type = 'bandpass', f = 1500, f2 = null, q = 1, a = 0.01, pan = 0, pan2 = null } = {}) => {
      const src = ctx.createBufferSource(); src.buffer = NOISE
      const fl = ctx.createBiquadFilter(); fl.type = type; fl.frequency.setValueAtTime(f, t); if (f2) fl.frequency.exponentialRampToValueAtTime(f2, t + a + d); fl.Q.value = q
      const g = ctx.createGain(); env(g, t, a, peak, d)
      const p = ctx.createStereoPanner(); p.pan.setValueAtTime(pan, t); if (pan2 !== null) p.pan.linearRampToValueAtTime(pan2, t + a + d)
      src.connect(fl).connect(g).connect(p).connect(sfxBus); src.start(t, Math.random()); src.stop(t + a + d + 0.05)
    }
    const S = {
      pop: (t, p = 1, v = 1) => tone(t, 780 * p, { f2: 300 * p, fd: 0.07, peak: 0.42 * v, d: 0.12 }),
      tick: (t, p = 1, v = 1) => tone(t, 2100 * p, { type: 'triangle', a: 0.002, peak: 0.16 * v, d: 0.035 }),
      whoosh: (t, v = 1, dir = 1) => noise(t, { d: 0.3, a: 0.1, peak: 0.24 * v, f: dir > 0 ? 350 : 2600, f2: dir > 0 ? 2600 : 350, q: 1.1, pan: -0.5 * dir, pan2: 0.5 * dir }),
      swish: (t, v = 1) => noise(t, { d: 0.12, a: 0.04, peak: 0.15 * v, f: 900, f2: 3800, q: 1.4, pan: -0.3, pan2: 0.3 }),
      chime: (t, v = 1) => [84, 88, 91, 96].forEach((n, i) => { tone(t + i * 0.065, midi(n), { peak: 0.13 * v, d: 1.3, a: 0.005 }); tone(t + i * 0.065, midi(n + 12), { peak: 0.03 * v, d: 0.6, a: 0.005 }) }),
      sparkle: (t, v = 1) => [96, 98, 100, 103, 105, 108].forEach((n, i) => tone(t + i * 0.04, midi(n), { peak: 0.05 * v, d: 0.5, a: 0.003, pan: -0.4 + i * 0.16 })),
      success: (t, v = 1) => { tone(t, midi(76), { type: 'triangle', peak: 0.16 * v, d: 0.35 }); tone(t + 0.09, midi(83), { type: 'triangle', peak: 0.18 * v, d: 0.5 }); tone(t + 0.09, midi(83), { peak: 0.08 * v, d: 0.7 }) },
      typing: (t0, t1, v = 1) => { let t = t0; while (t < t1) { noise(t, { d: 0.018, a: 0.001, peak: (0.09 + Math.random() * 0.05) * v, type: 'highpass', f: 2500 + Math.random() * 2500, q: 0.7, pan: Math.random() * 0.4 - 0.2 }); t += 0.045 + Math.random() * 0.03 } },
      tap: (t, v = 1) => { tone(t, 1400, { f2: 700, fd: 0.03, peak: 0.22 * v, d: 0.05, a: 0.002 }); noise(t, { d: 0.02, a: 0.001, peak: 0.08 * v, type: 'highpass', f: 4000 }) },
      clock: (t, hi = 0, v = 1) => { tone(t, hi ? 2400 : 1800, { type: 'square', a: 0.001, peak: 0.05 * v, d: 0.018 }); noise(t, { d: 0.012, a: 0.001, peak: 0.07 * v, type: 'highpass', f: 5000 }) },
      kaching: (t, v = 1) => { for (let i = 0; i < 4; i++) noise(t + i * 0.035, { d: 0.03, a: 0.002, peak: 0.08 * v, type: 'highpass', f: 5500, q: 0.7, pan: 0.2 }); tone(t + 0.12, 2637, { peak: 0.11 * v, d: 0.9, a: 0.003 }); tone(t + 0.12, 3951, { peak: 0.06 * v, d: 0.7, a: 0.003 }) },
      // стук у двері: глухий удар дерева
      knock: (t, v = 1) => { tone(t, 160, { f2: 70, fd: 0.06, peak: 0.9 * v, d: 0.14, a: 0.002 }); noise(t, { d: 0.09, a: 0.001, peak: 0.55 * v, type: 'lowpass', f: 900, q: 0.8 }); noise(t, { d: 0.03, a: 0.001, peak: 0.2 * v, type: 'bandpass', f: 2200, q: 2 }) },
      // удар-«бум» (заголовок, печатка)
      boom: (t, v = 1) => { tone(t, 120, { f2: 32, fd: 0.5, peak: 0.9 * v, d: 0.8, a: 0.003 }); noise(t, { d: 0.5, a: 0.002, peak: 0.25 * v, type: 'lowpass', f: 400, f2: 60 }) },
      heart: (t, v = 1) => { tone(t, 62, { f2: 40, fd: 0.1, peak: 0.85 * v, d: 0.16, a: 0.004 }); tone(t + 0.17, 58, { f2: 38, fd: 0.1, peak: 0.6 * v, d: 0.18, a: 0.004 }) },
      riser: (t0, t1, v = 1) => noise(t0, { d: t1 - t0, a: t1 - t0 - 0.02, peak: 0.22 * v, f: 300, f2: 6000, q: 2 }),
      scratch: (t, v = 1) => { noise(t, { d: 0.18, a: 0.01, peak: 0.3 * v, f: 2400, f2: 300, q: 3 }); tone(t, 600, { type: 'sawtooth', f2: 90, fd: 0.25, peak: 0.08 * v, d: 0.25 }) },
      ding: (t, v = 1) => { tone(t, midi(88), { peak: 0.12 * v, d: 0.5, a: 0.004 }); tone(t + 0.11, midi(93), { peak: 0.12 * v, d: 0.8, a: 0.004 }) },
      coin: (t, p = 1, v = 1) => { tone(t, 1568 * p, { peak: 0.1 * v, d: 0.22, a: 0.003 }); tone(t + 0.07, 2093 * p, { peak: 0.11 * v, d: 0.45, a: 0.003 }) },
      soft: (t, v = 1) => { tone(t, 170, { f2: 60, fd: 0.2, peak: 0.45 * v, d: 0.35, a: 0.004 }); noise(t, { d: 0.15, a: 0.003, peak: 0.08 * v, type: 'lowpass', f: 700 }) },
      shutter: (t, v = 1) => { noise(t, { d: 0.025, a: 0.001, peak: 0.22 * v, type: 'highpass', f: 3000 }); noise(t + 0.07, { d: 0.035, a: 0.001, peak: 0.18 * v, type: 'highpass', f: 2200 }) },
      heartPop: (t, v = 1) => [72, 76, 79, 84].forEach((n, i) => tone(t + i * 0.09, midi(n), { peak: 0.09 * v, d: 1.1, a: 0.006 })),
      poweroff: (t, v = 1) => {
        noise(t, { d: 0.06, a: 0.001, peak: 0.5 * v, type: 'highpass', f: 2500 }) // тріск
        tone(t, 1500, { type: 'sawtooth', f2: 45, fd: 0.34, peak: 0.13 * v, d: 0.36, a: 0.002 }) // «пі-у» вниз
        tone(t, 620, { f2: 32, fd: 0.32, peak: 0.42 * v, d: 0.38, a: 0.002 })
        noise(t + 0.02, { d: 0.3, a: 0.005, peak: 0.16 * v, f: 6000, f2: 200, q: 1.5 }) // шипіння згасає
        tone(t + 0.16, 2600, { type: 'square', a: 0.001, peak: 0.07 * v, d: 0.02 }) // клац
        tone(t + 0.33, 90, { f2: 40, fd: 0.1, peak: 0.6 * v, d: 0.2, a: 0.002 }) // глухий кінець
        tone(t + 0.34, 9000, { a: 0.001, peak: 0.025 * v, d: 0.45 }) // тонкий писк кінескопа
      },
      drone: (t0, t1, v = 1) => { const d = t1 - t0
        tone(t0, 49, { a: d * 0.9, d: d * 0.15, peak: 0.5 * v }); tone(t0, 73.4, { type: 'triangle', a: d * 0.9, d: d * 0.15, peak: 0.12 * v }); tone(t0, 51.5, { a: d, d: 0.05, peak: 0.3 * v })
        noise(t0, { d: d * 0.15, a: d * 0.85, peak: 0.18 * v, type: 'lowpass', f: 180, f2: 420, q: 0.7 }) },
      // різкий обрив: удар, тріск, «плівка зривається», глухий низ
      slam: (t, v = 1) => {
        tone(t, 95, { f2: 30, fd: 0.35, peak: 0.95 * v, d: 0.45, a: 0.001 })
        noise(t, { d: 0.12, a: 0.001, peak: 0.9 * v, type: 'lowpass', f: 1400, q: 0.7 })
        noise(t, { d: 0.05, a: 0.001, peak: 0.7 * v, type: 'highpass', f: 2500 })
        tone(t, 900, { type: 'sawtooth', f2: 35, fd: 0.22, peak: 0.22 * v, d: 0.24, a: 0.001 })
        for (let i = 0; i < 5; i++) noise(t + 0.02 + i * 0.028, { d: 0.018, a: 0.001, peak: (0.5 - i * 0.08) * v, type: 'bandpass', f: 3000 - i * 400, q: 2 })
      },
      // шурхіт обгортки: дрібні тріски
      crinkle: (t, d = 0.6, v = 1) => { let s = 7; const r = () => ((s = (s * 9301 + 49297) % 233280) / 233280)
        for (let i = 0; i < d * 70; i++) noise(t + r() * d, { d: 0.006 + r() * 0.02, a: 0.001, peak: (0.12 + r() * 0.35) * v, type: 'bandpass', f: 2200 + r() * 5500, q: 1.4 }) },
      // гудіння камери спостереження
      hum: (t0, t1, v = 1) => { const d = t1 - t0
        tone(t0, 100, { a: 0.08, d, peak: 0.05 * v }); tone(t0, 15600, { a: 0.05, d, peak: 0.012 * v })
        noise(t0, { a: 0.05, d, peak: 0.05 * v, type: 'highpass', f: 5000 }) },
      tinnitus: (t0, t1, v = 1) => tone(t0, 7400, { a: t1 - t0, d: 0.04, peak: 0.045 * v }),
      buzz: (t, v = 1) => [0, 0.16].forEach((dt) => { tone(t + dt, 150, { type: 'square', a: 0.005, peak: 0.07 * v, d: 0.12 }); tone(t + dt, 300, { type: 'triangle', a: 0.005, peak: 0.05 * v, d: 0.1 }) }),
      // цвіркуни: пачки з 3–4 коротких тонів ~4,4 кГц
      crickets: (t0, t1, v = 1) => { let s = 17; const r = () => ((s = (s * 9301 + 49297) % 233280) / 233280); let t = t0
        while (t < t1) { const f = 4200 + r() * 500, pan = r() * 1.2 - 0.6, n = 3 + Math.floor(r() * 2)
          for (let i = 0; i < n; i++) tone(t + i * 0.045, f, { a: 0.004, d: 0.03, peak: 0.035 * v, pan })
          t += 0.35 + r() * 0.55 } },
      pencil: (t, d = 0.1, v = 1) => { noise(t, { d, a: 0.01, peak: 0.12 * v, type: 'bandpass', f: 3200, f2: 2600, q: 0.9, pan: 0.15 }); noise(t, { d, a: 0.005, peak: 0.05 * v, type: 'highpass', f: 6000 }) },
      click: (t, v = 1) => { tone(t, 2600, { type: 'square', a: 0.001, peak: 0.08 * v, d: 0.012 }); noise(t, { d: 0.02, a: 0.001, peak: 0.25 * v, type: 'bandpass', f: 1800, q: 1.5 }); tone(t + 0.05, 1900, { type: 'square', a: 0.001, peak: 0.04 * v, d: 0.01 }) },
      err: (t, v = 1) => { tone(t, 220, { type: 'square', a: 0.004, peak: 0.08 * v, d: 0.18 }); tone(t, 233, { type: 'sawtooth', a: 0.004, peak: 0.05 * v, d: 0.18 }) },
      page: (t, v = 1) => { noise(t, { d: 0.22, a: 0.04, peak: 0.12 * v, f: 1800, f2: 4200, q: 0.6, pan: -0.3, pan2: 0.3 }); noise(t + 0.18, { d: 0.05, a: 0.003, peak: 0.08 * v, type: 'lowpass', f: 900 }) },

      // ---- допит ----
      flash: (t, v = 1) => { noise(t, { d: 0.03, a: 0.001, peak: 0.35 * v, type: 'highpass', f: 3000 }); tone(t, 90, { f2: 50, fd: 0.1, peak: 0.45 * v, d: 0.15, a: 0.002 }); tone(t + 0.02, 3000, { f2: 9000, fd: 0.5, peak: 0.025 * v, d: 0.6, a: 0.05 }) },
      rain: (t0, t1, v = 1) => { for (const [type, f, pk, pan] of [['lowpass', 1800, 0.1, -0.2], ['bandpass', 5200, 0.045, 0.25]]) { const src = ctx.createBufferSource(); src.buffer = NOISE; src.loop = true; const fl = ctx.createBiquadFilter(); fl.type = type; fl.frequency.value = f; fl.Q.value = 0.5; const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t0); g.gain.exponentialRampToValueAtTime(pk * v, t0 + 0.4); g.gain.setValueAtTime(pk * v, t1 - 0.3); g.gain.exponentialRampToValueAtTime(0.0001, t1); const p = ctx.createStereoPanner(); p.pan.value = pan; src.connect(fl).connect(g).connect(p).connect(sfxBus); src.start(t0, Math.random()); src.stop(t1 + 0.05) }
        let s = 3; const r = () => ((s = (s * 9301 + 49297) % 233280) / 233280); for (let t = t0 + 0.2; t < t1 - 0.2; t += 0.06 + r() * 0.18) noise(t, { d: 0.02, a: 0.001, peak: (0.015 + r() * 0.04) * v, type: 'bandpass', f: 1500 + r() * 4000, q: 4, pan: r() * 1.4 - 0.7 }) },
      creak: (t, v = 1, low = 0) => { for (let i = 0; i < 12; i++) tone(t + i * 0.03, (low ? 220 : 420) + i * 12 + (i % 3) * 40, { type: 'sawtooth', a: 0.002, d: 0.022, peak: Math.max(0.01, 0.05 - Math.abs(i - 6) * 0.006) * v, pan: low ? -0.6 : 0.1 }) },
      clink: (t, v = 1) => [0, 0.05, 0.11, 0.2].forEach((d, i) => tone(t + d, 2400 + i * 350, { type: 'triangle', a: 0.001, d: 0.12, peak: (0.1 - i * 0.02) * v, pan: -0.4 })),
      splash: (t, v = 1) => { noise(t, { d: 0.25, a: 0.01, peak: 0.12 * v, f: 900, q: 0.8, pan: -0.4 }); for (let i = 0; i < 4; i++) noise(t + 0.25 + i * 0.07, { d: 0.02, a: 0.001, peak: 0.06 * v, type: 'bandpass', f: 1800 + i * 300, q: 3, pan: -0.4 }) },
      slide: (t, v = 1) => { noise(t, { d: 0.35, a: 0.05, peak: 0.16 * v, type: 'bandpass', f: 700, f2: 1200, q: 0.8, pan: 0.4, pan2: 0 }); tone(t + 0.38, 120, { f2: 70, fd: 0.05, peak: 0.3 * v, d: 0.08, a: 0.002 }) },
      stab: (t, n = 0, v = 1, d = 0.5) => { for (const m of [38, 45, 50, 53, 56]) for (const det of [-8, 8]) { const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.value = midi(m + n); o.detune.value = det; const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.setValueAtTime(2600, t); f.frequency.exponentialRampToValueAtTime(450, t + d); const g = ctx.createGain(); env(g, t, 0.01, 0.045 * v, d); o.connect(f).connect(g); out(g); o.start(t); o.stop(t + d + 0.1) }
        tone(t, midi(26 + n), { f2: midi(26 + n) * 0.7, fd: 0.3, peak: 0.7 * v, d: d * 0.8, a: 0.003 }); noise(t, { d: 0.25, a: 0.002, peak: 0.2 * v, type: 'lowpass', f: 300 }) },
      thunder: (t, v = 1) => { noise(t, { d: 2.2, a: 0.05, peak: 0.45 * v, type: 'lowpass', f: 500, f2: 80, q: 0.6 }); noise(t + 0.02, { d: 0.3, a: 0.002, peak: 0.28 * v, type: 'lowpass', f: 2500, f2: 400 }); for (let i = 0; i < 6; i++) noise(t + 0.3 + i * 0.25, { d: 0.5, a: 0.05, peak: (0.22 - i * 0.03) * v, type: 'lowpass', f: 300, q: 0.7 }) },
      steps: (t0, n = 4, gap = 0.3, v = 1) => { for (let i = 0; i < n; i++) { const t = t0 + i * gap, k = 1 - i / (n + 1); tone(t, 110, { f2: 60, fd: 0.05, peak: 0.5 * k * v, d: 0.09, a: 0.002, pan: -0.2 - i * 0.15 }); noise(t, { d: 0.05, a: 0.001, peak: 0.15 * k * v, type: 'bandpass', f: 1200, q: 1, pan: -0.2 - i * 0.15 }) } },
      doorShut: (t, v = 1) => { tone(t, 80, { f2: 40, fd: 0.2, peak: 0.8 * v, d: 0.35, a: 0.002, pan: -0.6 }); noise(t, { d: 0.2, a: 0.001, peak: 0.4 * v, type: 'lowpass', f: 900, pan: -0.6 }); [0.06, 0.12].forEach((d) => noise(t + d, { d: 0.03, a: 0.001, peak: 0.15 * v, type: 'bandpass', f: 2500, q: 2, pan: -0.6 })) },
      scrape: (t, v = 1) => { noise(t, { d: 0.35, a: 0.03, peak: 0.18 * v, type: 'bandpass', f: 500, f2: 900, q: 3, pan: -0.4 }); tone(t, 180, { type: 'sawtooth', f2: 240, fd: 0.3, peak: 0.03 * v, d: 0.32, a: 0.02, pan: -0.4 }) },
      rustle: (t, v = 1) => noise(t, { d: 0.4, a: 0.08, peak: 0.08 * v, type: 'bandpass', f: 2200, q: 0.7, pan: -0.4 }),
      growl: (t, v = 1) => { const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.setValueAtTime(70, t); o.frequency.linearRampToValueAtTime(115, t + 0.25); o.frequency.linearRampToValueAtTime(60, t + 0.6); o.frequency.linearRampToValueAtTime(95, t + 0.85); const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 380; f.Q.value = 8
        const lfo = ctx.createOscillator(), lg = ctx.createGain(); lfo.frequency.value = 17; lg.gain.value = 0.5; const am = ctx.createGain(); am.gain.value = 0.5; lfo.connect(lg).connect(am.gain)
        const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.45 * v, t + 0.1); g.gain.setValueAtTime(0.45 * v, t + 0.65); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.95); o.connect(f).connect(am).connect(g); out(g); o.start(t); lfo.start(t); o.stop(t + 1); lfo.stop(t + 1) },
      crunch: (t, v = 1) => { let s = 11 + Math.round(t * 10); const r = () => ((s = (s * 9301 + 49297) % 233280) / 233280); tone(t, 140, { f2: 70, fd: 0.05, peak: 0.4 * v, d: 0.08, a: 0.002 }); for (let i = 0; i < 14; i++) noise(t + r() * 0.09, { d: 0.008 + r() * 0.02, a: 0.001, peak: (0.2 + r() * 0.4) * v, type: 'bandpass', f: 1500 + r() * 4500, q: 1.2 }) },
      vib: (t, v = 1) => { for (let i = 0; i < 5; i++) tone(t + i * 0.07, 150, { type: 'square', a: 0.004, d: 0.05, peak: 0.06 * v }); noise(t, { d: 0.35, a: 0.01, peak: 0.08 * v, type: 'lowpass', f: 300 }) },
      laugh: (t, v = 1) => [0, 0.14, 0.28].forEach((d, i) => tone(t + d, 700 - i * 60, { f2: 500 - i * 60, fd: 0.08, peak: 0.12 * v, d: 0.09 })),
    }
    S.bleep = (t, d, v = 1) => { const o = ctx.createOscillator(); o.frequency.value = 1000; const g = ctx.createGain(); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.2 * v, t + 0.006); g.gain.setValueAtTime(0.2 * v, t + d - 0.006); g.gain.linearRampToValueAtTime(0, t + d); o.connect(g).connect(master); o.start(t); o.stop(t + d) }
    const rg = regions.slice().sort((x, y) => x[0] - y[0]).reduce((m, r) => { const l = m.at(-1); if (l && r[0] - l[1] < 0.3) l[1] = Math.max(l[1], r[1]); else m.push([...r]); return m }, [])
    for (const q of songs) { const buf = await ctx.decodeAudioData(Uint8Array.from(atob(q.b64), (c) => c.charCodeAt(0)).buffer), src = ctx.createBufferSource(), lvl = ctx.createGain(), dk = ctx.createGain(); src.buffer = buf
      lvl.gain.setValueAtTime(0, 0); lvl.gain.setValueAtTime(0, Math.max(0, q.at - 0.004)); lvl.gain.linearRampToValueAtTime(q.level, q.at - 0.001 > 0 ? q.at - 0.001 : 0.001)
      if (q.pre) { lvl.gain.cancelScheduledValues(0); lvl.gain.setValueAtTime(0.0001, 0); lvl.gain.linearRampToValueAtTime(q.level * q.pre, 0.05); lvl.gain.setValueAtTime(q.level * q.pre, q.drop - 0.012); lvl.gain.linearRampToValueAtTime(q.level, q.drop - 0.004); if (!q.stop) { lvl.gain.setValueAtTime(q.level, total - 0.1); lvl.gain.linearRampToValueAtTime(0, total - 0.01) } }
      if (q.stop) { src.playbackRate.setValueAtTime(1, q.stop); src.playbackRate.linearRampToValueAtTime(0.4, q.stop + 0.1); lvl.gain.setValueAtTime(q.level, q.stop + 0.03); lvl.gain.linearRampToValueAtTime(0, q.stop + 0.1) }
      const sh = ctx.createBiquadFilter(); sh.type = 'highshelf'; sh.frequency.value = 230; sh.gain.setValueAtTime(0, 0)
      dk.gain.setValueAtTime(1, 0); for (const [x, y] of rg) { sh.gain.setTargetAtTime(q.shelf, Math.max(0, x - 0.05), 0.03); sh.gain.setTargetAtTime(0, y + 0.02, 0.07); dk.gain.setTargetAtTime(q.duck, Math.max(0, x - 0.05), 0.03); dk.gain.setTargetAtTime(1, y + 0.02, 0.07) }
      src.connect(lvl).connect(sh).connect(dk).connect(ctx.destination); const pre = Math.min(q.at, 0.004); src.start(q.at - pre, q.off - pre); if (q.stop) src.stop(q.stop + 0.12) }
    for (const e of events) S[e.kind](...e.args)

    const rendered = await ctx.startRendering()
    let peak = 0
    for (let c = 0; c < 2; c++) { const d = rendered.getChannelData(c); for (let i = 0; i < d.length; i++) peak = Math.max(peak, Math.abs(d[i])) }
    { // гучність + лімітер із випередженням 4 мс: піки не вище 0.89
      const A = rendered.getChannelData(0), B = rendered.getChannelData(1), n = A.length, pre = songs.length ? 0.95 : 0.89 / (peak || 1) * 1.5, W = 192, g = new Float32Array(n)
      for (let i = 0; i < n; i++) g[i] = Math.min(1, 0.89 / (Math.max(Math.abs(A[i]), Math.abs(B[i])) * pre + 1e-9))
      const q = []; const m = new Float32Array(n); for (let i = 0, h = 0; i < n + W; i++) { if (i < n) { while (q.length > h && g[q.at(-1)] >= g[i]) q.pop(); q.push(i) } const o = i - W; if (o >= 0) { while (q[h] < o - W) h++; m[o] = g[q[h]] } }
      let e = 1, acc = 0; const S2 = new Float32Array(n); for (let i = 0; i < n; i++) { e = m[i] < e ? m[i] : e + (m[i] - e) * 0.0003; S2[i] = e } const av = new Float32Array(n); for (let i = 0; i < n; i++) { acc += S2[i]; if (i >= W) acc -= S2[i - W]; av[i] = acc / Math.min(i + 1, W) }
      for (let i = 0; i < n; i++) { const k = pre * av[Math.min(n - 1, i + W >> 0)]; const z = Math.min(k, pre * S2[i]); A[i] *= z; B[i] *= z } }
    // кінець — тиша на чорному (петля: ролик знову починається зі стуку)
    const fade = Math.round(0.25 * SR), endS = Math.round((total - 0.05) * SR)
    for (let c = 0; c < 2; c++) { const d = rendered.getChannelData(c); for (let i = endS - fade; i < d.length; i++) d[i] *= i >= endS ? 0 : (endS - i) / fade }
    window.MIX = rendered
    return { peak, duration: rendered.duration }
  }

  window.mixWav = () => {
    const b = window.MIX, n = b.length, buf = new ArrayBuffer(44 + n * 4), v = new DataView(buf)
    const w = (o, s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)))
    w(0, 'RIFF'); v.setUint32(4, 36 + n * 4, true); w(8, 'WAVE'); w(12, 'fmt ')
    v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 2, true); v.setUint32(24, SR, true)
    v.setUint32(28, SR * 4, true); v.setUint16(32, 4, true); v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, n * 4, true)
    const L = b.getChannelData(0), R = b.getChannelData(1)
    for (let i = 0; i < n; i++) { v.setInt16(44 + i * 4, Math.max(-1, Math.min(1, L[i])) * 32767, true); v.setInt16(46 + i * 4, Math.max(-1, Math.min(1, R[i])) * 32767, true) }
    const bytes = new Uint8Array(buf); let s = ''
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
    return btoa(s)
  }
})()
