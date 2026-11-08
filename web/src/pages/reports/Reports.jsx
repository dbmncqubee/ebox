// Звіти: підсумки за період, історія чеків і службових документів ПРРО, пошук чека за номером, повернення.
import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api } from "../../lib/api.js";
import { t } from "../../lib/i18n.js";
import { money as fmtMoney, qty as fmtQty } from "../../lib/format.js";
import { useApp } from "../../app/state.jsx";
import { useTitle } from "../../app/Layout.jsx";
import { Toolbar, useStore } from "../../app/StoreLayout.jsx";
import { Field, Modal } from "../../ui/index.js";
import { DataTable, actColumn } from "../../ui/DataTable.jsx";
import { ReceiptModal } from "../../components/print/Receipt.jsx";
import { useDesk } from "../../desktop/Desk.jsx";
import { SearchBox, useTypeToSearch } from "../../components/SearchBox.jsx";
import { useReconnect } from "../../lib/net.js";

const PERIODS = ["today", "week", "month", "all"];
const PAY_ICON = { cash: "payments", card: "credit_card", mixed: "call_split" };
const DOC_ICON = { open: "lock_open", z: "summarize", cash_in: "add_card", cash_out: "credit_card_off" };
// що це за рядок: продаж, повернення або службовий документ ПРРО; тестовий режим — позначка «ТЕСТ» перед назвою
const opOf = (r) => (r.type === "doc" ? [DOC_ICON[r.kind], t("prro.doc_" + r.kind)] : r.is_return ? ["assignment_return", t("reports.kind_return")] : ["shopping_bag", t("reports.kind_sale")]);
const OpCell = ({ r }) => {
  const [icon, label] = opOf(r);
  return (
    <span className={`op-cell${r.is_return ? " op-cell--return" : ""}`}>
      {r.testing && <span className="prro-mode prro-mode--test">{t("prro.test_short")}</span>}
      <span className="ms">{icon}</span><span className="op-cell__label">{label}</span>
    </span>
  );
};

// Колонки журналу: чеки й службові документи ПРРО (зміни, Z-звіти, службові внесення). Тісніше — дата, касир і
// оплата переходять під номер, кількість і знижка ховаються
const dash = <span className="fg-muted">—</span>;
const reportColumns = (open) => [
  { key: "op", head: t("reports.col_op"), w: "minmax(0, 1fr)", hide: 36, into: "num", render: (r) => <OpCell r={r} />, under: (r) => <OpCell r={r} /> },
  { key: "num", head: t("reports.number"), w: "minmax(0, 1fr)", render: (r) => (r.type === "doc"
    ? <span className="nums fg-muted">{t("reports.doc_fn", { fn: r.fn })}</span>
    : <>
      <span className="dt-strong nums">{r.number}</span>
      {r.is_return && <span className="dt-sub">{t("reports.for_receipt", { number: r.parent })}</span>}
    </>) },
  { key: "time", head: t("reports.datetime"), w: "9rem", hide: 40, into: "num", render: (r) => <span className="nums">{r.time}</span> },
  { key: "cashier", head: t("reports.cashier"), w: "minmax(0, 1fr)", hide: 52, into: "num", render: (r) => r.cashier },
  { key: "pay", head: t("reports.payment"), w: "minmax(0, 1fr)", hide: 46, into: "num", render: (r) => (r.type === "doc" ? dash
    : <span className="pay-badge"><span className="ms">{PAY_ICON[r.payment]}</span>{t("cart." + r.payment)}
      {r.payment === "mixed" && <> <span className="fg-muted">({r.cash} + {r.card})</span></>}</span>),
    under: (r) => r.type !== "doc" && <span>{t("cart." + r.payment)}</span> },
  { key: "items", head: t("reports.items"), w: "5.5rem", end: true, hide: 58, render: (r) => (r.type === "doc" ? dash : r.items) },
  { key: "disc", head: t("reports.discount"), w: "6.5rem", end: true, hide: 62, render: (r) => (r.type === "doc" || !r.discount ? dash : r.discount) },
  { key: "sum", head: t("reports.sum"), w: "8rem", end: true, render: (r) => (r.type === "doc"
    ? (r.amount ? (r.z ? <strong>{r.amount}</strong> : r.amount) : dash)
    : <strong>{r.is_return ? "−" : ""}{r.total}</strong>) },
  actColumn(1, (r) => (
    <div className="act-btns"><button type="button" className="icon-btn" aria-label={t("reports.open")} title={t("reports.open")} onClick={() => open(r.url)}><span className="ms">receipt_long</span></button></div>
  ), { sr: t("reports.open") }),
];

