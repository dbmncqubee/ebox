// «Замовлення»: замовлення з майданчиків (Prom…) — магазину або всієї мережі. Нові надходять самі (сервер перевіряє щохвилини).
// Вікно замовлення: покупець, доставка, товари (і чи вистачає їх у магазині), історія; дії — прийняти, відправити (ТТН),
// виконано, скасувати з причиною, передати іншому магазину, повернути товар на склад.
import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { openPlaceSettings } from "../../app/PlaceSettings.jsx";
import { api } from "../../lib/api.js";
import { t } from "../../lib/i18n.js";
import { money, phoneIntl } from "../../lib/format.js";
import { useApp } from "../../app/state.jsx";
import { useTitle } from "../../app/Layout.jsx";
import { Toolbar, useStore } from "../../app/StoreLayout.jsx";
import { Modal, SearchInput, Segmented, Select, SelectField, TextField } from "../../ui/index.js";
import { DataTable, ItemCell } from "../../ui/DataTable.jsx";
import { useReconnect } from "../../lib/net.js";
import { NpSection, NpStage, ttnForm } from "./NpOrder.jsx";
import { BrandMark } from "../../components/BrandMark.jsx";

const FILTERS = [["open", "inbox"], ["shipped", "local_shipping"], ["done", "task_alt"], ["canceled", "cancel"], ["all", "list"]];
const TONE = { new: "chip--accent", accepted: "chip--blue", shipped: "chip--amber", done: "chip--green", canceled: "chip" };
const REFRESH_MS = 60000;

const StatusChip = ({ status }) => <span className={`chip ${TONE[status] || ""}`}>{t("ord.st." + status)}</span>;

// Колонки списку замовлень. Тісніше — магазин, товари й покупець переходять під номер замовлення, доставка — під статус
const orderColumns = (net) => [
  { key: "order", head: t("ord.col_order"), w: "minmax(0, 1.2fr)", render: (o) => (
    <span className="ord-src"><BrandMark kind={o.source} sm /><span><span className="dt-strong">{o.title}</span><span className="dt-sub nums">{o.created}</span></span></span>) },
  { key: "customer", head: t("ord.col_customer"), w: "minmax(0, 1fr)", hide: 44, into: "order",
    render: (o) => <><span className="dt-name">{o.customer.name || "—"}</span><span className="dt-sub nums">{phoneIntl(o.customer.phone)}</span></>,
    under: (o) => <span>{o.customer.name || "—"} · <span className="nums">{phoneIntl(o.customer.phone)}</span></span> },
  { key: "items", head: t("ord.col_items"), w: "minmax(0, 1.4fr)", hide: 56, into: "order",
    render: (o) => <><span className="dt-name" title={o.summary}>{o.summary || "—"}</span>{o.positions > 1 && <span className="dt-sub">{t("ord.positions", { n: o.positions })}</span>}</>,
    under: (o) => <span className="truncate" title={o.summary}>{o.summary || "—"}</span> },
  { key: "total", head: t("ord.col_total"), w: "7rem", end: true, render: (o) => <span className="dt-strong">{money(o.total)}</span> },
  { key: "delivery", head: t("ord.col_delivery"), w: "minmax(0, 1fr)", hide: 50, into: "status", render: (o) => <>
    {o.delivery.name || "—"}{o.delivery.ttn && <span className="dt-sub nums">{t("ord.ttn_short", { ttn: o.delivery.ttn })}</span>}
    {(o.delivery.np_stage || o.delivery.np_error) && <span className="ord-np">{o.delivery.np_error && !o.delivery.ttn
      ? <span className="chip chip--red" title={t("np.auto_failed_short")}>{t("np.ttn_error")}</span> : <NpStage stage={o.delivery.np_stage} text={o.delivery.np_status} />}</span>}
  </> },
  ...(net ? [{ key: "store", head: t("ord.col_store"), w: "9rem", hide: 64, into: "order",
    render: (o) => o.store_name || <span className="chip chip--red">{t("ord.no_store")}</span> }] : []),
  { key: "status", head: t("ord.col_status"), w: "9.5rem", render: (o) => (
    <div className="ord-chips"><StatusChip status={o.status} />{o.short && <span className="chip chip--red" title={t("ord.short_hint")}>{t("ord.short")}</span>}</div>) },
];

