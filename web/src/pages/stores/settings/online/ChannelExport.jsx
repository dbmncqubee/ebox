// «Продажі онлайн» → картка майданчика → «Товари»: одне вікно, дві вкладки —
//   «Товари EBox» — товари, яких ще немає на Prom: вибрати галочками, обрати категорію й ціну (основну чи додаткову — угорі,
//   над пошуком) і «Відправити на Prom»;
//   «Товари Prom» — товари, що вже на Prom (ChannelOffers.jsx): зіставлення, фільтр за категорією, перенести чи видалити вибрані.
// Категорії EBox і групи Prom — одне дерево (сервер: services/channels/prom-groups.js): нова категорія лише створюється
// (кнопка в самому списку), а на Prom з'являється групою разом із першими відправленими в неї товарами.
// Галочки лише вибирають товари у вікні (миттєво, без сервера); кроки відправлення показує сервер (export-job.js).
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../../../../lib/api.js";
import { t } from "../../../../lib/i18n.js";
import { money, qty as fmtQty } from "../../../../lib/format.js";
import { useApp } from "../../../../app/state.jsx";
import { Modal, SearchInput, Segmented, Spinner } from "../../../../ui/index.js";
import { DataTable, ItemCell } from "../../../../ui/DataTable.jsx";
import { CategorySelect, useCategories } from "../../../../components/Categories.jsx";
import { OffersPanel } from "./ChannelOffers.jsx";
import { ScanButton } from "../../../../components/CameraScanner.jsx";

const RESULT = ["total", "created", "updated", "with_errors_count"];
const pretty = (raw) => { try { return JSON.stringify(JSON.parse(raw), null, 2); } catch { return String(raw); } };

function ImportState({ x }) {
  const im = x.import;
  const res = im.result ? RESULT.filter((k) => Number.isFinite(im.result[k])).map((k) => `${t("ch.exp_r_" + k)} ${im.result[k]}`).join(", ") : "";
  return (
    <>
      {im.error && <div className="alert"><span className="ms">sync_problem</span><div>{im.error}</div></div>}
      {!x.public_ok && <div className="alert"><span className="ms">public_off</span><div>{t("ch.exp_not_public")}</div></div>}
      {im.status === "busy" && <div className="note" data-export-busy><span className="ms">hourglass_top</span><div>{t("ch.exp_busy_note")}</div></div>}
      {x.next_at && <div className="note"><span className="ms">schedule</span><div>{t("ch.exp_next", { at: x.next_at })}</div></div>}
      {im.result?.raw && (
        <details className="exp-raw">
          <summary><span className="ms">receipt_long</span>{t("ch.exp_raw_last", { at: im.done_at || im.at })}{res && <i>{res}</i>}<span className="ms">expand_more</span></summary>
          <pre>{pretty(im.result.raw)}</pre>
        </details>
      )}
    </>
  );
}

// Кроки відправлення на Prom (стан з сервера, оновлюється щосекунди). Закрили — картка більше не показується.
const STEP_ICON = { pending: "radio_button_unchecked", running: "progress_activity", done: "check_circle", skip: "remove", wait: "schedule", warn: "warning", error: "error" };
function JobSteps({ job, onClose }) {
  const running = job.state === "running";
  const ref = useRef(null);
  useEffect(() => { ref.current?.scrollIntoView({ block: "nearest", behavior: "smooth" }); }, [job.id]);
  return (
    <section ref={ref} className={`exp-job exp-job--${job.state}`} aria-live="polite" data-export-job>
      <header className="exp-job__head">
        <b>{t("ch.exp_job_title")}</b>
        {running ? <span className="chip chip--blue">{t("ch.exp_job_running")}</span>
          : job.state === "error" ? <span className="chip chip--red">{t("ch.exp_st_failed")}</span> : <span className="chip chip--green">{t("ch.exp_job_done")}</span>}
        {!running && <button type="button" className="icon-btn icon-btn--sm ml-auto" aria-label={t("btn.close")} title={t("btn.close")} onClick={onClose} data-job-close><span className="ms">close</span></button>}
      </header>
      <ol className="exp-job__steps">
        {job.steps.map((s) => (
          <li key={s.key} className={`exp-step is-${s.state}`}>
            <span className={`ms${s.state === "running" ? " is-spinning" : ""}`}>{STEP_ICON[s.state] || "radio_button_unchecked"}</span>
            <span><b>{t("ch.exp_s_" + s.key)}</b>{s.detail && <i>{s.detail}</i>}</span>
          </li>
        ))}
      </ol>
      {job.error && <div className="alert"><span className="ms">sync_problem</span><div>{job.error}</div></div>}
    </section>
  );
}

