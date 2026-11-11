// Банківські термінали ПриватБанку на цьому ПК.
// PcTerminals — налаштування програми → «Термінали»: термінали комп'ютера (як принтери): додати / змінити / видалити.
// TillTerminals — вікно каси: які з терміналів ПК використовує ця каса і який основний.
// TermForm — підключення терміналу (мережа / USB, автопошук, перевірка зв'язку, мерчант).
// TermManager — старий вигляд (термінали у вікні каси) для програми до 1.0.47; TillTerms сам обирає, що показати.
import { useCallback, useEffect, useRef, useState } from "react";
import { t } from "../lib/i18n.js";
import { deskApi, hasPcTerminals, terminalsChanged, TERMINALS_EVENT } from "../lib/desktop.js";
import { useApp } from "../app/state.jsx";
import { EmptyNote, PrefGroup, PrefRow, Segmented, Switch, TextField } from "../ui/index.js";

const say = (text, ok) => ({ text: text || "", ok });
export function Status({ s, className = "term-status" }) {
  if (!s?.text) return null;
  return <p className={className + (s.ok === true ? " is-ok" : s.ok === false ? " is-err" : "")}>{s.text}</p>;
}
const EMPTY_CFG = { name: "", driver: "auto", link: "net", host: "", port: "", com: "", baud: 115200, merchant: "" };
// «ПриватБанк · 192.168.1.50:2000» / «ПриватБанк · USB · COM5» / «Демо-термінал»
const addrOf = (x) => (x.driver === "demo" ? t("ws.term_demo") : `${x.bank ? x.bank + " · " : ""}${x.link === "usb" ? `USB · ${x.com}` : `${x.host}:${x.port}`}`);
const stateOf = (st) => (st ? (st.ok ? t("ws.online") : t("ws.term_offline")) : t("ws.term_checking"));
const Dot = ({ st }) => <span className={`dot ${st ? (st.ok ? "dot--on" : "dot--off") : "dot--none"}`}></span>;
const IconBtn = ({ icon, label, onClick, danger }) => (
  <button type="button" className={`icon-btn${danger ? " icon-btn--danger" : ""}`} title={label} aria-label={label} onClick={onClick}><span className="ms">{icon}</span></button>
);
// стан терміналів ПК: одразу й кожні 5 с, поки блок видно
function usePcStatus(count, root) {
  const [statuses, setStatuses] = useState(null);
  useEffect(() => {
    if (!count) { setStatuses([]); return undefined; }
    let alive = true;
    const load = async () => { const r = await deskApi.pc_terminal_status(); if (alive) setStatuses(r.items); };
    load();
    const id = setInterval(() => { if (root.current?.offsetParent && !document.hidden) load(); }, 5000);
    return () => { alive = false; clearInterval(id); };
  }, [count, root]);
  return statuses;
}

// Знайдений термінал — уся панель натискається
function FoundRow({ title, meta, picked, onPick }) {
  const parts = String(title || "").split(" · ").filter((p) => p && !meta.includes(p));
  return (
    <li className={`pick-row${picked ? " is-picked" : ""}`} tabIndex={0} role="button" onClick={onPick}
      onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onPick(); } }}>
      <span className="tile tile--sm"><span className="ms">contactless</span></span>
      <span className="pick-row__body"><b>{parts.join(" · ") || meta}</b><i>{meta}</i></span>
      <span className="ms pick-row__check" aria-hidden="true">check_circle</span>
    </li>
  );
}

