// Цей пристрій (ПК, планшет, телефон): постійна мітка (живе в браузері / програмі) і назва для людей — «Android · Chrome»,
// «Windows · програма EBox». Іде з кожним запитом (lib/api.js → X-EBox-Device): сервер пам'ятає, на якому пристрої відкрито
// зміну ПРРО (одна каса — лише на одному пристрої одночасно), і з іншого пристрою пропонує «Перенести зміну сюди».
import { local } from "./storage.js";
import { isDesktop } from "./desktop.js";

const KEY = "ebox:device-id";
let id = null;
export function deviceId() {
  if (id) return id;
  id = local.get(KEY);
  if (!id || !/^[\w-]{8,64}$/.test(id)) {
    id = (globalThis.crypto?.randomUUID?.() || `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`);
    local.set(KEY, id);
  }
  return id;
}

// назва не змінюється за сеанс — рахуємо раз (вона йде з кожним запитом)
let name = null;
export function deviceName() {
  if (name !== null) return name;
  const ua = navigator.userAgent || "";
  const os = /Android/i.test(ua) ? "Android" : /iPhone/i.test(ua) ? "iPhone" : /iPad/i.test(ua) ? "iPad"
    : /Windows/i.test(ua) ? "Windows" : /Mac OS X|Macintosh/i.test(ua) ? "Mac" : /Linux/i.test(ua) ? "Linux" : "";
  const app = isDesktop ? "програма EBox" : /Edg\//.test(ua) ? "Edge" : /OPR\//.test(ua) ? "Opera" : /Firefox\//.test(ua) ? "Firefox"
    : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : "браузер";
  return (name = [os, app].filter(Boolean).join(" · "));
}

// зміну відкрито на іншому пристрої (стара зміна без мітки — ні)
export const shiftAway = (sh) => !!(sh && sh.device_id && sh.device_id !== deviceId());
