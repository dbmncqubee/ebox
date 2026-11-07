// Офлайн-режим ПРРО за специфікацією ДПС: фіскальний номер офлайн-документа і контрольне число.
// Спільне для сервера й програми для ПК (там документи підписуються без зв'язку).
//
//   фіскальний номер офлайн-документа = <OfflineSessionId>.<номер у сесії>.<контрольне число>
//   контрольне число = CRC-32 рядка «seed,ORDERDATE,ORDERTIME,ORDERNUM,CASHREGISTERNUM,CASHDESKNUM[,сума][,PREVDOCHASH]»
//     з байтами у зворотному порядку, за модулем 10000 (0 → 1). Сума — CHECKTOTAL/SUM «0.00», лише в чеках із сумою.
//   PREVDOCHASH — SHA-256 (hex) байтів попереднього документа сесії у windows-1251; з 3-го документа сесії
//     (1-й — «Початок офлайн сесії», 2-й — документ одразу за ним — без нього).
// Офіційний приклад ДПС: «179625192271939,20082020,142338,10,4000002411,10,cdd68bb1…» → 4758 (див. server/test).

export const OFFLINE_MAX_SESSION_MIN = 36 * 60;      // одна офлайн-сесія — не довше 36 год
export const OFFLINE_MAX_MONTH_MIN = 168 * 60;       // за календарний місяць — не більше 168 год

const TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
export function crc32(bytes) {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) crc = (crc >>> 8) ^ TABLE[(crc ^ bytes[i]) & 0xff];
  return (crc ^ 0xffffffff) >>> 0;
}

// поля — як записані в документі (дата ddmmyyyy, час hhmmss, сума «0.00»)
export function controlString({ seed, date, time, orderNum, registerNum, deskNum, sum = null, prevHash = null }) {
  const parts = [seed, date, time, orderNum, registerNum, deskNum].map(String);
  if (sum) parts.push(String(sum));
  if (prevHash) parts.push(String(prevHash));
  return parts.join(",");
}
export function controlNumber(str) {
  const crc = crc32(new TextEncoder().encode(str));
  const rev = (((crc & 0xff) << 24) | (((crc >>> 8) & 0xff) << 16) | (((crc >>> 16) & 0xff) << 8) | (crc >>> 24)) >>> 0;
  return rev % 10000 || 1;
}
export const offlineFiscalNum = (sessionId, num, control) => `${sessionId}.${num}.${control}`;
// номер у сесії, з якого документ містить PREVDOCHASH
export const needsPrevHash = (num) => Number(num) > 2;

// Фіскальний номер офлайн-документа одразу з полів заголовка
export function offlineNumber(f) {
  const prevHash = needsPrevHash(f.num) ? f.prevHash : null;
  return offlineFiscalNum(f.sessionId, f.num, controlNumber(controlString({ ...f, prevHash })));
}
