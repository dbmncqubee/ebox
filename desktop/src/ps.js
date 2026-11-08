// PowerShell для програми на ПК: скрипт іде через -EncodedCommand (UTF-16LE, без лапок і екранування),
// відповідь — рядок stdout у UTF-8. Користується формат паперу в драйвері (printer-forms.js).
import { spawn } from "node:child_process";

const encode = (script) => Buffer.from(script, "utf16le").toString("base64");
const psArgs = (script) => ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encode(script)];
// рядок у одинарних лапках PowerShell
export const q = (s) => `'${String(s).replace(/'/g, "''")}'`;

// Текст помилки зі stderr PowerShell. З -EncodedCommand він приходить як «#< CLIXML» + XML (там же «Підготовка модулів…»):
// беремо звичайні рядки, а якщо їх немає — повідомлення з <S S="Error">
export function psError(text) {
  const s = String(text || "");
  const plain = s.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && l !== "#< CLIXML" && !l.startsWith("<"));
  if (plain.length) return plain[0];
  const errs = [...s.matchAll(/<S S="Error">([\s\S]*?)<\/S>/g)].map((m) => m[1].replace(/_x000D_|_x000A_/g, " ")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&").trim()).filter(Boolean);
  return errs[0] || "";
}

// Помилка PowerShell: перший рядок stderr; код виходу — у err.code
export function runPs(script, timeout = 60000) {
  return new Promise((resolve, reject) => {
    const p = spawn("powershell.exe", psArgs(script), { windowsHide: true });
    const out = [], err = [];   // буфери: UTF-8 не рветься посеред символу на межі шматків
    p.stdout.on("data", (d) => out.push(d));
    p.stderr.on("data", (d) => err.push(d));
    const t = setTimeout(() => p.kill(), timeout);
    p.on("error", (e) => { clearTimeout(t); reject(e); });
    p.on("close", (code) => {
      clearTimeout(t);
      const o = Buffer.concat(out).toString("utf8").trim(), e = Buffer.concat(err).toString("utf8").trim();
      if (code === 0) resolve(o);
      else reject(Object.assign(new Error((psError(e) || `PowerShell: код ${code}`).slice(0, 300)), { code }));
    });
  });
}