export default function Reports() {
  const { ctx, storeId } = useStore();
  const { toast } = useApp();
  const [params, setParams] = useSearchParams();
  const [data, setData] = useState(null);
  const [filters, setFilters] = useState(false);
  const [ret, setRet] = useState(false);
  const [receipt, setReceipt] = useState(null);
  const search = useRef(null);
  const { desk, modals: deskModals } = useDesk({ storeId, storeName: ctx.store.name, withChip: false });
  useTitle(t("reports.title"), ctx.store.name);
  const qs = params.toString();

  const load = async () => {
    const d = await api.get(`/api/stores/${storeId}/reports${qs ? "?" + qs : ""}`);
    if (d.ok) setData(d); else toast(d.error, "error");
  };
  useEffect(() => { load(); }, [storeId, qs]); // eslint-disable-line
  useReconnect(load);
  useTypeToSearch(search);

  if (!data) return null;
  const { summary: s, period, q } = data;
  const go = (p) => { setFilters(false); setParams(p); };
  // Enter з номером — знайти (поле очищається); Enter у порожньому полі — звичайний звіт
  const onEnter = (v) => { if (v) go({ q: v }); else if (q) go({}); };
  const stats = [
    ["reports.revenue", "payments", s.revenue], ["reports.count", "receipt_long", s.count], ["reports.avg", "equalizer", s.avg],
    ["reports.returns", "assignment_return", s.returns, s.returns_count], ["reports.cash", "account_balance_wallet", s.cash],
    ["reports.card", "credit_card", s.card], ["reports.discount", "sell", s.discount], ["reports.bonus", "loyalty", s.bonus_spent],
  ];
  return (
    <>
      <Toolbar>
        <div className="page-toolbar page-toolbar--wrap">
          {data.can_returns && <button type="button" className="btn btn--primary" data-modal-open="return-modal" onClick={() => setRet(true)}><span className="ms">assignment_return</span>{t("ret.button")}</button>}
          {data.can_reports && (
            <>
              {/* пошук і фільтри поруч праворуч — одним блоком */}
              <div className="search-group">
                <SearchBox inputRef={search} placeholder={t("reports.search")} onEnter={onEnter} onEscape={() => false} />
                <button type="button" className={`icon-btn${period === "custom" || (period !== "today" && !q) ? " is-active" : ""}`}
                  aria-label={t("reports.filters")} title={t("reports.filters")} onClick={() => setFilters(true)}><span className="ms">tune</span></button>
              </div>
            </>
          )}
        </div>
      </Toolbar>
      <div className="page-scroll">
        <h1 className="sr-only">{t("reports.title")}</h1>
        {data.can_reports && (
          <>
            <section className="stats">
              {stats.map(([key, icon, value, sub], i) => (
                <div key={key} className={`stat card${i === 0 ? " stat--accent" : ""}`}>
                  <span className="stat__label"><span className="ms">{icon}</span>{t(key)}{sub ? ` · ${sub}` : ""}</span>
                  <span className="stat__value">{value}</span>
                </div>
              ))}
            </section>
            <DataTable label={t("reports.title")} rows={data.rows} rowKey={(r) => r.type + r.id}
              rowProps={(r) => ({ className: r.type === "doc" ? "is-service" : r.is_return ? "is-return" : "" })}
              columns={reportColumns(setReceipt)} empty={{ icon: "receipt_long", text: t("reports.empty") }} />
          </>
        )}
      </div>
      <ReceiptModal url={receipt} storeId={storeId} onClose={() => setReceipt(null)} />
      {data.can_reports && <FiltersModal open={filters} onClose={() => setFilters(false)} data={data} storeId={storeId} go={go} />}
      {data.can_returns && <ReturnModal open={ret} onClose={() => setRet(false)} storeId={storeId} desk={desk}
        onDone={(d) => { setRet(false); toast(d.message, "success"); if (d.warning) toast(d.warning, "error"); setReceipt(d.receipt_url); load(); }} />}
      {data.can_returns && deskModals}
    </>
  );
}

// Кнопка з датою; системне поле сховане під нею і потрібне лише для календаря
function DateBtn({ label, value, onChange, min, max, inputRef }) {
  const [y, m, d] = (value || "").split("-");
  const open = () => { try { inputRef.current.showPicker(); } catch { inputRef.current.focus(); inputRef.current.click(); } };
  return (
    <span className="date-btn">
      <button type="button" className="date-btn__face" aria-label={label} onClick={open}>
        <span className={`date-btn__text${value ? "" : " is-empty"}`}>{value ? `${d}.${m}.${y}` : t("reports.date_ph")}</span>
        <span className="ms" aria-hidden="true">calendar_today</span>
      </button>
      <input ref={inputRef} className="date-btn__native" type="date" min={min} max={max} tabIndex={-1} aria-hidden="true" value={value} onChange={(e) => onChange(e.target.value)} />
    </span>
  );
}