// Форма терміналу: банк не обирають — програма перевіряє, що термінал відповідає
function TermForm({ prefix, initial, known, onSave, onCancel, title }) {
  const [c, setC] = useState(EMPTY_CFG);
  const [mode, setMode] = useState("auto");
  const [merchants, setMerchants] = useState([]);
  const [status, setStatus] = useState(say(""));
  const [scanMsg, setScanMsg] = useState(say(""));
  const [usbMsg, setUsbMsg] = useState(say(""));
  const [found, setFound] = useState(null);
  const [usbFound, setUsbFound] = useState(null);
  const [picked, setPicked] = useState(null);
  const [ports, setPorts] = useState([]);
  const [busy, setBusy] = useState("");
  const nameRef = useRef(null);
  const cRef = useRef(c);
  cRef.current = c;

  const loadPorts = async (cur) => {
    const r = await deskApi.terminal_com_ports();
    setPorts(r?.ports || []);
    if (!cur.com && r?.ports?.length === 1) setC((x) => ({ ...x, com: r.ports[0].com }));
  };
  useEffect(() => {
    const v = { ...EMPTY_CFG, ...(initial || {}) };
    v.port = initial?.port || "";
    v.baud = initial?.baud || 115200;
    v.link = initial?.link === "usb" ? "usb" : "net";
    setC(v);
    setMode(initial?.host ? "manual" : "auto");          // свій термінал з IP — одразу видно адресу
    setFound(null); setUsbFound(null); setPicked(null);
    setScanMsg(say("")); setUsbMsg(say("")); setStatus(say(""));
    setMerchants(v.merchant ? [{ id: v.merchant, name: "" }] : []);
    if (v.link === "usb") loadPorts(v);
    setTimeout(() => nameRef.current?.focus(), 30);
  }, [initial]);

  const cfg = (x = cRef.current) => ({ name: x.name.trim(), driver: x.driver, link: x.link, host: String(x.host).trim(), port: Number(x.port) || 0,
    com: String(x.com).trim(), baud: Number(x.baud) || 115200, merchant: x.merchant });
  // змінили адресу / порт вручну — банк визначиться заново під час перевірки
  const setAddr = (k) => (v) => { setC((x) => ({ ...x, [k]: v, driver: x.driver === "demo" ? "demo" : "auto" })); };
  const showMerchants = (items) => {
    setMerchants(items);
    if (items.length && !items.some((m) => m.id === cRef.current.merchant)) setC((x) => ({ ...x, merchant: items[0].id }));
  };
  const test = async (over) => {
    const cur = { ...cRef.current, ...(over || {}) };
    setStatus(say("…"));
    const res = await deskApi.terminal_test(cfg(cur));
    let next = cur;
    if (res.ok && res.driver) {                 // банк визначено сам — запам'ятовуємо його і порт
      next = { ...cur, driver: res.driver };
      if (res.port && cur.link === "net") next.port = res.port;
      if (res.baud && cur.link === "usb") next.baud = res.baud;
      setC(next);
    }
    setStatus(say(res.ok ? `${t("ws.term_ok")}${res.info ? " · " + res.info : ""}` : res.error, !!res.ok));
    if (res.ok) {
      const r = await deskApi.terminal_merchants(cfg(next));
      showMerchants(r?.ok ? r.items || [] : []);
    }
  };
  const pickFound = (it, usb, key) => {
    setPicked(key);
    const next = { ...cRef.current, driver: it.driver || "auto", link: usb ? "usb" : "net" };
    if (usb) { next.com = it.com; next.baud = it.baud; } else { next.host = it.host; next.port = it.port; }
    if (!next.name.trim()) next.name = (it.info || "").split(" · ")[0] || "";
    setC(next);
    test(next);
  };
  const run = async (key, fn) => { setBusy(key); try { return await fn(); } finally { setBusy(""); } };
  const scan = async () => {
    setScanMsg(say(t("ws.term_scanning"))); setFound(null);
    const res = await run("scan", () => deskApi.terminal_scan());
    const nets = res.networks?.length ? " " + t("ws.scan_nets", { nets: res.networks.join(", ") }) : "";
    if (!res.items?.length) { setScanMsg(say((res.error || t("ws.term_not_found")) + nets, false)); return; }
    const added = new Set(known().filter((x) => x.link !== "usb").map((x) => `${x.host}:${x.port}`));
    const fresh = res.items.filter((it) => !added.has(`${it.host}:${it.port}`));   // уже додані не показуємо
    if (!fresh.length) { setScanMsg(say(t("ws.term_all_added"))); return; }
    setScanMsg(say(t("ws.term_found_n", { n: fresh.length }), true));
    setFound(fresh);
  };
  const scanUsb = async () => {
    setUsbMsg(say(t("ws.term_scanning"))); setUsbFound(null);
    const res = await run("usb", () => deskApi.terminal_scan_usb());
    const list = (res.ports || []).map((p) => (p.desc ? `${p.com} (${p.desc})` : p.com)).join(", ") || "—";
    if (!res.items?.length) { setUsbMsg(say(res.error || t("ws.usb_none", { ports: list }), false)); return; }
    const addedCom = new Set(known().filter((x) => x.link === "usb").map((x) => String(x.com).toUpperCase()));
    const fresh = res.items.filter((it) => !addedCom.has(String(it.com).toUpperCase()));
    if (!fresh.length) { setUsbMsg(say(t("ws.term_all_added"))); return; }
    setUsbMsg(say(t("ws.term_found_n", { n: fresh.length }), true));
    setUsbFound(fresh);
  };
  const setLink = (v) => {
    setC((x) => ({ ...x, link: v }));
    if (v === "usb") loadPorts(cRef.current);
    setMerchants([]);                             // мерчанти — для конкретного підключення
  };
  const save = async () => {
    const res = await onSave(cfg());
    if (res && !res.ok) setStatus(say(res.error, false));
  };
  return (
    <div className="sub-card gap-4">
      <p className="sub-card__title">{title}</p>
      <div className="grid gap-4">
        <TextField ref={nameRef} label={t("ws.term_name")} id={`${prefix}-tname`} maxLength={40} autoComplete="off" placeholder={t("ws.term_name_ph")}
          value={c.name} onChange={(name) => setC((x) => ({ ...x, name }))} />
        <div className="field">
          <span className="field__label">{t("ws.link")}</span>
          <Segmented name={`${prefix}-link`} value={c.link} onChange={setLink} ariaLabel={t("ws.link")}
            options={[{ value: "net", icon: "wifi", label: t("ws.link_net") }, { value: "usb", icon: "usb", label: t("ws.link_usb") }]} />
          <p className="field__hint">{t("ws.link_hint")}</p>
        </div>
        {c.link === "net" ? (
          <div className="grid gap-2" role="radiogroup" aria-label={t("ws.term_host")}>
            <section className="option-box">
              <label className="option-box__head">
                <input type="radio" className="radio" name={`${prefix}-mode`} value="auto" checked={mode === "auto"} onChange={() => setMode("auto")} />
                <span className="tile tile--sm"><span className="ms">wifi_find</span></span>
                <span className="option-box__text"><b>{t("ws.auto_title")}</b><i>{t("ws.auto_radio_hint")}</i></span>
              </label>
              <div className="option-box__body">
                <button type="button" className="btn btn--block" disabled={busy === "scan"} aria-busy={busy === "scan" || undefined} onClick={scan}><span className="ms">radar</span>{t("ws.auto_btn")}</button>
                <Status s={scanMsg} />
                {found && <ul className="pick-list">{found.map((it) => (
                  <FoundRow key={`${it.host}:${it.port}`} title={it.info || it.bank || it.host} meta={`${it.host}:${it.port}`}
                    picked={picked === `${it.host}:${it.port}`} onPick={() => pickFound(it, false, `${it.host}:${it.port}`)} />))}</ul>}
              </div>
            </section>
            <section className="option-box">
              <label className="option-box__head">
                <input type="radio" className="radio" name={`${prefix}-mode`} value="manual" checked={mode === "manual"} onChange={() => setMode("manual")} />
                <span className="tile tile--sm"><span className="ms">lan</span></span>
                <span className="option-box__text"><b>{t("ws.manual_title")}</b><i>{t("ws.manual_radio_hint")}</i></span>
              </label>
              <div className="option-box__body">
                <div className="grid grid-cols-[minmax(0,1fr)_7rem] gap-3">
                  <TextField label={t("ws.term_host")} id={`${prefix}-host`} placeholder="192.168.1.50" inputMode="decimal" autoComplete="off" value={c.host} onChange={setAddr("host")} />
                  <TextField label={t("ws.term_port")} id={`${prefix}-port`} type="number" min="1" max="65535" placeholder={t("ws.term_port_auto")} value={c.port} onChange={setAddr("port")} />
                </div>
                <p className="field__hint">{t("ws.manual_hint")}</p>
                <button type="button" className="btn btn--block" onClick={() => test()}><span className="ms">network_check</span>{t("ws.term_test")}</button>
              </div>
            </section>
          </div>
        ) : (
          <section className="option-box option-box--open">
            <div className="option-box__head">
              <span className="tile tile--sm"><span className="ms">usb</span></span>
              <span className="option-box__text"><b>{t("ws.usb_title")}</b><i>{t("ws.usb_hint")}</i></span>
            </div>
            <div className="option-box__body">
              <button type="button" className="btn btn--block" disabled={busy === "usb"} aria-busy={busy === "usb" || undefined} onClick={scanUsb}><span className="ms">search</span>{t("ws.usb_scan")}</button>
              <Status s={usbMsg} />
              {usbFound && <ul className="pick-list">{usbFound.map((it) => (
                <FoundRow key={it.com} title={it.info || it.bank || it.com} meta={`${it.com}${it.desc ? " · " + it.desc : ""} · ${it.baud}`}
                  picked={picked === it.com} onPick={() => pickFound(it, true, it.com)} />))}</ul>}
              <div className="grid grid-cols-[minmax(0,1fr)_7rem] gap-3">
                <TextField label={t("ws.usb_port")} id={`${prefix}-com`} placeholder="COM5" autoComplete="off" value={c.com} onChange={setAddr("com")}
                  suggest={ports.map((p) => ({ value: p.com, label: p.desc ? `${p.com} — ${p.desc}` : p.com }))} />
                <TextField label={t("ws.usb_baud")} id={`${prefix}-baud`} type="number" value={c.baud} onChange={setAddr("baud")} suggest={["115200", "9600"]} />
              </div>
              <button type="button" className="btn btn--block" onClick={() => test()}><span className="ms">network_check</span>{t("ws.term_test")}</button>
            </div>
          </section>
        )}
        {merchants.length > 0 && (
          <div className="field">
            <span className="field__label">{t("ws.merchant")}</span>
            <div className="pick-list" role="radiogroup">
              {merchants.length === 1 ? (
                <p className="field__hint">{t("ws.merchant_single", { name: merchants[0].name ? `${merchants[0].name} (${merchants[0].id})` : merchants[0].id })}</p>
              ) : merchants.map((m) => (
                <label key={m.id} className="pick-row">
                  <input type="radio" className="sr-only" name={`${prefix}-merchant`} value={m.id} checked={c.merchant === m.id} onChange={() => setC((x) => ({ ...x, merchant: m.id }))} />
                  <span className="tile tile--sm"><span className="ms">storefront</span></span>
                  <span className="pick-row__body"><b>{m.name ? `${m.name} · ${m.id}` : m.id}</b></span><span className="ms pick-row__check">check_circle</span>
                </label>
              ))}
            </div>
            <p className="field__hint">{t("ws.merchant_hint")}</p>
          </div>
        )}
        <Status s={status} />
      </div>
      <div className="flex justify-end gap-3">
        <button type="button" className="btn btn--text" onClick={onCancel}>{t("ws.cancel")}</button>
        <button type="button" className="btn btn--primary" onClick={save}><span className="ms">save</span>{t("ws.term_save")}</button>
      </div>
    </div>
  );
}

