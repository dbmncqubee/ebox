// Банківські термінали каси. Кожен драйвер вміє: ping(), merchants(), purchase(amount), refund(amount, rrn, auth), cancel().
// Сума — завжди рядок «123.45» (гривні з копійками), щоб не було помилок округлення.
import { TerminalError } from "./transport.js";
import { money, txResult } from "./common.js";
import { PrivatJsonTerminal } from "./privat.js";
import { SsiJsonTerminal } from "./ssi.js";
import { MonoPosApi } from "./monoapi.js";

export { TerminalError, money, MonoPosApi };
// Протоколи банків. Новий банк — новий драйвер тут (і порт у PROTOCOLS — для автопошуку).
export const DRIVERS = ["privat", "ssi", "demo"];
export const PROTOCOLS = { privat: ["ПриватБанк", 2000], ssi: ["monobank", 3000] };
export const BANK_NAMES = { privat: "ПриватБанк", ssi: "monobank", demo: "Демо" };
const CLASSES = { privat: PrivatJsonTerminal, ssi: SsiJsonTerminal };

// Демо-термінал без пристрою: схвалює все, крім сум, що закінчуються на ,13 грн (щоб побачити відмову)
class DemoTerminal {
  kind = "demo";
  sent = true;
  async ping() { return "Демо-термінал (без справжньої оплати)"; }
  async merchants() { return []; }
  cancel() { this.cancelled = true; return true; }
  async tx(amount) {
    amount = money(amount);
    await new Promise((r) => setTimeout(r, 1200));                  // «покупець прикладає картку»
    if (this.cancelled) throw new TerminalError("Оплату скасовано");
    if (amount.endsWith(".13")) throw new TerminalError("Недостатньо коштів (демо)");
    const rnd = (n) => String(Math.floor(Math.random() * 10 ** n)).padStart(n, "0");
    return txResult({ amount, rrn: "1" + rnd(11), auth: rnd(6), pan: "414949******" + rnd(4), tid: "DEMO0001", bank: "Демо-банк" });
  }
  purchase(amount) { return this.tx(amount); }
  refund(amount) { return this.tx(amount); }
}

const cls = (kind) => {
  if (!CLASSES[kind]) throw new TerminalError(`Невідомий протокол терміналу: ${kind}`);
  return CLASSES[kind];
};

// Драйвер за налаштуваннями каси: {driver, host, port} або USB {link: "usb", com, baud};
// monobank (ssi) — ще mono_token для повернень через API банку. opts.mono — налаштування клієнта API (тести).
export function makeDriver(cfg = {}, opts = {}) {
  const kind = cfg.driver || "privat";
  if (kind === "demo") return new DemoTerminal();
  const C = cls(kind);
  const common = { merchant: String(cfg.merchant || "") };
  if (kind === "ssi") Object.assign(common, { tid: String(cfg.tid || ""), monoToken: String(cfg.mono_token || ""), mono: opts.mono || {} });
  if (cfg.link === "usb") {
    const com = String(cfg.com || "").trim();
    if (!com) throw new TerminalError("Оберіть COM-порт терміналу");
    return new C({ com, baud: Number(cfg.baud) || 115200, ...common });
  }
  const host = String(cfg.host || "").trim();
  if (!host) throw new TerminalError("Вкажіть IP-адресу терміналу");
  return new C({ host, port: Number(cfg.port) || PROTOCOLS[kind][1], ...common });
}

// Сам визначає банк (протокол) терміналу — без вибору вручну.
// Мережа: порт вказано — пробуємо на ньому кожен протокол; ні — кожен протокол на своєму порту (2000, 3000).
// USB: кожен протокол на 115200, потім 9600. → {driver, port|baud, info, bank}; ні з чим не вийшло — TerminalError.
export async function detect(cfg = {}, connectTimeout = 3) {
  cfg = { ...cfg };
  if (cfg.driver === "demo") return { ...cfg, info: await new DemoTerminal().ping(), bank: BANK_NAMES.demo };
  const errors = [];
  if (cfg.link === "usb") {
    const bauds = [...new Set([...(cfg.baud ? [Number(cfg.baud)] : []), 115200, 9600])];
    for (const kind of Object.keys(PROTOCOLS)) {
      for (const baud of bauds) {
        try {
          const info = await new (cls(kind))({ com: cfg.com, baud, connectTimeout, merchant: cfg.merchant || "" }).ping();
          return { ...cfg, driver: kind, baud, info, bank: BANK_NAMES[kind] };
        } catch (e) { if (!(e instanceof TerminalError)) throw e; errors.push(e.message); }
      }
    }
  } else {
    const port = String(cfg.port ?? "").trim() ? Number(cfg.port) : null;
    // вказаний порт — спершу протокол, «рідний» для нього
    const tries = port ? Object.keys(PROTOCOLS).sort((a, b) => (PROTOCOLS[a][1] !== port) - (PROTOCOLS[b][1] !== port)).map((k) => [k, port])
      : Object.entries(PROTOCOLS).map(([k, [, p]]) => [k, p]);
    for (const [kind, p] of tries) {
      try {
        const info = await new (cls(kind))({ host: cfg.host, port: p, connectTimeout, merchant: cfg.merchant || "" }).ping();
        return { ...cfg, driver: kind, port: p, info, bank: BANK_NAMES[kind] };
      } catch (e) { if (!(e instanceof TerminalError)) throw e; errors.push(e.message); }
    }
  }
  throw new TerminalError(new Set(errors).size === 1 ? errors[0]
    : "Термінал не відповідає. Перевірте, що він увімкнений, у тій самій мережі (або на USB) і на ньому увімкнено інтеграцію з касою.");
}
