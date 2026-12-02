/**
 * Міст для сторінки програми (без доступу до Node): window.ebox
 *   printers.list()  → [{ name, displayName, isDefault }] — системні принтери;
 *   printers.print({ html, silent, deviceName, pageSize }) — друк без вікна (lib/printers.js);
 *   printers.printLabel({ html, deviceName, width, height, dpi, copies }) — етикетка точно в розмір;
 *   window.setTheme('dark' | 'light') — шапка вікна міняє тему разом із програмою (lib/theme.js);
 *   window.onAskClose(cb) — натиснули хрестик, а в «Система» — «Питати»: програма показує вибір;
 *   window.closeChoice({ action: 'tray' | 'quit', remember }) — відповідь;
 *   system.get() / system.set({ autoStart, startInTray, closeAction, autoUpdate }) — вкладки «Система» і «Про програму»;
 *   system.uninstall() — вікно видалення EBox (з 0.1.31; «Система» → «Видалити EBox з комп’ютера»);
 *   updates.get() / check() / download() / install() / onState(cb) — оновлення програми (установником);
 *   web.get() / download() / apply() / onState(cb) — оновлення лише інтерфейсу (без установника, перезавантаженням вікна);
 *   terminal.open({ id, kind: 'tcp' | 'ws', host, port }) / send(id, text) / close(id) / onMessage(cb) / onClosed(cb) —
 *     банківський термінал у мережі магазину або через драйвер банку (з 0.1.18; electron/terminal.cjs).
 *   terminal.scan({ port }) → { subnets, hosts } — автопошук термінала в мережі цього комп’ютера (з 0.1.19).
 */
const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('ebox', {
  desktop: true,
  // відкриває mailto: / viber: / tg: / sms: у застосунках системи (з 0.1.21; електронний чек)
  openLinks: true,
  printers: {
    list: () => ipcRenderer.invoke('printers:list'),
    print: (options) => ipcRenderer.invoke('printers:print', options),
    // етикетка точно в розмір: картинкою з роздільністю принтера, папір розміру етикетки (з 0.1.16; dpi з драйвера, підгонка штрихкодів — з 0.1.17)
    printLabel: (options) => ipcRenderer.invoke('printers:print-label', options),
  },
  window: {
    setTheme: (theme) => ipcRenderer.send('window:theme', theme),
    onAskClose: (callback) => {
      const listener = () => callback()
      ipcRenderer.on('window:ask-close', listener)
      return () => ipcRenderer.removeListener('window:ask-close', listener)
    },
    closeChoice: (choice) => ipcRenderer.send('window:close-choice', choice),
  },
  system: {
    get: () => ipcRenderer.invoke('system:get'),
    set: (patch) => ipcRenderer.invoke('system:set', patch),
    // відкрити вікно видалення EBox (з 0.1.31)
    uninstall: () => ipcRenderer.invoke('system:uninstall'),
  },
  updates: {
    get: () => ipcRenderer.invoke('updates:get'),
    check: () => ipcRenderer.invoke('updates:check'),
    download: () => ipcRenderer.invoke('updates:download'),
    install: () => ipcRenderer.invoke('updates:install'),
    onState: (callback) => {
      const listener = (_e, state) => callback(state)
      ipcRenderer.on('updates:state', listener)
      return () => ipcRenderer.removeListener('updates:state', listener)
    },
  },
  // банківський термінал: з’єднання відкриває головний процес, повідомлення приходять подіями
  terminal: {
    open: (request) => ipcRenderer.invoke('terminal:open', request),
    send: (id, text) => ipcRenderer.invoke('terminal:send', { id, text }),
    close: (id) => ipcRenderer.invoke('terminal:close', id),
    scan: (request) => ipcRenderer.invoke('terminal:scan', request),
    onMessage: (callback) => {
      const listener = (_e, payload) => callback(payload)
      ipcRenderer.on('terminal:message', listener)
      return () => ipcRenderer.removeListener('terminal:message', listener)
    },
    onClosed: (callback) => {
      const listener = (_e, payload) => callback(payload)
      ipcRenderer.on('terminal:closed', listener)
      return () => ipcRenderer.removeListener('terminal:closed', listener)
    },
  },
  // оновлення інтерфейсу без установника: { status, id, builtAt, active: { id, builtAt } }
  web: {
    get: () => ipcRenderer.invoke('web:get'),
    apply: () => ipcRenderer.invoke('web:apply'),
    download: () => ipcRenderer.invoke('web:download'),
    onState: (callback) => {
      const listener = (_e, state) => callback(state)
      ipcRenderer.on('web:state', listener)
      return () => ipcRenderer.removeListener('web:state', listener)
    },
  },
})