// Старий вигляд (програма до 1.0.47): термінали каси цього ПК — список, додати / змінити / видалити, «зробити основним».
// Зберігає одразу в програмі; onChange — повідомити сайт (стан для власника) і кошик.
export function TermManager({ prefix, storeId, onChange, autoAdd }) {
  const { confirm, closeConfirm } = useApp();
  const [items, setItems] = useState([]);
  const [statuses, setStatuses] = useState(null);
  const [edit, setEdit] = useState(null);      // null — закрито; {term} — змінюємо; {term:null} — новий
  const lastSt = useRef("");
  const root = useRef(null);
  const reload = useCallback(async () => {
    const r = await deskApi.terminals(storeId);
    setItems(r.items); setStatuses(null);
    if (r.items.length) setStatuses((await deskApi.terminal_status(storeId)).items);   // перевірка зв'язку — після показу
  }, [storeId]);
  useEffect(() => { setEdit(autoAdd ? { term: null } : null); reload(); }, [reload, autoAdd]);
  // поки вікно відкрите — стан терміналів оновлюється сам
  useEffect(() => {
    const id = setInterval(async () => {
      if (!items.length || !root.current?.offsetParent || document.hidden) return;
      const st = (await deskApi.terminal_status(storeId)).items;
      const sig = JSON.stringify(st.map((x) => [x.id, x.ok]));
      if (sig !== lastSt.current) { lastSt.current = sig; setItems((await deskApi.terminals(storeId)).items); setStatuses(st); }
    }, 5000);
    return () => clearInterval(id);
  }, [items.length, storeId]);
  const editingId = edit?.term?.id ?? null;
  const known = () => items.filter((x) => x.driver !== "demo" && x.id !== editingId);
  const save = async (cfg) => {
    const res = await deskApi.terminal_save(storeId, { ...cfg, id: editingId });
    if (!res.ok) return res;
    setEdit(null);
    await reload();
    onChange?.();
    return res;
  };
  return (
    <div className="grid gap-3" ref={root}>
      <ul className="pick-list">
        {items.map((x) => {
          const st = statuses?.find((s) => s.id === x.id);
          const addr = x.driver === "demo" ? t("ws.term_demo") : `${x.bank ? x.bank + " · " : ""}${x.link === "usb" ? `USB · ${x.com}` : `${x.host}:${x.port}`}`;
          return (
            <li key={x.id} className={`list-row${x.default ? " is-current" : ""}`}>
              <span className="tile"><span className="ms">contactless</span></span>
              <div className="list-row__body">
                <p className="list-row__title"><span>{x.name}</span>{x.default && <span className="chip chip--accent">{t("ws.term_default")}</span>}</p>
                <p className="list-row__meta"><span className={`dot ${st ? (st.ok ? "dot--on" : "dot--off") : "dot--none"}`}></span>
                  <span>{addr} · {st ? (st.ok ? t("ws.online") : t("ws.term_offline")) : t("ws.term_checking")}</span></p>
              </div>
              <div className="list-row__actions">
                {!x.default && <IconBtn icon="star" label={t("ws.term_make_default")} onClick={async () => { setItems((await deskApi.terminal_set_default(storeId, x.id)).items); onChange?.(); }} />}
                <IconBtn icon="edit" label={t("ws.term_edit")} onClick={() => setEdit({ term: x })} />
                <IconBtn icon="delete" danger label={t("ws.term_delete")} onClick={() => confirm({
                  title: x.name, text: t("ws.term_delete_confirm", { name: x.name }), okLabel: t("ws.term_delete"),
                  onOk: async () => { closeConfirm(); setItems((await deskApi.terminal_remove(storeId, x.id)).items); onChange?.(); },
                })} />
              </div>
            </li>
          );
        })}
      </ul>
      {!items.length && <EmptyNote box>{t("ws.terminal_none")}</EmptyNote>}
      {edit ? (
        <TermForm prefix={prefix} initial={edit.term} known={known} title={edit.term ? edit.term.name : t("ws.term_add")} onSave={save} onCancel={() => setEdit(null)} />
      ) : (
        <button type="button" className="btn w-fit" onClick={() => setEdit({ term: null })}><span className="ms">add</span>{t("ws.term_add")}</button>
      )}
    </div>
  );
}

