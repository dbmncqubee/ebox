// Спільний незавершений документ «Запасів» на сайті (сервер — routes/stores/stockDrafts.js).
// Кожна дія (скан, кількість, ціна, шапка) — операція з uid: одразу видно на екрані (поверх останнього стану сервера),
// зберігається на цьому пристрої й відправляється на сервер. Немає зв'язку — операції чекають (і переживуть закриття
// вкладки), а документ показує останній відомий стан; зв'язок повернувся — відправляються пачкою з позначкою «без
// зв'язку», і сервер зливає їх із тим, що за цей час зробили інші (розбіжності — лише з вибором людини).
// У програмі для ПК без зв'язку операції приймає сама програма (desktop/src/offline/drafts.js) — для сайту це «є зв'язок».
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../../lib/api.js";
import { local } from "../../lib/storage.js";
import { useReconnect } from "../../lib/net.js";
import { emptyState, withPending } from "@shared/stockDraft.js";

export const newUid = () => (globalThis.crypto?.randomUUID ? crypto.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`);
// пристрій (браузер / програма для ПК): дії одного пристрою між собою не конфліктують
export function deviceId() {
  let id = local.get("ebox:device");
  if (!id) { id = newUid(); local.set("ebox:device", id); }
  return id;
}
const pendKey = (storeId, uid) => `ebox:draft-pending:${storeId}:${uid}`;
const readPend = (storeId, uid) => { const p = local.json(pendKey(storeId, uid), null); return p && Array.isArray(p.ops) ? p : { ops: [], base: null, failed: false }; };
const savePend = (storeId, uid, p) => local.set(pendKey(storeId, uid), p.ops.length ? JSON.stringify(p) : null);
// не дійшло до сервера (немає мережі, сервер не відповідає) — операції чекають, а не губляться
const notSent = (r) => r.network || r.status === 0 || (r.status >= 502 && r.status <= 504);

export function useDraft({ storeId, kind, uid, open, tick, head0, onMoved, onError }) {
  const [server, setServer] = useState(null);          // останній відомий стан сервера (або null — документа ще немає)
  const [pend, setPend] = useState({ ops: [], base: null, failed: false });
  const [offline, setOffline] = useState(false);
  const [known, setKnown] = useState({});             // дані товарів, доданих на цьому пристрої (ще не повернулись від сервера)
  const ref = useRef({});
  ref.current = { storeId, kind, uid, server, pend, head0, onMoved, onError };
  const sending = useRef(null);                       // uid операцій, що зараз летять на сервер
  const timer = useRef(null);
  const src = useMemo(deviceId, []);

  const latest = useRef(null);                        // найсвіжіший стан сервера одразу (не чекаючи перемальовки)
  const takeServer = useCallback((d) => {
    if (!d) return;
    const s = latest.current;
    if (s && s.uid === d.uid && d.version < s.version) return;
    latest.current = d;
    setServer(d);
  }, []);
  const setP = (p) => { const { storeId: s, uid: u } = ref.current; savePend(s, u, p); ref.current.pend = p; setPend(p); };

  const load = useCallback(async () => {
    const { storeId: s, uid: u } = ref.current;
    if (!u) return;
    const r = await api.get(`/api/stores/${s}/stock/drafts/${u}`);
    if (u !== ref.current.uid) return;
    if (r.ok) { takeServer(r.draft); setOffline(false); }
    else if (r.missing) { latest.current = null; setServer(null); }
    else if (notSent(r)) setOffline(true);
  }, [takeServer]);

  const flush = useCallback(async () => {
    const { storeId: s, kind: k, uid: u, pend: p, head0: h } = ref.current;
    if (sending.current || !u || !p.ops.length) return;
    const batch = p.ops.slice(0, 2000);
    sending.current = new Set(batch.map((o) => o.uid));
    const r = await api.post(`/api/stores/${s}/stock/drafts/${u}/ops`,
      { kind: k, head: h, src, base: p.base ?? latest.current?.version ?? 0, offline: !!p.failed, ops: batch });
    sending.current = null;
    if (u !== ref.current.uid) return;
    const cur = ref.current.pend;
    if (notSent(r)) { setP({ ...cur, failed: true }); setOffline(true); return; }
    const rest = cur.ops.filter((o) => !batch.some((b) => b.uid === o.uid));
    if (r.ok && r.moved && r.draft) {
      // документ тим часом провели чи видалили — наші дії стали документом-продовженням: далі працюємо в ньому
      savePend(s, u, { ops: [] });
      savePend(s, r.draft.uid, { ops: rest, base: r.draft.version, failed: false });
      ref.current.onMoved?.(r.draft.uid);
      return;
    }
    if (r.ok) {
      takeServer(r.draft);
      setOffline(false);
      setP({ ops: rest, base: rest.length ? r.draft?.version ?? null : null, failed: false });
    } else {
      // сервер відмовив (немає права, документ іншого магазину) — повтор не допоможе
      setP({ ops: rest, base: rest.length ? cur.base : null, failed: cur.failed });
      ref.current.onError?.(r.error);
    }
    if (rest.length) flush();
  }, [src, takeServer]);

  // відкрили документ (або перейшли до продовження) — його збережені операції й свіжий стан
  useEffect(() => {
    clearTimeout(timer.current);
    if (!open || !uid) return;
    const p = readPend(storeId, uid);
    ref.current.pend = p;
    setPend(p); setServer(null); setKnown({}); setOffline(false);
    latest.current = null;
    load().then(() => flush());
  }, [open, uid, storeId]); // eslint-disable-line
  useEffect(() => { if (open && tick) load(); }, [tick]); // eslint-disable-line
  useReconnect(() => { if (ref.current.uid && open) flush().then(load); });
  // запасний шлях: раз на 10 с повторити те, що не дійшло
  useEffect(() => {
    if (!open) return undefined;
    const id = setInterval(() => { if (ref.current.pend.ops.length && !sending.current) flush(); }, 10000);
    return () => clearInterval(id);
  }, [open, flush]);

  // дія людини: одна чи кілька операцій. Кількість, яку вписують по цифрі, і шапка — одна операція (поки не відправлена)
  const act = useCallback((ops, items) => {
    if (items) setKnown((k) => ({ ...k, ...Object.fromEntries(items.map((p) => [p.id, p])) }));
    const p = ref.current.pend;
    let list = [...p.ops];
    for (const o of ops) {
      const last = list[list.length - 1];
      const free = last && !sending.current?.has(last.uid);
      if (free && o.type === "set" && last.type === "set" && last.id === o.id) { list[list.length - 1] = { ...last, qty: o.qty }; continue; }
      if (free && o.type === "head" && last.type === "head") { list[list.length - 1] = { ...last, head: { ...last.head, ...o.head } }; continue; }
      list.push({ uid: newUid(), ...o });
    }
    setP({ ops: list, base: p.ops.length ? p.base : latest.current?.version ?? 0, failed: p.failed });
    clearTimeout(timer.current);
    timer.current = setTimeout(flush, 250);
  }, [flush]);

  // усе надіслано? (перед «Провести»): чекаємо, поки черга спорожніє, не довше 8 с
  const settle = useCallback(async () => {
    clearTimeout(timer.current);
    for (let i = 0; i < 40; i++) {
      if (!ref.current.pend.ops.length && !sending.current) return true;
      if (!sending.current) await flush();
      else await new Promise((r) => setTimeout(r, 200));
      if (ref.current.pend.failed && !sending.current) return false;
    }
    return !ref.current.pend.ops.length;
  }, [flush]);

  const view = useMemo(() => withPending(server?.state || emptyState(head0 || {}), pend.ops, ""), [server, pend, head0]);
  const items = useMemo(() => ({ ...known, ...(server?.items || {}) }), [known, server]);
  const version = () => latest.current?.version ?? null;
  return { server, view, items, pending: pend.ops.length, offline, act, settle, load, takeServer, version, src };
}