export default function Orders() {
  const { ctx, storeId, reload } = useStore();
  const { toast } = useApp();
  const [params, setParams] = useSearchParams();
  const filter = FILTERS.some(([k]) => k === params.get("st")) ? params.get("st") : "open";
  const scope = params.get("scope") === "network" ? "network" : "store";
  const [q, setQ] = useState("");
  const [data, setData] = useState(null);
  const [open, setOpen] = useState(null);
  const [syncing, setSyncing] = useState(false);
  const [tick, setTick] = useState(0);              // росте, коли змінились дані: відкрите вікно замовлення перечитує своє
  const seq = useRef(0);
  useTitle(t("ord.title"), ctx.store.name);

  const load = async () => {
    const my = ++seq.current;
    const d = await api.get(api.url(`/api/stores/${storeId}/orders`, { status: filter, scope, q }));
    if (my !== seq.current) return;
    if (d.ok) setData(d); else toast(d.error, "error");
  };
  useEffect(() => { const id = setTimeout(load, q ? 250 : 0); return () => clearTimeout(id); }, [storeId, filter, scope, q]); // eslint-disable-line
  useReconnect(load);
  // нові замовлення й зміни (скасування на сайті тощо) з'являються самі: сервер відповідає на «довгий» запит одразу після зміни;
  // прихована вкладка не запитує, а повернулись на неї — побачить усе, що змінилось. Раз на хвилину — запасний шлях
  const refresh = useRef(null);
  refresh.current = () => { load(); reload(); setTick((n) => n + 1); };
  useEffect(() => {
    const stop = new AbortController();
    const pause = (ms) => new Promise((r) => setTimeout(r, ms));
    (async () => {
      let since = "";
      while (!stop.signal.aborted) {
        if (document.hidden) { await pause(2000); continue; }
        let d;
        try { d = await api.get(api.url(`/api/stores/${storeId}/orders-changes`, { since }), { signal: stop.signal }); } catch { return; }
        if (stop.signal.aborted) return;
        if (!d.ok) { await pause(5000); continue; }
        if (since && d.version !== since) refresh.current();
        since = d.version;
      }
    })();
    return () => stop.abort();
  }, [storeId]);
  useEffect(() => {
    const id = setInterval(() => { if (!document.hidden) refresh.current(); }, REFRESH_MS);
    return () => clearInterval(id);
  }, [storeId, filter, scope, q]);
  const setParam = (k, v, def) => { const n = new URLSearchParams(params); if (v === def) n.delete(k); else n.set(k, v); setParams(n); };
  const syncNow = async () => {
    setSyncing(true);
    const d = await api.post(`/api/stores/${storeId}/orders-sync`);
    setSyncing(false);
    toast(d.error || d.message, d.error ? "error" : "success");
    load(); reload();
  };

  const net = scope === "network";
  const count = (k) => (k === "open" ? data?.open : k === "all" ? Object.values(data?.counts || {}).reduce((a, b) => a + b, 0) : data?.counts?.[k]) || 0;
  const broken = (data?.channels || []).filter((c) => c.enabled && c.error);
  // є звідки брати замовлення: майданчик, ключ API (свій сайт) або вже є замовлення. Ні — лише пояснення, без пошуку й вкладок
  const connected = !!data && (data.channels.length > 0 || data.has_api || count("all") > 0);
  return (
    <>
      {/* шапка є завжди (на телефоні — назва розділу); пошук і перемикачі — коли є звідки брати замовлення */}
      <Toolbar title={t("ord.title")} sub={ctx.store.name}>
        {(connected || data?.is_chain) && <div className="page-toolbar">
          {connected && <SearchInput value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("ord.search_ph")} />}
          <div className="toolbar__end">
            {data?.is_chain && (
              <Segmented name="ord-scope" value={scope} onChange={(v) => setParam("scope", v, "store")} ariaLabel={t("ord.scope")}
                options={[{ value: "store", icon: "store", label: t("ord.scope_store") }, { value: "network", icon: "hub", label: t("ord.scope_network") }]} />
            )}
            {!!data?.channels.length && (
              <button type="button" className="icon-btn" disabled={syncing} onClick={syncNow} title={t("ord.sync_hint")} aria-label={t("ord.sync")}>
                <span className={`ms${syncing ? " is-spinning" : ""}`}>sync</span></button>
            )}
          </div>
        </div>}
      </Toolbar>
      <div className="page-scroll">
        {connected && (
          <Segmented name="ord-filter" value={filter} onChange={(v) => setParam("st", v, "open")} ariaLabel={t("ord.title")} className="ord-filter"
            options={FILTERS.map(([k, ic]) => ({ value: k, icon: ic, title: t("ord.f." + k),
              label: <>{t("ord.f." + k)}{!!count(k) && ["open", "shipped"].includes(k) && <i className="seg-count">{count(k)}</i>}</> }))} />
        )}
        {broken.map((c) => (
          <div key={c.id} className="alert"><span className="ms">sync_problem</span>
            <div>{t("ord.channel_error", { name: c.name })} {c.error}
              {data.is_owner && <> <button type="button" className="btn btn--text btn--sm" onClick={() => openPlaceSettings({ store: storeId, tab: "online" })}>{t("ord.open_settings")}</button></>}</div>
          </div>
        ))}
        {data && !connected ? (
          // ще нічого не підключено: заголовок і три плитки в ряд — Prom, Rozetka, власний сайт (API); кожна веде одразу куди треба
          <section className="ord-start">
            <span className="empty__icon ms">add_shopping_cart</span>
            <h2 className="empty__title">{t("ord.no_channels")}</h2>
            <p className="empty__text">{t(data.is_owner ? "ord.no_channels_owner" : "ord.no_channels_staff")}</p>
            <div className="ord-start__grid">
              {[["prom", "online", "ch.prom_title", "ch.prom_about"], ["rozetka", "online", "ch.rozetka_title", "ch.rozetka_about"], ["site", "api", "ord.site_title", "ord.site_about"]].map(([kind, tab, title, about]) => (
                <div key={kind} className="ord-start__card">
                  <BrandMark kind={kind} />
                  <b>{t(title)}</b>
                  <p>{t(about)}</p>
                  {data.is_owner && (
                    <button type="button" className={`btn${kind === "site" ? "" : " btn--primary"}`} data-connect-api={kind === "site" ? "" : undefined}
                      onClick={() => openPlaceSettings({ store: storeId, tab })}>
                      <span className="ms">{kind === "site" ? "api" : "add_link"}</span>{t("ord.connect")}</button>
                  )}
                </div>
              ))}
            </div>
          </section>
        ) : data && (
          <DataTable label={t("ord.title")} rows={data.orders} onOpen={(o) => setOpen(o.id)} rowProps={(o) => ({ "data-order": o.id })}
            columns={orderColumns(net)} empty={{ icon: "inbox", text: t(q ? "search.nothing" : "ord.empty_" + filter) }} />
        )}
      </div>
      <OrderModal id={open} storeId={storeId} tick={tick} onClose={() => setOpen(null)} onChanged={() => { load(); reload(); }} />
    </>
  );
}

