// Вікно в стилі EBox для встановлення / оновлення / видалення (сторінка setup.html).
// Без системної рамки: своя шапка з кнопками «згорнути» і «закрити», але вікно лишається звичайним вікном
// Windows (тінь, заокруглені кути Windows 11, панель задач).
import { BrowserWindow, ipcMain, nativeTheme } from "electron";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const BG = { light: "#ffffff", dark: "#1d2025" };

// onAct(name, data) — натиснули кнопку; повертає { win, send(state), close() }
export function openSetupWindow({ theme, width = 640, height = 500, icon, title = "EBox", onAct, onReady, onClose, parent, showInactive }) {
  const pick = () => theme?.() || (nativeTheme.shouldUseDarkColors ? "dark" : "light");
  const win = new BrowserWindow({
    width, height, useContentSize: true, resizable: false, maximizable: false, fullscreenable: false, show: false, title, icon,
    parent, titleBarStyle: "hidden", backgroundColor: BG[pick()], autoHideMenuBar: true,
    webPreferences: { preload: path.join(HERE, "preload.cjs"), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false },
  });
  win.removeMenu();
  let last = null, ready = false;
  const send = (state) => {
    last = { ...state, theme: pick() };
    if (ready && !win.isDestroyed()) win.webContents.send("setup:state", last);
  };
  const mine = (e) => !win.isDestroyed() && e.sender === win.webContents;
  const onActIpc = (e, name, data) => { if (mine(e)) onAct?.(name, data || {}); };
  const onReadyIpc = (e) => {
    if (!mine(e)) return;
    ready = true;
    if (last) win.webContents.send("setup:state", last);
    if (!win.isVisible()) { if (showInactive) win.showInactive(); else win.show(); }
    onReady?.();
  };
  const repaint = () => { if (last) send(last); if (!win.isDestroyed()) win.setBackgroundColor(BG[pick()]); };
  ipcMain.on("setup:act", onActIpc);
  ipcMain.on("setup:ready", onReadyIpc);
  nativeTheme.on("updated", repaint);
  // хрестик Windows (Alt+F4) — так само, як кнопка «Закрити» на сторінці
  win.on("close", (e) => { if (!win.forceClose) { e.preventDefault(); onAct?.("close", {}); } });
  win.on("closed", () => {
    ipcMain.removeListener("setup:act", onActIpc);
    ipcMain.removeListener("setup:ready", onReadyIpc);
    nativeTheme.removeListener("updated", repaint);
    onClose?.();
  });
  // нічого чужого: ні нових вікон, ні переходів
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (e) => e.preventDefault());
  win.loadFile(path.join(HERE, "setup.html"), { query: { theme: pick() } });
  return {
    win, send, repaint,
    close() { if (!win.isDestroyed()) { win.forceClose = true; win.close(); } },
  };
}
