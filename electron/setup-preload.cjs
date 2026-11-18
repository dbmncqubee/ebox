/** Вікно встановлення / видалення: дії й поступ копіювання. */
const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('setup', {
  install: (options) => ipcRenderer.invoke('setup:install', options),
  uninstall: (options) => ipcRenderer.invoke('setup:uninstall', options),
  launch: () => ipcRenderer.invoke('setup:launch'),
  chooseDir: (current) => ipcRenderer.invoke('setup:choose-dir', current),
  close: () => ipcRenderer.send('setup:close'),
  minimize: () => ipcRenderer.send('setup:minimize'),
  onProgress: (callback) => ipcRenderer.on('setup:progress', (_e, value) => callback(value)),
  // тихе оновлення: готово / помилка
  onUpdated: (callback) => ipcRenderer.on('setup:updated', () => callback()),
  onUpdateError: (callback) => ipcRenderer.on('setup:update-error', (_e, message) => callback(message)),
})
