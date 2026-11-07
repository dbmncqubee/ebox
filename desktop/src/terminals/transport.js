// Транспорт до терміналу: мережа (TCP) або USB (віртуальний COM-порт). Однаковий інтерфейс:
// open() → send(buf) → recv() (чекає шматок даних до «дедлайну») → close().
// Дедлайн можна скоротити з іншого місця (касир натиснув «Скасувати оплату»).
import net from "node:net";

export class TerminalError extends Error {}
export class TimeoutError extends Error {}

class Conn {
  constructor(label) {
    this.label = label;
    this.chunks = [];
    this.waiter = null;
    this.ended = false;
    this.deadline = Infinity;
  }
  _push(chunk) {
    if (this.waiter) { const w = this.waiter; this.waiter = null; w.resolve(chunk); } else this.chunks.push(chunk);
  }
  _end() {
    this.ended = true;
    if (this.waiter) { const w = this.waiter; this.waiter = null; w.resolve(null); }
  }
  setTimeout(sec) { this.deadline = Date.now() + sec * 1000; }
  // наступний шматок даних; null — з'єднання закрито; TimeoutError — дедлайн минув
  recv() {
    if (this.chunks.length) return Promise.resolve(this.chunks.shift());
    if (this.ended) return Promise.resolve(null);
    return new Promise((resolve, reject) => {
      this.waiter = { resolve, reject };
      const tick = () => {
        if (this.waiter?.resolve !== resolve) return;
        if (Date.now() > this.deadline) { this.waiter = null; reject(new TimeoutError()); return; }
        setTimeout(tick, Math.min(500, Math.max(10, this.deadline - Date.now())));
      };
      tick();
    });
  }
}

export class TcpConn extends Conn {
  constructor(host, port, connectTimeout, hint = "і на ньому відкрито «Касове суміщення»") {
    super(`${host}:${port}`);
    this.host = host; this.port = port; this.connectTimeout = connectTimeout; this.hint = hint;
  }
  open() {
    return new Promise((resolve, reject) => {
      const sock = net.createConnection({ host: this.host, port: this.port });
      const fail = () => {
        sock.destroy();
        reject(new TerminalError(`Термінал ${this.host}:${this.port} не відповідає. Перевірте, що він увімкнений, у тій самій мережі ${this.hint}.`));
      };
      const timer = setTimeout(fail, this.connectTimeout * 1000);
      sock.once("connect", () => {
        clearTimeout(timer);
        sock.removeListener("error", onErr);
        sock.on("data", (d) => this._push(d));
        sock.on("close", () => this._end());
        sock.on("error", () => this._end());
        this.sock = sock;
        resolve(this);
      });
      const onErr = () => { clearTimeout(timer); fail(); };
      sock.once("error", onErr);
    });
  }
  send(buf) { this.sock.write(buf); }
  close() { try { this.sock?.destroy(); } catch { /* уже закрито */ } }
}

let SerialPort = null;
async function serialModule() {
  if (SerialPort === null) {
    try { ({ SerialPort } = await import("serialport")); } catch { SerialPort = false; }
  }
  return SerialPort;
}

export class SerialConn extends Conn {
  constructor(com, baud, connectTimeout) {
    super(com);
    this.com = com; this.baud = Number(baud) || 115200; this.connectTimeout = connectTimeout;
  }
  async open() {
    const SP = await serialModule();
    if (!SP) throw new TerminalError("USB-підключення недоступне в цій збірці програми");
    await new Promise((resolve, reject) => {
      const port = new SP({ path: this.com, baudRate: this.baud, autoOpen: false });
      const timer = setTimeout(() => { try { port.close(); } catch { /* */ } reject(new Error("timeout")); }, this.connectTimeout * 1000);
      port.open((err) => {
        clearTimeout(timer);
        if (err) { reject(err); return; }
        port.on("data", (d) => this._push(d));
        port.on("close", () => this._end());
        port.on("error", () => this._end());
        this.port = port;
        resolve();
      });
    }).catch(() => {
      throw new TerminalError(`Порт ${this.com} недоступний: термінал не підключено, не встановлено драйвер або порт зайнятий іншою програмою.`);
    });
    return this;
  }
  send(buf) {
    this.chunks = [];                          // старі дані з порту — не відповідь на цей запит
    this.port.write(buf);
    this.port.drain(() => {});
  }
  close() { try { if (this.port?.isOpen) this.port.close(); } catch { /* уже закрито */ } }
}

export async function comPorts() {
  const SP = await serialModule();
  if (!SP) return [];
  try {
    const list = await SP.list();
    return list.map((p) => ({ com: p.path, desc: String(p.friendlyName || p.manufacturer || "").replace(` (${p.path})`, "") }))
      .sort((a, b) => a.com.localeCompare(b.com, undefined, { numeric: true }));
  } catch { return []; }
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
