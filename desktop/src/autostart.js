// Запуск разом з комп'ютером: автозапуск Windows (--hidden — лише трей).
import { app } from "electron";

export function setAutostart(s) {
  app.setLoginItemSettings({ openAtLogin: !!s.autostart, args: s.startHidden ? ["--hidden"] : [] });
}
