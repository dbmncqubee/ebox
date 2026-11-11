// Пристрій, з якого прийшов запит (ПК, планшет, телефон): постійна мітка браузера чи програми (web/src/lib/device.js)
// і назва для людей («Android · Chrome», «Windows · програма EBox»). Нею позначаємо, на якому пристрої відкрито зміну ПРРО:
// одна каса ПРРО в один момент працює лише на одному пристрої (роз'яснення ДПС), тож продаж з іншого пристрою —
// лише після «Перенести зміну сюди» (там — закрити, тут — відкрити).
export function deviceOf(req) {
  let name = String(req.get("x-ebox-device-name") || "");
  try { name = decodeURIComponent(name); } catch { /* як є */ }
  return { id: String(req.get("x-ebox-device") || "").replace(/[^\w-]/g, "").slice(0, 64), name: name.slice(0, 120) };
}

// Відкрита зміна належить іншому пристрою? Немає мітки (стара зміна, синхронізація з програми ПК) — не заважаємо
export function shiftAway(shift, req) {
  const d = deviceOf(req);
  return !!(shift && shift.device_id && d.id && shift.device_id !== d.id);
}