const dayText = (iso) => iso.split("-").reverse().join(".");
// Термін повернення (14 днів від отримання): ще можна — зеленим, минув — приглушено
function ReturnTerm({ until }) {
  const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Kyiv" }).format(new Date());
  return until >= today
    ? <span className="ord-history__bonus" data-return-term>{t("ord.return_until", { date: dayText(until) })}</span>
    : <span className="fg-muted" data-return-term>{t("ord.return_over", { date: dayText(until) })}</span>;
}

// Запис історії: ПІБ покупця й сума бонусів — кольором (у решті подій {name} — не людина, а назва стану)
const PERSON_EVENTS = ["client_added", "bonus", "bonus_spent"];
function EventText({ kind, params = {} }) {
  return String(t("ord.ev." + kind)).split(/([+−]?\{\w+\})/).map((part, i) => {
    const m = /^([+−]?)\{(\w+)\}$/.exec(part);
    if (!m) return part;
    const text = m[1] + (params[m[2]] ?? "");
    if (m[2] === "name" && PERSON_EVENTS.includes(kind)) return <span key={i} className="ord-history__person">{text}</span>;
    if (m[2] === "amount" && kind.startsWith("bonus")) return <span key={i} className="ord-history__bonus nums">{text}</span>;
    return text;
  });
}

