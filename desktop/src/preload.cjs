// Міст між сайтом EBox і програмою. window.eboxDesktop з'являється лише на сторінках самого сайту EBox
// (адреса передається з main.js); чужі сторінки його не бачать. Контракт — web/src/lib/desktop.js.
const { contextBridge, ipcRenderer } = require("electron");

const arg = (name) => (process.argv.find((a) => a.startsWith(`--${name}=`)) || "").slice(name.length + 3);
const ORIGINS = arg("ebox-origins").split(",").filter(Boolean);

const invoke = (ch) => (...a) => ipcRenderer.invoke(ch, ...a);
// підписка на подію з головного процесу; повертає відписку
const listen = (ch, cb) => { const h = (_e, s) => cb(s); ipcRenderer.on(ch, h); return () => ipcRenderer.removeListener(ch, h); };
// спільне для сайту й локальних сторінок: налаштування, оновлення, вікно «Закрити EBox?»
const common = {
  version: arg("ebox-version"),
  platform: process.platform,
  settings: { get: invoke("desk:settings:get"), set: invoke("desk:settings:set") },
  update: {
    check: invoke("desk:update:check"), download: invoke("desk:update:download"),
    install: invoke("desk:update:install"), status: invoke("desk:update:status"),
    onStatus: (cb) => listen("desk:update", cb),
  },
  // хрестик вікна: програма питає сторінку «Закрити EBox?» (вікно в стилі сайту)
  onCloseAsk: (cb) => { const off = listen("desk:close-ask", () => cb()); ipcRenderer.send("desk:close-ready"); return off; },
  closeAnswer: (choice, remember) => ipcRenderer.send("desk:close-answer", choice, !!remember),
};

// адреси сайту EBox (з www чи без) — з main.js
const bare = (o) => { try { const x = new URL(o); return `${x.protocol}//${x.hostname.replace(/^www\./, "")}:${x.port}`; } catch { return "-"; } };
if (ORIGINS.some((o) => bare(o) === bare(location.origin))) {
  contextBridge.exposeInMainWorld("eboxDesktop", {
    ...common,
    call: invoke("desk:call"),
    print: (html, opts) => ipcRenderer.invoke("desk:print", String(html), opts || {}),
    printers: invoke("desk:printers"),
    // принтер без драйвера — лише за кнопкою: стан {devices, job}, перевірити, встановити, сайт виробника,
    // встановлені драйвери [{name, mfg, version, printers}] і історія встановлень [{at, device, step, method, driver, printer, message}]
    printerDrivers: {
      state: invoke("desk:pd:state"), scan: invoke("desk:pd:scan"), install: invoke("desk:pd:install"), web: invoke("desk:pd:web"),
      list: invoke("desk:pd:list"), history: invoke("desk:pd:history"),
      onState: (cb) => listen("desk:pd", cb), onHistory: (cb) => listen("desk:pd:history", cb),
    },
    // тема сайту → колір шапки вікна програми
    theme: (dark) => ipcRenderer.send("desk:theme", !!dark),
    // офлайн-режим: {online, ready, queue, failed, syncing, error, last_sync}; onStatus — ще й event (синхронізовано тощо)
    offline: {
      status: invoke("desk:offline:status"),
      journal: invoke("desk:offline:journal"),   // що зроблено без зв'язку: [{store, items:[{at, title, detail, status}]}]
      check: () => ipcRenderer.send("desk:offline:check"),
      onStatus: (cb) => listen("desk:offline", cb),
    },
  });
} else if (location.protocol === "file:") {
  // локальні сторінки програми: «підключаємося», «немає зв'язку», вікно «Закрити?» — з налаштуваннями програми
  contextBridge.exposeInMainWorld("eboxOffline", {
    ...common,
    retry: (url) => ipcRenderer.send("desk:retry", url),
    // тема програми (без інтернету): "auto" | "light" | "dark"; set повертає підсумкову "light" | "dark"
    theme: { get: invoke("desk:theme:pref"), set: invoke("desk:theme:pref:set") },
  });
}
