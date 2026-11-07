// Налаштування на цьому пристрої (localStorage). Приватний режим чи заблоковане сховище — просто працюємо без нього.
export const local = {
  get: (key) => { try { return localStorage.getItem(key); } catch { return null; } },
  // null / undefined — прибрати
  set: (key, value) => { try { if (value == null) localStorage.removeItem(key); else localStorage.setItem(key, String(value)); } catch { /* немає сховища */ } },
  json: (key, def) => { try { return JSON.parse(localStorage.getItem(key)) ?? def; } catch { return def; } },
  setJson: (key, value) => local.set(key, JSON.stringify(value)),
};