// стан товару, який уже відправили, але на Prom його ще немає
const STATE_CHIP = {
  processing: ["chip chip--blue", "ch.exp_p_processing"],
  queued: ["chip chip--amber", "ch.exp_p_queued"],
  missing: ["chip chip--red", "ch.exp_p_missing", "ch.exp_p_missing_hint"],
};

// Колонки вкладки «Товари EBox»: галочка (у шапці — «вибрати всі»), товар (фото, назва, артикул, стан відправлення),
// куди на Prom (категорія), ціна, залишок. Тісніше — категорія під назву, залишок під ціну.
function exportColumns({ sel, cat, cats, kind, busy, all, toggle }) {
  const goes = (p) => (sel.has(p.id) && cat ? cats.path(cat) : cats.path(p.category_id)) || t("ch.exp_group_default");
  const catChip = (p) => <span className={`chip${sel.has(p.id) && cat ? " chip--accent" : ""}`} data-row-cat><span className="ms">folder</span><span className="truncate">{goes(p)}</span></span>;
  const stateChip = (p) => {
    const chip = p.state === "on" ? STATE_CHIP[p.prom] || STATE_CHIP.queued : null;
    return chip && <span className={chip[0]} title={chip[2] ? t(chip[2]) : undefined}>{t(chip[1])}</span>;
  };
  return [
    { key: "pick", head: all, w: "3.25rem", render: (p) => (
      <span className="check"><input type="checkbox" checked={sel.has(p.id)} disabled={busy} aria-label={t("ch.exp_pick", { name: p.name })}
        onClick={(e) => e.stopPropagation()} onChange={(e) => toggle([p.id], e.target.checked)} /></span>) },
    // стан (лише у відправлених, яких Prom ще не створив) — позначкою під назвою
    { key: "name", head: t("product.name"), w: "minmax(0, 1fr)", render: (p) => <>
      <ItemCell name={p.name} sub={p.sku} thumb={p.photo || ""} />
      {stateChip(p) && <span className="dt-moved">{stateChip(p)}</span>}
    </> },
    { key: "cat", head: t("ch.exp_col_cat"), w: "13rem", hide: 50, into: "name", render: catChip },
    // ціна, що піде на майданчик (основна чи додаткова — як обрано вгорі)
    { key: "price", head: t(kind === "main" ? "price.kind_main" : "price.kind_market"), w: "8rem", end: true, render: (p) => <span className="dt-strong">{money(p.price)}</span> },
    { key: "qty", head: t("product.quantity"), w: "6rem", end: true, hide: 40, into: "price", render: (p) => (p.qty !== null ? fmtQty(p.qty) : "—"),
      under: (p) => p.qty !== null && <span>{t("ch.exp_qty", { n: fmtQty(p.qty) })}</span> },
  ];
}