// Блок «Цей комп'ютер»: програма, версія, назва ПК

// Налаштування програми → «Термінали»: термінали цього комп'ютера. Каси на ньому лише обирають з цього списку.
export function PcTerminals() {
  const { confirm, closeConfirm } = useApp();
  const [items, setItems] = useState(null);
  const [edit, setEdit] = useState(null);      // null — закрито; {term} — змінюємо; {term:null} — новий
  const root = useRef(null);
  const reload = useCallback(async () => { setItems((await deskApi.pc_terminals()).items); }, []);
  useEffect(() => { reload(); }, [reload]);
  const statuses = usePcStatus(items?.length || 0, root);
  const editingId = edit?.term?.id ?? null;
  const known = () => (items || []).filter((x) => x.driver !== "demo" && x.id !== editingId);
  const changed = async () => { await reload(); terminalsChanged(); };
  const save = async (cfg) => {
    const res = await deskApi.pc_terminal_save({ ...cfg, id: editingId });
    if (!res.ok) return res;
    setEdit(null);
    await changed();
    return res;
  };
  if (!items) return null;
  return (
    <div className="grid gap-3" ref={root}>
      <PrefGroup sub="terminals" title={t("pt.title")} hint={t("pt.hint")}>
        {items.map((x) => {
          const st = statuses?.find((s) => s.id === x.id);
          const used = x.used_by?.length ? t("pt.used", { list: x.used_by.map((u) => (u.store_name ? `${u.till} (${u.store_name})` : u.till)).join(", ") }) : t("pt.unused");
          return (
            <PrefRow key={x.id} icon="contactless" title={x.name}
              sub={<span className="term-meta"><Dot st={st} /><span>{addrOf(x)} · {stateOf(st)} · {used}</span></span>}>
              <span className="flex gap-1">
                <IconBtn icon="edit" label={t("ws.term_edit")} onClick={() => setEdit({ term: x })} />
                <IconBtn icon="delete" danger label={t("ws.term_delete")} onClick={() => confirm({
                  title: x.name, text: t("pt.delete_confirm", { name: x.name }), okLabel: t("ws.term_delete"),
                  onOk: async () => { closeConfirm(); await deskApi.pc_terminal_remove(x.id); if (editingId === x.id) setEdit(null); await changed(); },
                })} />
              </span>
            </PrefRow>
          );
        })}
        {!items.length && <PrefRow icon="info" title={t("pt.none")} sub={t("pt.none_hint")} />}
      </PrefGroup>
      {edit ? (
        <TermForm prefix="pc" initial={edit.term} known={known} title={edit.term ? edit.term.name : t("ws.term_add")} onSave={save} onCancel={() => setEdit(null)} />
      ) : (
        <button type="button" className="btn btn--primary w-fit" onClick={() => setEdit({ term: null })}><span className="ms">add</span>{t("ws.term_add")}</button>
      )}
    </div>
  );
}

