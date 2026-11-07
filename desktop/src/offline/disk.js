// Файли офлайн-режиму в папці налаштувань програми (offline/): JSON записується атомарно (тимчасовий файл →
// перейменування), тож обірване живлення не лишить чергу продажів напівзаписаною.
import fs from "node:fs";
import path from "node:path";

export class Disk {
  constructor(dir) { this.dir = dir; fs.mkdirSync(dir, { recursive: true }); }
  file(name) { return path.join(this.dir, name); }
  read(name, def = null) {
    try { return JSON.parse(fs.readFileSync(this.file(name), "utf8")); } catch { return def; }
  }
  write(name, data) {
    const to = this.file(name), tmp = to + ".tmp";
    fs.mkdirSync(path.dirname(to), { recursive: true });
    const fd = fs.openSync(tmp, "w");
    try { fs.writeSync(fd, JSON.stringify(data)); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    fs.renameSync(tmp, to);
  }
  readBuf(name) { try { return fs.readFileSync(this.file(name)); } catch { return null; } }
  writeBuf(name, buf) {
    const to = this.file(name), tmp = to + ".tmp";
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.writeFileSync(tmp, buf);
    fs.renameSync(tmp, to);
  }
  remove(name) { fs.rmSync(this.file(name), { recursive: true, force: true }); }
  exists(name) { return fs.existsSync(this.file(name)); }
}
