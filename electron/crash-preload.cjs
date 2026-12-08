/** Вікно помилки (crash.html): дані про збій, «Надіслати розробнику», «Закрити», «Перезапустити». */
const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('crash', {
  get: () => ipcRenderer.invoke('crash:get'),
  // comment — «Що ви робили перед помилкою?»; → 'sent' | 'queued'
  send: (comment) => ipcRenderer.invoke('crash:send', comment),
  close: () => ipcRenderer.send('crash:close'),
  minimize: () => ipcRenderer.send('crash:minimize'),
  restart: () => ipcRenderer.send('crash:restart'),
  // новий збій, поки вікно відкрите — показати його замість попереднього
  onUpdate: (callback) => ipcRenderer.on('crash:update', (_e, info) => callback(info)),
})
