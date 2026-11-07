// Зв'язок із сервером. Будь-який запит (api.js) повідомляє сюди, чи дійшов він до сервера.
// Зв'язок зник → кожні 3 с тихо стукаємо до /api/auth/ping; щойно сервер відповів — «зв'язок є»,
// і всі відкриті сторінки самі перечитують свої дані (useReconnect). Інтернет повернувся без перезавантаження —
// людина бачить свіжі товари, залишки, звіти тощо.
import { useEffect, useRef } from "react";

const hasWindow = typeof window !== "undefined";
// програма для ПК: сайт помітив, що сервер не відповідає, — хай програма перевірить одразу (і перейде на касу без зв'язку)
const deskOffline = hasWindow ? window.eboxDesktop?.offline : null;
// у програмі для ПК без інтернету відповідає сама каса (офлайн-режим) — «немає мережі» системи нам не сигнал
let online = !hasWindow || !!deskOffline || navigator.onLine !== false;
const changeSubs = new Set();      // (online) => void
const reconnectSubs = new Set();   // () => void
let probeTimer = null;
let lastReconnect = 0;

export function onNetChange(cb) { changeSubs.add(cb); return () => changeSubs.delete(cb); }
export function onReconnect(cb) { reconnectSubs.add(cb); return () => reconnectSubs.delete(cb); }

function setOnline(next) {
  if (next === online) return;
  online = next;
  changeSubs.forEach((cb) => { try { cb(online); } catch { /* слухач не повинен ламати інших */ } });
  if (!online) { deskOffline?.check?.(); startProbe(); return; }
  stopProbe();
  // зв'язок «блимає» — не перечитуємо все частіше ніж раз на 2 с
  const now = Date.now();
  if (now - lastReconnect < 2000) return;
  lastReconnect = now;
  setTimeout(() => reconnectSubs.forEach((cb) => { try { cb(); } catch { /* див. вище */ } }), 0);
}

// з api.js: відповідь сервера отримано / запит не дійшов
export const reportOk = () => setOnline(true);
export const reportFail = () => setOnline(false);

// 502–504 — сервер (або проксі перед ним) зараз недоступний; це теж «немає зв'язку»
export const isGatewayDown = (status) => status >= 502 && status <= 504;

async function probe() {
  try {
    const r = await fetch("/api/auth/ping", { cache: "no-store", credentials: "same-origin", headers: { "X-Requested-With": "fetch" } });
    if (!isGatewayDown(r.status)) setOnline(true);
  } catch { /* досі немає зв'язку */ }
}
function startProbe() { if (!probeTimer && hasWindow) probeTimer = setInterval(probe, 3000); }
function stopProbe() { clearInterval(probeTimer); probeTimer = null; }

if (hasWindow) {
  window.addEventListener("online", probe);                 // мережа з'явилася — перевіряємо одразу
  if (!deskOffline) window.addEventListener("offline", () => setOnline(false));
  document.addEventListener("visibilitychange", () => { if (!online && !document.hidden) probe(); });
  if (!online) startProbe();
}

// Програма для ПК: сервер знову відповідає після роботи без зв'язку — сторінки перечитують дані (залишки вже з сервера)
export const reloadAll = () => reconnectSubs.forEach((cb) => { try { cb(); } catch { /* див. вище */ } });

// Сторінка перечитує свої дані, коли зв'язок повернувся. fn — завжди найсвіжіша (без зайвих підписок).
export function useReconnect(fn) {
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => onReconnect(() => ref.current?.()), []);
}