export function ProductsModal({ account, storeId, network, onClose }) {
  const { toast } = useApp();
  // яку ціну вивантажувати (основну чи додаткову) — те саме налаштування, що у вікні підключення; змінюється одразу
  const [kind, setKind] = useState("market");
  useEffect(() => { if (account) setKind(account.price_kind || "market"); }, [account]);
  const canExport = !!account?.can_export;
  const [tab, setTab] = useState("ebox");                 // ebox — ще не на Prom, remote — уже на Prom (зіставлення)
  const [oc, setOc] = useState(null);                     // лічильники товарів майданчика
  const [q, setQ] = useState("");
  const [d, setD] = useState(null);
  const [items, setItems] = useState([]);                  // показані товари (довантажуються сторінками)
  const [sel, setSel] = useState(() => new Set());         // вибрані галочками
  const [job, setJob] = useState(null);
  const [cat, setCat] = useState("");                      // категорія для вибраних: "" — як у товарі
  const [remoteKey, setRemoteKey] = useState(0);           // оновити вкладку «Товари Prom» після відправлення
  const more = useRef(null), loadingMore = useRef(false);
  const base = account && `/api/stores/${storeId}/channels/${account.id}/export`;
  const cats = useCategories(storeId, canExport && base ? `${base}/categories` : null);
  const load = useCallback(async () => {
    if (!base || !canExport) return;
    const r = await api.get(api.url(base, { q }));
    if (r.ok) { setD(r); setItems(r.items); setJob((j) => j || r.job); } else toast(r.error, "error");
  }, [base, q]); // eslint-disable-line
  useEffect(() => {
    if (!account) { setD(null); setItems([]); setQ(""); setSel(new Set()); setJob(null); setOc(null); setCat(""); return; }
    setTab(account.can_export ? "ebox" : "remote");
    if (account.can_export) cats.load({ fresh: 1 });        // групи Prom → категорії EBox (нові групи з кабінету теж)
  }, [account]); // eslint-disable-line
  useEffect(() => { const id = setTimeout(load, q ? 250 : 0); return () => clearTimeout(id); }, [load, q]);
  // увесь список: наступна сторінка — коли догорнули до кінця
  const next = d?.next ?? null;
  const loadMore = useCallback(async () => {
    if (loadingMore.current || next === null || !base) return;
    loadingMore.current = true;
    const r = await api.get(api.url(base, { q, offset: next }));
    loadingMore.current = false;
    if (r.ok) { setItems((list) => [...list, ...r.items]); setD((x) => ({ ...x, next: r.next })); }
  }, [base, q, next]);
  useEffect(() => {
    const el = more.current;
    if (!el || next === null) return undefined;
    const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) loadMore(); }, { root: el.closest(".dt"), rootMargin: "400px" });
    io.observe(el);
    return () => io.disconnect();
  }, [loadMore, next, items.length]);
  // стан відправлених рядків: щойно Prom створив товар — рядок зникає (товар уже у вкладці «Товари Prom»), не чекаючи решти
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const refreshRows = useCallback(async () => {
    const ids = itemsRef.current.filter((p) => p.state === "on").map((p) => p.id).slice(0, 1000);
    if (!ids.length || !base) return;
    const r = await api.get(api.url(base, { ids: ids.join(",") }));
    if (!r.ok) return;
    const fresh = new Map(r.items.map((p) => [p.id, p]));
    const gone = new Set(r.items.filter((p) => ["sent", "linked"].includes(p.prom)).map((p) => p.id));
    if (gone.size) setD((x) => (x ? { ...x, todo: Math.max(0, x.todo - gone.size), found: Math.max(0, x.found - gone.size), found_ids: x.found_ids.filter((id) => !gone.has(id)) } : x));
    setItems((list) => list.filter((p) => !gone.has(p.id)).map((p) => fresh.get(p.id) || p));
  }, [base]);
  const importing = ["running", "busy"].includes(d?.export.import.status);
  useEffect(() => { if (!importing || job?.state === "running") return undefined; const id = setInterval(refreshRows, 10000); return () => clearInterval(id); }, [importing, job?.state, refreshRows]);
  // кроки відправлення — щосекунди, поки триває
  const jobRunning = job?.state === "running";
  useEffect(() => {
    if (!jobRunning || !base) return undefined;
    const id = setInterval(async () => {
      const r = await api.get(`${base}/job`);
      if (!r.ok || !r.job) return;
      setJob(r.job);
      if (r.job.state !== "running") { setSel(new Set()); load(); cats.load(); setRemoteKey((k) => k + 1); }
    }, 1000);
    const rows = setInterval(refreshRows, 5000);
    return () => { clearInterval(id); clearInterval(rows); };
  }, [jobRunning, base, load, refreshRows]); // eslint-disable-line

  const toggle = useCallback((ids, v) => setSel((cur) => { const n = new Set(cur); for (const id of ids) { if (v) n.add(id); else n.delete(id); } return n; }), []);
  const foundIds = d?.found_ids || [];
  const foundSel = foundIds.filter((id) => sel.has(id)).length;
  const allOn = foundIds.length > 0 && foundSel === foundIds.length;
  const someOn = foundSel > 0 && !allOn;
  const x = d?.export;

  const start = (r) => { if (!r.ok) { toast(r.error, "error"); return false; } setJob(r.job); return true; };
  const send = async () => {
    const body = sel.size ? { add: [...sel], ...(cat ? { category: cat } : {}) } : {};
    // обрали групу Prom — вона стала категорією EBox: беремо список наново
    if (start(await api.post(base, body)) && sel.size && String(cat).startsWith("p")) { setCat(""); cats.load(); }
  };
  const pickKind = async (v) => {
    const prev = kind;
    setKind(v);
    const r = await api.post(`/api/stores/${storeId}/channels/${account.id}/price-kind`, { price_kind: v });
    if (!r.ok) { setKind(prev); toast(r.error, "error"); return; }
    toast(r.message, "success");
    load();
  };
  const dismiss = async () => { setJob(null); if (base) await api.post(`${base}/job/dismiss`, {}); };
  const footer = tab === "ebox" && d && (
    <div className="exp-foot">
      <span className="exp-foot__info">{t("ch.exp_picked", { n: sel.size })}</span>
      {sel.size > 0 && !jobRunning && <button type="button" className="btn" onClick={() => setSel(new Set())}><span className="ms">deselect</span>{t("ch.exp_clear")}</button>}
      <button type="button" className="btn btn--primary" data-export-send disabled={jobRunning || (!sel.size && !x?.pending)} onClick={send}>
        <span className={`ms${jobRunning ? " is-spinning" : ""}`}>{jobRunning ? "progress_activity" : "send"}</span>
        {sel.size ? t("ch.exp_send_n", { n: sel.size }) : x?.pending ? t("ch.exp_send_changes", { n: x.pending }) : t("ch.exp_send")}</button>
    </div>
  );
  const remoteCount = oc ? oc.all : account?.offers || 0;
  const unmatched = oc ? oc.unmatched : (account?.offers || 0) - (account?.matched || 0);
  return (
    // вікно лежить усередині форми налаштувань магазину: Enter у полях не має її надсилати (і перезавантажувати сторінку)
    <Modal open={!!account} onClose={onClose} id="export-modal" className="modal--doc modal--rows" title={account ? t("ch.prod_title", { name: account.title }) : ""}
      footer={footer} as="form" panelProps={{ noValidate: true, onSubmit: (e) => { e.preventDefault(); e.stopPropagation(); } }}>
      <div className="modal__body">
        {canExport && (
          <div className="exp-tabs"><Segmented name="products-tab" value={tab} onChange={setTab} ariaLabel={t("ch.offers_btn")}
            options={[
              { value: "ebox", icon: "inventory_2", label: <>{t("ch.tab_ebox", { network })}{d && <i className="seg-count">{d.todo}</i>}</> },
              { value: "remote", icon: "storefront", label: <>{t("ch.tab_remote", { name: account.title })}
                <i className={`seg-count${unmatched > 0 ? " seg-count--warn" : ""}`} title={unmatched > 0 ? t("ch.offers_unmatched_n", { n: unmatched }) : undefined}>{remoteCount}</i></> },
            ]} /></div>
        )}
        {job && <JobSteps job={job} onClose={dismiss} />}
        {canExport && x && <ImportState x={x} />}
        {(!canExport || tab === "remote") && account && (
          <OffersPanel key={remoteKey} account={account} storeId={storeId} cats={canExport ? cats : null} onCounts={setOc}
            busy={jobRunning} onJob={(r) => start(r)} />
        )}
        {canExport && tab === "ebox" && <>
          {cats.error && <div className="alert"><span className="ms">folder_off</span><div>{cats.error}</div></div>}
          <div className="exp-sticky" data-export-bar>
            {/* один рядок: куди на Prom (категорія вибраних; «як у товарі» — з картки; нова — пунктом у самому списку;
                ↻ — групи з Prom) і пошук */}
            <div className="exp-bar">
              <div className="exp-target" data-export-cat>
                <span className="exp-target__label">{t("ch.exp_target")}</span>
                <div className="exp-target__select"><CategorySelect cats={cats} value={cat} onChange={setCat} none={t("ch.exp_target_own")} /></div>
                <button type="button" className="icon-btn" title={t("ch.exp_grp_reload")} aria-label={t("ch.exp_grp_reload")} onClick={() => cats.load({ fresh: 1 })} data-group-reload>
                  <span className="ms">refresh</span></button>
              </div>
              {/* яку ціну вивантажувати: основну чи додаткову (немає в товару — основна) */}
              <div className="exp-target exp-price" data-export-price>
                <span className="exp-target__label">{t("price.channel_short")}</span>
                <Segmented name="exp-price" value={kind} onChange={pickKind} ariaLabel={t("price.channel")}
                  options={[{ value: "main", label: t("price.kind_main") }, { value: "market", label: t("price.kind_market") }]} />
              </div>
              <SearchInput value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("ch.exp_search")} end={<ScanButton onCode={(c) => setQ(c)} />} />
            </div>
          </div>
          {cats.modal}
          {d && (
            <DataTable virtual estimate={64} label={t("ch.tab_ebox", { network })} rows={items} data-export-list scrollKey={q}
              columns={exportColumns({ sel, cat, cats, kind, busy: jobRunning, toggle, all: (
                <span className="check" data-export-all><input type="checkbox" checked={allOn} disabled={jobRunning || !foundIds.length} onChange={() => toggle(foundIds, !allOn)}
                  aria-label={t(q ? "ch.exp_all_found" : "ch.exp_all", { n: d.found })} title={t(q ? "ch.exp_all_found" : "ch.exp_all", { n: d.found })}
                  ref={(el) => { if (el) el.indeterminate = someOn; }} /></span>) })}
              onOpen={(p) => !jobRunning && toggle([p.id], !sel.has(p.id))}
              rowProps={(p) => ({ "data-export-row": p.id, className: sel.has(p.id) ? "is-picked" : "" })}
              sig={(p) => `${sel.has(p.id)}|${cat}|${jobRunning}|${p.category_id}|${cats.list?.length}`}
              empty={{ icon: q ? "search_off" : "task_alt", text: t(q ? "search.nothing" : "ch.exp_all_there") }}
              footer={next !== null && <div ref={more} className="rows-more"><Spinner /></div>} />
          )}
        </>}
      </div>
    </Modal>
  );
}
