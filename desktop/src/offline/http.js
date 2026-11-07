// Запит до сервера EBox від імені людини, що увійшла у вікні програми (cookie сеансу того самого вікна), повз
// перехоплення офлайн-режиму (index.js). → {status, json, buf}; status 0 — сервер недоступний (немає інтернету, таймаут)
export const BYPASS = { bypassCustomProtocolHandlers: true };

export async function request(ses, method, url, body, timeoutMs = 20000) {
  try {
    const res = await ses.fetch(url, { ...BYPASS, method, credentials: "include", cache: "no-store", signal: AbortSignal.timeout(timeoutMs),
      headers: { "X-Requested-With": "fetch", Accept: "application/json, */*", ...(body !== undefined ? { "Content-Type": "application/json" } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined });
    const buf = Buffer.from(await res.arrayBuffer());
    const type = res.headers.get("content-type") || "";
    let json = null;
    if (type.includes("json")) { try { json = JSON.parse(buf.toString("utf8")); } catch { json = null; } }
    return { status: res.status, json, buf, type };
  } catch { return { status: 0 }; }
}
// сервер відповідає (не мережева помилка й не «шлюз недоступний»)
export const reachable = (r) => r.status > 0 && !(r.status >= 502 && r.status <= 504);
