// Налаштування EBox (читає .env у папці server/). Змінні, вже задані в оточенні, мають перевагу.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

(function loadEnv() {
  const file = path.join(ROOT, ".env");
  if (!fs.existsSync(file)) return;
  for (let line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    line = line.trim();
    if (!line || line.startsWith("#") || !line.includes("=")) continue;
    const i = line.indexOf("=");
    const key = line.slice(0, i).trim();
    const value = line.slice(i + 1).trim().replace(/^["']|["']$/g, "");
    if (key && !(key in process.env)) process.env[key] = value;
  }
})();

const env = (k, d = "") => (process.env[k] ?? "") || d;
const flag = (k, d) => (process.env[k] ?? d) === "1";

export const config = {
  APP_NAME: env("APP_NAME", "EBox"),
  PORT: Number(env("PORT", "5000")),
  HOST: env("HOST", "0.0.0.0"),
  SECRET_KEY: env("SECRET_KEY", "dev-change-me"),
  // Ключ шифрування персональних даних і ключів КЕП. ЯКЩО ЙОГО ЗМІНИТИ АБО ЗАГУБИТИ — ДАНІ НЕ ПРОЧИТАТИ.
  PRRO_SECRET: env("PRRO_SECRET"),
  // mysql://логін:пароль@сервер:3306/база. Не задано — SQLite у server/storage/app.db (для розробки).
  DATABASE_URL: env("DATABASE_URL"),
  STORAGE_DIR: env("STORAGE_DIR", path.join(ROOT, "storage")),
  PUBLIC_DIR: env("PUBLIC_DIR", path.join(ROOT, "public")),
  // За HTTPS-проксі (nginx, Railway): довіряти X-Forwarded-*
  TRUST_PROXY: flag("TRUST_PROXY", "1"),
  // Сайти, з яких дозволено запити з cookie (розробка React на іншому порту)
  DEV_ORIGINS: env("DEV_ORIGINS", "http://localhost:5173,http://127.0.0.1:5173").split(",").map((s) => s.trim()).filter(Boolean),

  CURRENCY_USD_FALLBACK: 42,
  SKU_BASE: 2000000000000n,

  // --- ПРРО ---
  PRRO_FS_URL: env("PRRO_FS_URL", "http://fs.tax.gov.ua:8609/fs/"),
  PRRO_TIMEOUT: Number(env("PRRO_TIMEOUT", "20")),

  // --- Розділ «Інформація» ---
  LEGAL_NAME: env("LEGAL_NAME", "ФОП Яковенко Микита Олександрович"),
  LEGAL_TAX_ID: env("LEGAL_TAX_ID", "3809007252"),
  LEGAL_ADDRESS: env("LEGAL_ADDRESS", "Харківська обл., м. Лозова"),
  LEGAL_EMAIL: env("LEGAL_EMAIL") || env("SUPPORT_EMAIL"),
  LEGAL_PHONE: env("LEGAL_PHONE"),
  LEGAL_UPDATED: env("LEGAL_UPDATED", "23.10.2026"),

  // --- Підписка (LiqPay) ---
  PUBLIC_URL: env("PUBLIC_URL", "https://ebox.org.ua").replace(/\/+$/, ""),
  LIQPAY_PUBLIC_KEY: env("LIQPAY_PUBLIC_KEY"),
  LIQPAY_PRIVATE_KEY: env("LIQPAY_PRIVATE_KEY"),
  LIQPAY_VERSION: Number(env("LIQPAY_VERSION", "7")),
  LIQPAY_SANDBOX: flag("LIQPAY_SANDBOX", "0"),
  LIQPAY_API_URL: env("LIQPAY_API_URL", "https://www.liqpay.ua/api/request"),
  BILLING_ENABLED: flag("BILLING_ENABLED", "1"),
  SUPPORT_EMAIL: env("SUPPORT_EMAIL"),
  // Токен для публікації нової версії програми для ПК (desktop: npm run release). Не задано — публікацію вимкнено.
  DESKTOP_UPLOAD_TOKEN: env("DESKTOP_UPLOAD_TOKEN"),
  TRIAL_DAYS: Number(env("TRIAL_DAYS", "7")),
  GRACE_DAYS: Number(env("GRACE_DAYS", "3")),
};

export function secret() {
  return config.PRRO_SECRET || "prro:" + config.SECRET_KEY;
}
