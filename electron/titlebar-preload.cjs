/** Шапка вікна: кнопки «Згорнути / Розгорнути / Закрити» і події від програми (назва, тема, розгорнуто). */
const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('titlebar', {
  minimize: () => ipcRenderer.send('window:minimize'),
  toggleMaximize: () => ipcRenderer.send('window:toggle-maximize'),
  close: () => ipcRenderer.send('window:close'),
  on: (channel, callback) => {
    if (!['title', 'theme', 'maximized'].includes(channel)) return
    ipcRenderer.on(channel, (_e, value) => callback(value))
  },
})