// Вікно каси: які термінали цього ПК використовує каса (перемикач) і який основний (★ — на нього йде оплата з кошика).
// Додають і змінюють термінали в налаштуваннях програми — onManage відкриває їх.
export function TillTerminals({ storeId, onChange, onManage }) {
  const [data, setData] = useState(null);
  const root = useRef(null);
  const reload = useCallback(async () => setData(await deskApi.till_terminals(storeId)), [storeId]);
  useEffect(() => {
    reload();
    window.addEventListener(TERMINALS_EVENT, reload);
    return () => window.removeEventListener(TERMINALS_EVENT, reload);
  }, [reload]);
  const statuses = usePcStatus(data?.items.length || 0, root);
  if (!data) return null;
  const on = data.items.filter((x) => x.on).map((x) => x.id);
  const set = async (ids, def) => {
    const r = await deskApi.till_terminals_set(storeId, ids, def);
    if (r.ok) setData(r);
    onChange?.();
  };
  return (
    <div className="grid gap-3" ref={root}>
      {data.items.length ? (
        <ul className="pick-list">
          {data.items.map((x) => {
            const st = statuses?.find((s) => s.id === x.id);
            return (
              <li key={x.id} className={`list-row${x.default ? " is-current" : ""}`}>
                <span className="tile"><span className="ms">contactless</span></span>
                <div className="list-row__body">
                  <p className="list-row__title"><span>{x.name}</span>{x.default && <span className="chip chip--accent">{t("ws.term_default")}</span>}</p>
                  <p className="list-row__meta"><Dot st={st} /><span>{addrOf(x)} · {stateOf(st)}</span></p>
                </div>
                <div className="list-row__actions">
                  {x.on && !x.default && <IconBtn icon="star" label={t("ws.term_make_default")} onClick={() => set(on, x.id)} />}
                  <Switch checked={x.on} aria-label={t("pt.use")} title={t("pt.use")}
                    onChange={(v) => set(v ? [...on, x.id] : on.filter((id) => id !== x.id), data.default)} />
                </div>
              </li>
            );
          })}
        </ul>
      ) : (
        <div className="pref-list">
          <PrefRow icon="contactless" title={t("pt.none_title")} sub={t("pt.none_sub")} onClick={onManage} />
        </div>
      )}
      {data.items.length > 0 && <p className="field__hint">{on.length ? t("pt.till_hint") : t("pt.till_off")}</p>}
      {data.items.length > 0 && <button type="button" className="btn w-fit" onClick={onManage}><span className="ms">settings</span>{t("pt.manage")}</button>}
    </div>
  );
}

// Вікно каси: нова програма — вибір з терміналів ПК, стара — додавання терміналів прямо тут
export function TillTerms({ prefix, storeId, onChange, autoAdd, onManage }) {
  const [pc, setPc] = useState(undefined);
  useEffect(() => { hasPcTerminals().then(setPc); }, []);
  if (pc === undefined) return null;
  return pc ? <TillTerminals storeId={storeId} onChange={onChange} onManage={onManage} />
    : <TermManager prefix={prefix} storeId={storeId} onChange={onChange} autoAdd={autoAdd} />;
}
