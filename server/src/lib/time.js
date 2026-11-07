// Час за Києвом (у базі — UTC)
import { parseSql } from "../db.js";

const fmt = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/Kyiv", year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
});

function kyivParts(d) {
  const date = d instanceof Date ? d : parseSql(d);
  if (!date || isNaN(date)) return null;
  const p = Object.fromEntries(fmt.formatToParts(date).map((x) => [x.type, x.value]));
  return { y: p.year, m: p.month, d: p.day, H: p.hour, M: p.minute, S: p.second };
}
// «дд.мм.рррр гг:хх» тощо: шаблон з токенами %d %m %Y %H %M %S
export function kyiv(d, pattern = "%d.%m.%Y %H:%M") {
  const p = kyivParts(d);
  if (!p) return "";
  return pattern.replace("%d", p.d).replace("%m", p.m).replace("%Y", p.y)
    .replace("%H", p.H).replace("%M", p.M).replace("%S", p.S);
}
// «гг:хх» (00:00 … 23:59)
export const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
// Сьогоднішня дата за Києвом «YYYY-MM-DD»
export const kyivToday = () => kyiv(new Date(), "%Y-%m-%d");
export const kyivDate = (d) => kyiv(d, "%Y-%m-%d");
export function addDays(isoDate, n) {
  const [y, m, d] = isoDate.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + n));
  return dt.toISOString().slice(0, 10);
}
// Дата «YYYY-MM-DD» і час «HH:MM[:SS]» за Києвом → Date (UTC); null — якщо не дата
export function kyivToUtc(date, time = "00:00") {
  const dm = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(date || "")), tm = /^(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(String(time || ""));
  if (!dm || !tm) return null;
  const [y, mo, d, H, M, S] = [...dm.slice(1), ...tm.slice(1, 3), tm[3] || "0"].map(Number);
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || H > 23 || M > 59 || S > 59) return null;
  const guess = Date.UTC(y, mo - 1, d, H, M, S);
  const p = kyivParts(new Date(guess));
  const local = Date.UTC(+p.y, +p.m - 1, +p.d, +p.H, +p.M, +p.S);
  const res = new Date(guess - (local - guess));
  return isNaN(res) ? null : res;
}