function FiltersModal({ open, onClose, data, storeId, go }) {
  const custom = data.period === "custom" && !data.q;
  const [from, setFrom] = useState(custom ? data.from || "" : "");
  const [to, setTo] = useState(custom ? data.to || "" : "");
  const fromRef = useRef(null), toRef = useRef(null), toBtn = useRef(null);
  // Обрали «з» → одразу відкривається календар «по»; звіт застосовується після вибору «по»
  const onFrom = (v) => {
    setFrom(v);
    if (!v) return;
    if (to && to < v) setTo("");
    setTimeout(() => { try { toRef.current.showPicker(); } catch { /* браузер не дав відкрити без кліку */ } }, 0);
  };
  const onTo = (v) => {
    setTo(v);
    if (v) go({ period: "custom", from: from || v, to: v });
  };
  return (
    <Modal open={open} onClose={onClose} id="filters-modal" className="modal--sm" title={t("reports.filters")}
      headerActions={data.period !== "today" || data.q ? <Link className="btn btn--text" to={`/stores/${storeId}/reports`} onClick={onClose}>{t("reports.filters_reset")}</Link> : null}>
      <div className="report-filters">
        <nav className="segmented segmented--links" aria-label={t("reports.period")}>
          {PERIODS.map((p) => (
            <Link key={p} className={`segmented__option${p === data.period && !data.q ? " is-active" : ""}`} to={`/stores/${storeId}/reports?period=${p}`} onClick={onClose}><span>{t("period." + p)}</span></Link>
          ))}
        </nav>
        <div className={`date-range${custom ? " is-active" : ""}`} ref={toBtn}>
          <span className="date-range__label">{t("reports.from")}</span>
          <DateBtn label={t("reports.from")} value={from} onChange={onFrom} max={data.today} inputRef={fromRef} />
          <span className="date-range__label">{t("reports.to")}</span>
          <DateBtn label={t("reports.to")} value={to} onChange={onTo} min={from || undefined} max={data.today} inputRef={toRef} />
        </div>
      </div>
    </Modal>
  );
}

