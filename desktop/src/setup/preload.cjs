// Вікна встановлення й оновлення (setup.html): стан приходить з головного процесу, дії йдуть туди ж.
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("eboxSetup", {
  onState: (cb) => ipcRenderer.on("setup:state", (_e, s) => cb(s)),
  act: (name, data) => ipcRenderer.send("setup:act", String(name), data && typeof data === "object" ? data : {}),
  ready: () => ipcRenderer.send("setup:ready"),
});
