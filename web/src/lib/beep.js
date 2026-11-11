// Звуки сканера: удача — короткий подвійний високий сигнал, невдача — м'яке «у-ув» униз. Без файлів (Web Audio).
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

// М'яка нота з плавним загасанням (без клацань): м'який початок, далі експоненційно стихає; glide — куди «сповзає» висота
function soft(freq, start, dur, { type = "triangle", gain = 0.2, glide = 0 } = {}) {
  const o = ctx.createOscillator(), g = ctx.createGain();
  o.type = type;
  const t0 = ctx.currentTime + start;
  o.frequency.setValueAtTime(freq, t0);
  if (glide) o.frequency.exponentialRampToValueAtTime(glide, t0 + dur);
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(gain, t0 + 0.015);
  g.gain.setValueAtTime(gain, t0 + dur * 0.45);         // тримаємо, щоб було чути й у галасі, потім м'яко гасимо
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  o.connect(g).connect(ctx.destination);
  o.start(t0);
  o.stop(t0 + dur + 0.02);
}

// Невдача — м'яке «у-ув» униз (ля → мі, друга нота трохи сповзає): чути «ні», але не різко.
// Тихий синус октавою нижче додає тепла й «ваги».
function nope() {
  soft(440, 0, 0.16, { gain: 0.25 });
  soft(220, 0, 0.16, { type: "sine", gain: 0.08 });
  soft(330, 0.15, 0.32, { gain: 0.27, glide: 300 });
  soft(165, 0.15, 0.32, { type: "sine", gain: 0.1, glide: 150 });
}

export function beep(ok) {
  const on = soundOn();
  if (on && !ctx) unlockSound();
  if (on && ctx) {
    if (ok) { tone(1568, 0, 0.07); tone(2093, 0.085, 0.09); }
    else nope();
  }
  try { navigator.vibrate?.(ok ? 40 : [90, 60, 90]); } catch { /* вібрації немає */ }
}
