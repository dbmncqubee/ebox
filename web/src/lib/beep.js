// Звуки сканера: удача — короткий подвійний високий сигнал, невдача — низький «бззз». Без файлів (Web Audio).
// unlockSound() — викликати з натискання (кнопка «камера»): iPhone дозволяє звук лише після дії людини.
// Звук можна вимкнути: «Налаштування» → «Звук» (на цьому пристрої, localStorage); вібрація на телефоні лишається.
import { local } from "./storage.js";
const KEY = "ebox:scan-sound";
export const soundOn = () => local.get(KEY) !== "0";
export const setSoundOn = (on) => local.set(KEY, on ? null : "0");
let ctx = null;
export function unlockSound() {
  try {
    ctx ||= new (window.AudioContext || window.webkitAudioContext)();
    if (ctx.state === "suspended") ctx.resume();
  } catch { ctx = null; }
}

function tone(freq, start, dur, type = "sine", gain = 0.22) {
  const o = ctx.createOscillator(), g = ctx.createGain();
  o.type = type;
  o.frequency.value = freq;
  const t0 = ctx.currentTime + start;
  g.gain.setValueAtTime(0, t0);
  g.gain.linearRampToValueAtTime(gain, t0 + 0.01);
  g.gain.setValueAtTime(gain, t0 + dur - 0.02);
  g.gain.linearRampToValueAtTime(0, t0 + dur);
  o.connect(g).connect(ctx.destination);
  o.start(t0);
  o.stop(t0 + dur + 0.02);
}

export function beep(ok) {
  if (soundOn() && !ctx) unlockSound();
  if (soundOn() && ctx) {
    if (ok) { tone(1568, 0, 0.07); tone(2093, 0.085, 0.09); }
    else { tone(196, 0, 0.16, "square", 0.12); tone(156, 0.2, 0.22, "square", 0.12); }
  }
  try { navigator.vibrate?.(ok ? 40 : [90, 60, 90]); } catch { /* вібрації немає */ }
}