// Повернення товару (видатковий чек): номер чека → що можна повернути (14 днів) → товари й кількість → чек повернення
function ReturnModal({ open, onClose, storeId, desk, onDone }) {
  const [number, setNumber] = useState("");
  const [sale, setSale] = useState(null);
  const [pick, setPick] = useState({});       // idx → {on, qty}
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const reset = () => { setSale(null); setErr(""); setPick({}); };
  useEffect(() => { if (!open) { setNumber(""); reset(); } }, [open]);
  const find = async () => {
    reset();
    const n = number.trim();
    if (!n) return;
    const d = await api.get(api.url(`/api/stores/${storeId}/returns/lookup`, { number: n }));
    if (!d.ok) { setErr(d.error); return; }
    setSale(d);
    const enabled = d.lines.filter((l) => d.allowed && parseFloat(l.available) > 0);
    // якщо в чеку одна позиція — одразу відмічаємо її
    setPick(Object.fromEntries(d.lines.map((l) => [l.idx, { on: enabled.length === 1 && enabled[0].idx === l.idx, qty: String(Math.max(parseFloat(l.available), 0)) }])));
  };
  const clamp = (l, v) => { let x = v; if (l.whole) x = Math.round(x); return Math.min(Math.max(x, 0), parseFloat(l.available)); };
  const setLine = (l, patch) => setPick((p) => ({ ...p, [l.idx]: { ...p[l.idx], ...patch } }));
  const lines = sale?.lines || [];
  const chosen = lines.filter((l) => pick[l.idx]?.on && parseFloat(pick[l.idx].qty) > 0);
  const total = Math.round(chosen.reduce((a, l) => a + parseFloat(pick[l.idx].qty) * parseFloat(l.price), 0) * 100) / 100;
  const submit = async () => {
    if (!sale || !chosen.length || busy) return;
    setBusy(true); setErr("");
    try {
      const body = { receipt_id: sale.id, items: chosen.map((l) => ({ idx: l.idx, qty: parseFloat(pick[l.idx].qty) })) };
      const send = (b) => api.post(`/api/stores/${storeId}/returns`, b);
      if (desk?.binding) body.workstation = { id: desk.binding.workstation_id, token: desk.binding.token };
      // повернення на картку — через термінал цієї каси (за RRN продажу)
      if (desk?.hasTerminal() && sale.payment_code && sale.payment_code !== "cash") {
        const pre = await send({ ...body, dry_run: true });
        if (!pre.ok) { setErr(pre.error); return; }
        if (Number(pre.card_amount) > 0) {
          const res = await desk.refund(pre.card_amount, pre.rrn, t("ws.refund_wait"), pre.tid, pre.auth);
          if (!res.ok) { setErr(desk.msg("declined", { reason: res.error })); return; }
          body.card_tx = res.tx;
        }
      }
      const d = await send(body);
      if (d.ok) onDone(d); else setErr(d.error);
    } finally { setBusy(false); }
  };
  return (
    <Modal open={open} onClose={onClose} id="return-modal" className="modal--wide" title={t("ret.title")}
      footer={sale?.allowed ? <button type="button" className="btn btn--primary" disabled={!chosen.length || busy} onClick={submit}><span className="ms">assignment_return</span>{t("ret.submit")}</button> : null}>
      <div className="ret-form" onKeyDown={(e) => {
        if (e.key !== "Enter" || e.target.closest("button")) return;
        e.preventDefault();
        if (e.target.id === "return-number") find(); else { e.target.blur(); submit(); }
      }}>
        <Field label={t("ret.number")} htmlFor="return-number" error={err} hint={t("ret.number_hint")}>
          <div className="input-row">
            <input className="field__input" id="return-number" type="text" inputMode="numeric" autoComplete="off" data-autofocus value={number} onChange={(e) => setNumber(e.target.value)} />
            <button type="button" className="btn btn--primary input-row__btn" onClick={find}><span className="ms">search</span>{t("ret.find")}</button>
          </div>
        </Field>
        {sale && (
          <div className="ret">
            <div className="ret__info">
              <p>{t("ret.info", { number: sale.number, date: sale.date, payment: sale.payment, total: sale.total })}</p>
              {sale.allowed && <p className="ret__deadline">{t("ret.until", { date: sale.deadline })}</p>}
            </div>
            {/* строк повернення (14 днів) минув: чек показуємо, але товари вибрати не можна */}
            {!sale.allowed && (
              <p className="note note--red" role="alert"><span className="ms">event_busy</span>
                <span><b>{t("ret.expired_head")}</b><br />{t("ret.expired_info", { date: sale.deadline })}</span></p>
            )}
            {sale.allowed && <p className="field__label">{t("ret.pick")}</p>}
            <ul className="ret__lines">
              {lines.map((l) => {
                const left = parseFloat(l.available);
                const can = sale.allowed && left > 0;
                const p = pick[l.idx] || { on: false, qty: "0" };
                const q = parseFloat(p.qty) || 0;
                return (
                  <li key={l.idx} className={`ret-line${can ? "" : " is-disabled"}`}>
                    <input type="checkbox" className="ret-line__check" aria-label={l.name} disabled={!can} checked={!!p.on} onChange={(e) => setLine(l, { on: e.target.checked })} />
                    <div className="ret-line__info"><span className="line-name">{l.name}</span>
                      <span className="line-meta">{l.sku} · {fmtMoney(parseFloat(l.price))} · {left > 0 ? t("ret.sold", { sold: fmtQty(parseFloat(l.sold)), left: fmtQty(left) }) : t("ret.all_returned")}</span></div>
                    <div className="qty-stepper">
                      <button type="button" className="qty-stepper__btn" title={t("qty.less")} aria-label={t("qty.less")} disabled={!can} onClick={() => { const v = clamp(l, q - 1); setLine(l, { qty: String(v), on: v > 0 }); }}><span className="ms">remove</span></button>
                      <input className="qty-stepper__input" aria-label={t("qty.field")} type="number" min="0" inputMode="decimal" step={l.whole ? "1" : "0.001"} disabled={!can} value={p.qty}
                        onChange={(e) => setLine(l, { qty: e.target.value })}
                        onBlur={(e) => { const v = clamp(l, parseFloat(e.target.value.replace(",", ".")) || 0); setLine(l, { qty: String(v), on: v > 0 }); }} />
                      <span className="qty-stepper__unit">{l.unit}</span>
                      <button type="button" className="qty-stepper__btn" title={t("qty.more")} aria-label={t("qty.more")} disabled={!can} onClick={() => { const v = clamp(l, q + 1); setLine(l, { qty: String(v), on: v > 0 }); }}><span className="ms">add</span></button>
                    </div>
                    <span className="ret-line__sum">{p.on ? fmtMoney(q * parseFloat(l.price)) : ""}</span>
                  </li>
                );
              })}
            </ul>
            {sale.allowed && <div className="cart__total"><span>{t("ret.total")}</span><strong>{fmtMoney(total)}</strong></div>}
          </div>
        )}
      </div>
    </Modal>
  );
}
