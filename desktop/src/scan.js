// Пошук терміналів: у мережі магазину (Wi-Fi / кабель) і на USB (віртуальні COM-порти).
// Мережа: перебираємо сусідів у кожній мережі цього ПК (усі адаптери, з їхніми масками) — хто відкрив
// порт терміналу (2000 — ПриватБанк, 3000 — monobank/SSI), того питаємо, хто він. USB: кожен COM-порт — кожним протоколом.
// Термінал відповідає, лише коли на ньому відкрито «Касове суміщення».
import net from "node:net";
import os from "node:os";
import { PROTOCOLS, TerminalError, detect } from "./terminals/index.js";
import { comPorts } from "./terminals/transport.js";

const MAX_HOSTS = 1024;                     // не більше /22 на мережу — інакше пошук затягнеться
const ipToInt = (ip) => ip.split(".").reduce((a, b) => (a << 8) + Number(b), 0) >>> 0;
const intToIp = (n) => [24, 16, 8, 0].map((s) => (n >>> s) & 255).join(".");
const isPrivate = (ip) => /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip);

// [{ip, cidr, hosts:[...]}] — мережі цього ПК (з масками адаптерів)
export function networks() {
  const out = new Map();
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list || []) {
      if (a.family !== "IPv4" || a.internal || !isPrivate(a.address)) continue;
      let mask = ipToInt(a.netmask || "255.255.255.0");
      let size = (~mask >>> 0) + 1;
      if (size > MAX_HOSTS) { mask = ipToInt("255.255.255.0"); size = 256; }   // завелика мережа — лише своя /24
      const base = (ipToInt(a.address) & mask) >>> 0;
      const bits = 32 - Math.log2(size);
      const cidr = `${intToIp(base)}/${bits}`;
      if (out.has(cidr)) continue;
      const hosts = [];
      for (let i = 1; i < size - 1; i++) { const h = intToIp(base + i); if (h !== a.address) hosts.push(h); }
      out.set(cidr, { ip: a.address, cidr, hosts });
    }
  }
  return [...out.values()];
}

const isOpen = (host, port, timeout) => new Promise((resolve) => {
  const s = net.createConnection({ host, port });
  const done = (ok) => { s.destroy(); resolve(ok); };
  s.setTimeout(timeout, () => done(false));
  s.once("connect", () => done(true));
  s.once("error", () => done(false));
});
// обмежена кількість одночасних задач
async function pool(items, limit, fn) {
  const out = new Array(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) { const k = i++; out[k] = await fn(items[k]); }
  }));
  return out;
}
const defaultPorts = () => [...new Set(Object.values(PROTOCOLS).map(([, p]) => p))];

// [{host, port, driver, bank, info}] — термінали в мережі; банк (протокол) визначається сам
export async function scan({ ports = defaultPorts(), timeout = 900 } = {}) {
  const nets = networks();
  const hosts = [...new Set(nets.flatMap((n) => n.hosts))];
  const pairs = hosts.flatMap((h) => ports.map((p) => [h, p]));
  const open = (await pool(pairs, 256, ([h, p]) => isOpen(h, p, timeout))).map((ok, k) => (ok ? pairs[k] : null)).filter(Boolean);
  const found = await pool(open, 16, async ([host, port]) => {
    try {
      const d = await detect({ link: "net", host, port }, 2);
      return { host, port, driver: d.driver, bank: d.bank, info: d.info };
    } catch (e) { if (e instanceof TerminalError) return null; throw e; }   // відкритий порт, але не термінал
  });
  return { items: found.filter(Boolean), networks: nets.map((n) => n.cidr) };
}

// [{com, desc, baud, driver, bank, info}] — COM-порти, де відповів термінал
export async function scanUsb() {
  const ports = await comPorts();
  const found = await pool(ports, 8, async (p) => {
    try {
      const d = await detect({ link: "usb", com: p.com }, 2);
      return { ...p, baud: d.baud, driver: d.driver, bank: d.bank, info: d.info };
    } catch (e) { if (e instanceof TerminalError) return null; throw e; }
  });
  return { items: found.filter(Boolean), ports };
}
export { comPorts };