// ---------- Вікно замовлення ----------
const CARRIER_OF = { nova_poshta: "nova_poshta", meest: "meest" };
// доставка Новою поштою: так позначив майданчик або так названо спосіб доставки
const isNp = (o) => o.delivery.provider === "nova_poshta" || (!o.delivery.provider && /нов[аіоую]\s*пошт|nova\s*poshta/i.test(o.delivery.name || ""));

function OrderModal({ id, storeId, tick, onClose, onChanged }) {
  const { toast, withBusy } = useApp();
  const [d, setD] = useState(null);
  const [mode, setMode] = useState(null);           // ship | cancel
  const [form, setForm] = useState({});
  const load = async () => {
    const r = await api.get(`/api/stores/${storeId}/orders/${id}`);
    if (r.ok) setD(r); else { toast(r.error, "error"); onClose(); }
  };
  useEffect(() => { if (id) { setD(null); setMode(null); load(); } }, [id]); // eslint-disable-line
  // дані змінились, поки вікно відкрите: тихо перечитуємо; форма (скасування, відправлення) лишається як є
  useEffect(() => {
    if (!id || !tick) return;
    api.get(`/api/stores/${storeId}/orders/${id}`).then((r) => { if (r.ok) setD(r); });
  }, [tick]); // eslint-disable-line
  const o = d?.order;
  const act = async (action, body = {}) => {
    const r = await withBusy(() => api.post(`/api/stores/${storeId}/orders/${id}/${action}`, body));
    if (!r.ok) { toast(r.error, "error"); return; }
    toast(r.message, "success");
    setMode(null);
    load(); onChanged?.();
  };
  const startShip = () => { setForm({ ttn: o.delivery.ttn || "", carrier: CARRIER_OF[o.delivery.provider] || (o.delivery.ttn ? "nova_poshta" : "") }); setMode("ship"); };
  const np = d?.np;
  const npReady = !!(np?.enabled && np.can_create && np.sender_ready);
  // Нове замовлення з доставкою Новою поштою приймають лише так: працівник вказує параметри посилки — і замовлення приймається,
  // а ТТН створюється одразу (POST np/ttn). Без Нової пошти — просто «Прийняти».
  const npAccept = npReady && o?.status === "new" && isNp(o);
  const startTtn = () => { setForm(ttnForm(np)); setMode("ttn"); };
  const createTtn = async () => {
    const r = await withBusy(() => api.post(`/api/stores/${storeId}/orders/${id}/np/ttn`, form));
    if (!r.ok) { toast(r.error, "error"); return; }
    toast(r.message, "success");
    setMode(null);
    load(); onChanged?.();
  };
  const startCancel = () => { setForm({ reason: o.short ? "not_available" : "buyers_request", text: "" }); setMode("cancel"); };
  const set = (k) => (v) => setForm((f) => ({ ...f, [k]: v }));
  const a = o?.actions || {};
  // головна (зелена) — наступна дія: нове → прийняти, прийняте → ТТН Нової пошти (або «Відправити»), відправлене → виконано
  const next = o?.status === "new" ? "accept" : o?.status === "accepted" ? (npReady ? "ttn" : "ship") : "complete";
  const btn = (k) => `btn${k === next ? " btn--primary" : ""}`;
  const footer = o && (mode ? (
    <>
      {mode === "cancel" && <button type="button" className="btn btn--danger" onClick={() => act("cancel", form)}><span className="ms">cancel</span>{t("ord.cancel_do")}</button>}
      <button type="button" className="btn" onClick={() => setMode(null)}>{t("btn.back")}</button>
      {mode === "ship" && <button type="button" className="btn btn--primary" onClick={() => act("ship", form)}><span className="ms">local_shipping</span>{t("ord.ship_do")}</button>}
      {mode === "ttn" && <button type="button" className="btn btn--primary" data-ttn-create onClick={createTtn}>
        <span className="ms">{o.status === "new" ? "assignment_turned_in" : "add_box"}</span>{t(o.status === "new" ? "np.accept_create" : "np.create_do")}</button>}
    </>
  ) : (
    <>
      {a.cancel && <button type="button" className="btn btn--danger" onClick={startCancel}><span className="ms">cancel</span>{t("ord.cancel")}</button>}
      {a.return && <button type="button" className="btn" onClick={() => act("return")}><span className="ms">assignment_return</span>{t("ord.return")}</button>}
      {a.complete && <button type="button" className={btn("complete")} onClick={() => act("complete")}><span className="ms">task_alt</span>{t("ord.complete")}</button>}
      {npReady && !npAccept && <button type="button" className={btn("ttn")} onClick={startTtn}><span className="ms">package_2</span>{t("np.create_ttn")}</button>}
      {a.ship && <button type="button" className={btn("ship")} onClick={startShip}><span className="ms">local_shipping</span>{t("ord.ship")}</button>}
      {a.accept && <button type="button" className={btn("accept")} data-accept onClick={() => (npAccept ? startTtn() : act("accept"))}><span className="ms">assignment_turned_in</span>{t("ord.accept")}</button>}
    </>
  ));
  const meta = o ? [
    ["person", t("ord.customer"), <>{o.customer.name || "—"}{o.customer.phone && <><br /><a className="link" href={`tel:${phoneIntl(o.customer.phone).replace(/\s+/g, "")}`}>{phoneIntl(o.customer.phone)}</a></>}
      {o.customer.email && <><br /><span className="fg-muted">{o.customer.email}</span></>}</>],
    ["local_shipping", t("ord.delivery"), <>{o.delivery.name || "—"}{o.delivery.address && <><br /><span className="fg-muted">{o.delivery.address}</span></>}
      {o.delivery.ttn && <><br />{t("ord.ttn_short", { ttn: o.delivery.ttn })}</>}{o.delivery.status && <><br /><span className="fg-muted">{o.delivery.status}</span></>}
      {o.delivery.received_on && <><br />{t("ord.received", { date: dayText(o.delivery.received_on) })}<br /><ReturnTerm until={o.delivery.return_until} /></>}</>],
    ["payments", t("ord.payment"), <>{o.payment.name || "—"}{o.payment.status && <><br /><span className="fg-muted">{t("ord.pay." + o.payment.status)}</span></>}</>],
    ["storefront", t("ord.store"), a.assign && d.stores.length > 1 ? (
      <div className="combo combo--single">
        <Select full value={String(o.store_id || "")} ariaLabel={t("ord.store")} onChange={(v) => v && act("assign", { store_id: v })}
          options={[...(o.store_id ? [] : [{ value: "", label: t("ord.no_store") }]), ...d.stores.map((s) => ({ value: String(s.id), label: s.name, icon: "storefront" }))]} />
      </div>) : (o.store_name || t("ord.no_store"))],
    ...(o.customer.note ? [["chat", t("ord.note"), o.customer.note]] : []),
    ...(o.cancel_reason ? [["block", t("ord.cancel_reason"), o.cancel_reason]] : []),
  ] : [];
  const goods = o ? o.lines.reduce((s, l) => s + Number(l.sum), 0) : 0;
  return (
    <Modal open={!!id} onClose={onClose} id="order-modal" className="modal--doc" title={o ? o.title : t("ord.title")}
      sub={o && <span className="ord-head">{o.created}<StatusChip status={o.status} />{o.remote_status_name && <span className="fg-muted">{o.source_name}: {o.remote_status_name}</span>}</span>}
      footer={footer}>
      {o && (
        <div className="modal__body">
          {o.short && OPEN_STATUSES.includes(o.status) && <div className="alert"><span className="ms">production_quantity_limits</span><div>{t("ord.short_alert")}</div></div>}
          {o.stock_state === "written" && o.status === "canceled" && <div className="note"><span className="ms">assignment_return</span><div>{t("ord.return_hint")}</div></div>}
          <dl className="doc-meta">
            {meta.map(([ic, label, v]) => <div key={label}><dt><span className="ms">{ic}</span>{label}</dt><dd>{v}</dd></div>)}
          </dl>
          <DataTable flat label={t("ord.col_items")} rows={o.lines} columns={[
            { key: "item", head: t("ord.col_item"), w: "minmax(0, 1fr)", render: (l) => <ItemCell name={l.name} thumb={l.image || ""}
              sub={l.product ? (l.product.name === l.name ? t("ord.linked_sku", { sku: l.product.sku }) : t("ord.linked", { name: l.product.name, sku: l.product.sku }))
                : <span className="is-minus font-medium">{t("ord.not_linked")}</span>} /> },
            { key: "qty", head: t("ord.col_qty"), w: "6.5rem", end: true, render: (l) => `${l.qty} ${l.unit}` },
            { key: "price", head: t("ord.col_price"), w: "7.5rem", end: true, hide: 34, into: "sum", render: (l) => money(l.price), under: (l) => <span>× {money(l.price)}</span> },
            { key: "sum", head: t("ord.col_sum"), w: "8rem", end: true, render: (l) => <span className="dt-strong">{money(l.sum)}</span> },
            { key: "have", head: t("ord.col_have"), w: "8rem", end: true, hide: 30, into: "qty",
              render: (l) => <span className={l.enough === false && OPEN_STATUSES.includes(o.status) ? "is-minus font-medium" : undefined}>{l.available ?? "—"}</span>,
              under: (l) => <span className={l.enough === false && OPEN_STATUSES.includes(o.status) ? "is-minus" : undefined}>{t("ord.col_have")}: {l.available ?? "—"}</span> },
          ]} />
          <div className="ord-total">
            <span>{t("ord.goods")} <b>{money(goods)}</b></span>
            {Number(o.delivery_cost) > 0 && <span>{t("ord.delivery_cost")} <b>{money(o.delivery_cost)}</b></span>}
            <span>{t("ord.total")} <b>{money(o.total)}</b></span>
          </div>

          <NpSection np={np} order={o} storeId={storeId} mode={mode} form={form} setForm={setForm} onChanged={() => { load(); onChanged?.(); }} />
          {mode === "ship" && (
            <section className="ord-form">
              <h3 className="section-title">{t("ord.ship_title")}</h3>
              <div className="row">
                <SelectField label={t("ord.carrier")} value={form.carrier} onChange={set("carrier")}
                  options={[{ value: "", label: t("ord.carrier_none") }, ...d.carriers.map((c) => ({ value: c, label: t("ord.carrier." + c) }))]} />
                <TextField label={t("ord.ttn")} value={form.ttn} onChange={set("ttn")} inputMode="numeric" autoComplete="off" data-autofocus
                  placeholder="20450000000000" disabled={!form.carrier} hint={t("ord.ttn_hint")} />
              </div>
              <p className="field__hint">{t("ord.ship_stock_hint")}</p>
            </section>
          )}
          {mode === "cancel" && (
            <section className="ord-form">
              <h3 className="section-title">{t("ord.cancel_title")}</h3>
              <SelectField label={t("ord.reason")} value={form.reason} onChange={set("reason")}
                options={d.reasons.map((r) => ({ value: r, label: t("ord.reason." + r) }))} />
              <TextField label={t("ord.reason_text")} value={form.text} onChange={set("text")} maxLength={500} autoComplete="off"
                hint={t(form.reason === "another" ? "ord.reason_text_need" : "ord.reason_text_hint")} />
            </section>
          )}

          <h3 className="section-title">{t("ord.history")}</h3>
          <ol className="ord-history">
            {o.events.map((e, i) => (
              <li key={i}><span className="nums fg-muted">{e.time}</span><span><EventText kind={e.kind} params={e.params} />{e.user && e.user !== "EBox" && <> · <span className="ord-history__person">{e.user}</span></>}</span></li>
            ))}
          </ol>
        </div>
      )}
    </Modal>
  );
}
const OPEN_STATUSES = ["new", "accepted"];
