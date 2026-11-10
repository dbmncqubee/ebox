// Вікно «Товари» → вкладка «Товари Prom / Rozetka»: товари, що вже є на майданчику, поруч із товарами EBox.
// Спершу незіставлені; «Обрати товар» — знайти товар EBox, кружечок із мінусом — «не зіставляти».
// Prom: фільтр за категорією (групи Prom = категорії EBox) і дії з вибраними — перенести в категорію чи видалити з Prom
// (кошик з'являється, щойно щось вибрано).
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../../../../lib/api.js";
import { t } from "../../../../lib/i18n.js";
import { money, qty as fmtQty } from "../../../../lib/format.js";
import { useApp } from "../../../../app/state.jsx";
import { EmptyNote, SearchInput, Spinner } from "../../../../ui/index.js";
import { DataTable, ItemCell, actColumn } from "../../../../ui/DataTable.jsx";
import { CategorySelect } from "../../../../components/Categories.jsx";
import { useProductFind, FindResults } from "../../../../components/ProductFind.jsx";
import { ScanButton } from "../../../../components/CameraScanner.jsx";

// Колонки вкладки «Товари Prom / Rozetka»: галочка (Prom; у шапці — «вибрати всі»), товар (фото, назва, артикул і номер),
// група, ціна й залишок на майданчику, товар EBox (зіставлення; тут же — пошук іншого), кнопки. Тісніше — група й
// зіставлення під назву, залишок під ціну.
function offerColumns({ selectable, sel, busy, all, toggle, pickFor, setPickFor, match, storeId }) {
  return [
    ...(selectable ? [{ key: "pick", head: all, w: "3.25rem", render: (o) => (
      <span className="check"><input type="checkbox" checked={sel.has(o.id)} disabled={busy} aria-label={t("ch.exp_pick", { name: o.name })}
        onChange={(e) => toggle([o.id], e.target.checked)} /></span>) }] : []),
    { key: "name", head: t("product.name"), w: "minmax(0, 1.4fr)", render: (o) => <>
      <ItemCell name={o.name || "—"} thumb={o.image || ""}
        sub={<>{t("ch.offer_meta", { sku: o.sku || "—", id: o.remote_id })}{o.status && o.status !== "on_display" && <> · {t("ch.pst." + o.status)}</>}</>} />
      {o.mine && <span className="dt-moved"><span className="chip chip--green" title={t("ch.offer_mine_hint")}>{t("ch.offer_mine")}</span></span>}
    </> },
    { key: "group", head: t("ch.offers_col_group"), w: "11rem", hide: 52, into: "name", render: (o) => (o.category || o.group) && (
      <span className={`chip max-w-full${o.wrong ? " chip--red" : ""}`} title={o.wrong ? t("ch.exp_grp_wrong_hint", { now: o.group, want: o.want }) : o.category || o.group}>
        <span className="ms">folder</span><span className="truncate">{o.wrong ? t("ch.exp_grp_wrong", { name: o.group }) : o.category || o.group}</span></span>) },
    { key: "price", head: t("ch.offers_col_price"), w: "7rem", end: true, render: (o) => (o.price !== null ? <span className="dt-strong">{money(o.price)}</span> : "—") },
    { key: "qty", head: t("ch.offers_col_qty"), w: "5.5rem", end: true, hide: 40, into: "price", render: (o) => (o.quantity !== null ? fmtQty(o.quantity) : "—"),
      under: (o) => o.quantity !== null && <span>{t("ch.offer_qty", { n: fmtQty(o.quantity) })}</span> },
    { key: "link", head: t("ch.offers_col_link"), w: "minmax(0, 1fr)", hide: 46, into: "name", render: (o) => (pickFor === o.id
      ? <ProductPick storeId={storeId} initial={o.sku || o.name} onPick={(p) => match(o, p.id)} onCancel={() => setPickFor(null)} />
      : o.product ? (
        <span className="offer__link"><span className="ms">link</span><span className="min-w-0"><span className="dt-name">{o.product.name}</span>
          <span className="dt-sub nums">{o.product.sku}{o.ebox_qty !== null && <> · {t("ch.offer_ebox", { n: o.ebox_qty, price: money(o.ebox_price) })}</>}</span></span></span>
      ) : <span className="offer__link offer__link--none"><span className="ms">link_off</span>{t(o.match === "manual" ? "ch.offer_skip" : "ch.offer_none")}</span>) },
    actColumn(2, (o) => pickFor !== o.id && (
      <div className="act-btns">
        <button type="button" className="icon-btn" title={t(o.product ? "ch.relink" : "ch.link")} aria-label={t(o.product ? "ch.relink" : "ch.link")}
          onClick={() => setPickFor(o.id)} data-offer-pick><span className="ms">{o.product ? "swap_horiz" : "add_link"}</span></button>
        {(o.product || o.match !== "manual") && (
          <button type="button" className="icon-btn" title={t(o.product ? "ch.unlink" : "ch.skip")} aria-label={t(o.product ? "ch.unlink" : "ch.skip")}
            onClick={() => match(o, null)}><span className="ms">{o.product ? "link_off" : "do_not_disturb_on"}</span></button>
        )}
      </div>
    ), { sr: t("ch.link") }),
  ];
}

// cats — категорії (лише Prom: групи Prom = категорії EBox); onJob — запущено відправлення (вікно показує кроки)
export function OffersPanel({ account, storeId, cats, onCounts, onJob, busy }) {
  const { toast, confirm, closeConfirm } = useApp();
  const [q, setQ] = useState("");
  const [cat, setCat] = useState("");                // "" — усі, «none» — у групах без категорії, номер — категорія
  const [d, setD] = useState(null);                  // перша сторінка: лічильники, found_ids, mine_ids
  const [rows, setRows] = useState([]);              // показані товари (довантажуються сторінками)
  const [sel, setSel] = useState(() => new Set());   // вибрані товари майданчика
  const [pickFor, setPickFor] = useState(null);     // id товару майданчика, для якого шукаємо товар EBox
  const [checking, setChecking] = useState(false);  // звіряємо список із майданчиком (товари, яких там уже немає, зникнуть)
  const more = useRef(null), loadingMore = useRef(false);
  const base = account && `/api/stores/${storeId}/channels/${account.id}/offers`;
  const name = account?.kind === "rozetka" ? "Rozetka" : "Prom";
  // поточний пошук / категорія й показані рядки — для відповідей, що приходять пізніше (звірка з майданчиком — секунди)
  const asked = useRef({ q, cat }), shown = useRef([]);
  asked.current = { q, cat }; shown.current = rows;
  const load = useCallback(async (fresh = false) => {
    if (!base) return;
    const want = { q, cat };
    const r = await api.get(api.url(base, { ...want, ...(fresh ? { fresh: 1 } : {}) }));
    if (!r.ok) { toast(r.error, "error"); return; }
    if (r.verify?.error) toast(r.verify.error, "error");
    if (fresh && r.verify && !r.verify.skipped) cats?.load();
    onCounts?.(r.counts);
    // поки звіряли, людина вже шукала інше — ця відповідь застаріла
    if (want.q !== asked.current.q || want.cat !== asked.current.cat) return;
    const all = new Set(r.found_ids);
    setSel((cur) => new Set([...cur].filter((id) => all.has(id))));
    const cur = shown.current;
    if (fresh && cur.length > r.offers.length) {
      // звірка закінчилась, а список уже догорнули далі першої сторінки — оновлюємо показані рядки на місці (зниклі
      // з майданчика прибираємо), а не скидаємо список на початок
      const byId = new Map(r.offers.map((o) => [o.id, o]));
      const kept = cur.filter((o) => all.has(o.id)).map((o) => byId.get(o.id) || o);
      setRows(kept);
      setD({ ...r, next: kept.length < r.found ? kept.length : null });
      return;
    }
    setD(r); setRows(r.offers);
  }, [base, q, cat]); // eslint-disable-line
  useEffect(() => { const id = setTimeout(load, q ? 250 : 0); return () => clearTimeout(id); }, [load, q]);
  // щойно відкрили — одразу показуємо збережене, а тоді звіряємо з майданчиком
  useEffect(() => {
    if (!base) return;
    setChecking(true);
    load(true).finally(() => setChecking(false));
  }, [base]); // eslint-disable-line
  const next = d?.next ?? null;
  const loadMore = useCallback(async () => {
    if (loadingMore.current || next === null || !base) return;
    loadingMore.current = true;
    const r = await api.get(api.url(base, { q, cat, offset: next }));
    loadingMore.current = false;
    if (r.ok) { setRows((list) => [...list, ...r.offers]); setD((x) => ({ ...x, next: r.next })); }
  }, [base, q, cat, next]);
  useEffect(() => {
    const el = more.current;
    if (!el || next === null) return undefined;
    const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) loadMore(); }, { root: el.closest(".dt"), rootMargin: "400px" });
    io.observe(el);
    return () => io.disconnect();
  }, [loadMore, next, rows.length]);
  const match = useCallback(async (offer, productId) => {
    const r = await api.post(`${base}/${offer.id}`, { product_id: productId });
    toast(r.error || r.message, r.ok ? "success" : "error");
    setPickFor(null);
    load();
  }, [base, load]); // eslint-disable-line
  const toggle = useCallback((ids, v) => setSel((cur) => { const n = new Set(cur); for (const id of ids) { if (v) n.add(id); else n.delete(id); } return n; }), []);
  const foundIds = d?.found_ids || [];
  const mineSet = new Set(d?.mine_ids || []);
  const picked = sel.size;
  const mine = [...sel].filter((id) => mineSet.has(id)).length;
  const allOn = foundIds.length > 0 && picked === foundIds.length;
  const bulk = async (body) => {
    const r = await api.post(`${base}/bulk`, { ids: [...sel], ...body });
    if (r.ok) setSel(new Set());
    if (r.ok && String(body.category || "").startsWith("p")) cats?.load();     // група Prom стала категорією EBox
    onJob?.(r);
  };
  const move = (v) => {
    if (!v) return;
    confirm({ title: t("ch.offers_move_title", { n: picked, name: cats.path(v) }), text: t("ch.offers_move_text"), okLabel: t("ch.offers_move_ok"), icon: "drive_file_move",
      onOk: () => { closeConfirm(); bulk({ action: "category", category: v }); } });
  };
  const remove = () => confirm({
    title: t("ch.exp_del_title", { n: mine }), text: mine < picked ? t("ch.offers_del_some", { n: picked - mine }) : t("ch.exp_del_text"),
    okLabel: t("ch.exp_del_ok"), icon: "delete", onOk: () => { closeConfirm(); bulk({ action: "delete" }); } });
  const counts = d?.by_category || {};
  return (
    <>
      {checking && <p className="offers-check"><span className="spinner spinner--sm" aria-hidden="true"></span>{t("ch.offers_checking", { name })}</p>}
      {/* Prom тримає товари не в групах їхніх категорій — найчастіше через налаштування імпорту в кабінеті Prom */}
      {d?.wrong > 0 && <div className="alert" data-offers-wrong><span className="ms">folder_off</span><div>{t("ch.exp_grp_wrong_alert", { n: d.wrong })}</div></div>}
      <div className="exp-sticky" data-offers-bar>
        {/* один рядок: категорія (ваші категорії й групи Prom, з підкатегоріями), далі пошук */}
        <div className={cats ? "exp-bar" : ""}>
          {cats && (
            <div className="exp-target" data-offers-cat>
              <div className="exp-target__select">
                <CategorySelect cats={cats} value={cat} onChange={(v) => { setCat(v); setSel(new Set()); }} none={t("cat.all")} add={false} edit={false}
                  extra={counts.none ? [{ value: "none", label: t("ch.offers_cat_none"), sub: String(counts.none) }] : []} counts={counts} />
              </div>
            </div>
          )}
          <SearchInput value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("ch.offers_search")} end={<ScanButton onCode={(c) => setQ(c)} />} />
        </div>
        {/* дії з вибраними — лише коли щось вибрано */}
        {cats && picked > 0 && (
          <div className="exp-list__head">
            <span className="font-medium fg">{t("ch.exp_picked", { n: picked })}</span>
            <div className="exp-target">
              <span className="exp-target__label">{t("ch.offers_move")}</span>
              <div className="exp-target__select" data-offers-move>
                <CategorySelect cats={cats} value={null} onChange={move} none={null} placeholder={t("ch.offers_move_ph")} />
              </div>
              <button type="button" className="icon-btn icon-btn--danger" data-offers-delete disabled={busy || !mine} onClick={remove}
                title={mine ? t("ch.exp_delete_sel", { n: mine }) : t("ch.offers_none_mine")} aria-label={t("ch.exp_delete_sel", { n: mine })}>
                <span className="ms">delete</span></button>
            </div>
          </div>
        )}
      </div>
      {d && (
        <DataTable virtual estimate={72} label={t("ch.tab_remote", { name })} rows={rows} data-offers-list scrollKey={`${q}|${cat}`}
          columns={offerColumns({ selectable: !!cats, sel, busy, toggle, pickFor, setPickFor, match, storeId, all: (
            <span className="check" data-offers-all><input type="checkbox" checked={allOn} disabled={busy || !foundIds.length} onChange={() => toggle(foundIds, !allOn)}
              aria-label={t(q || cat ? "ch.exp_all_found" : "ch.exp_all", { n: foundIds.length })} title={t(q || cat ? "ch.exp_all_found" : "ch.exp_all", { n: foundIds.length })}
              ref={(el) => { if (el) el.indeterminate = picked > 0 && !allOn; }} /></span>) })}
          rowProps={(o) => ({ "data-offer": o.id, className: sel.has(o.id) ? "is-picked" : "" })}
          sig={(o) => `${sel.has(o.id)}|${pickFor === o.id}|${busy}`}
          empty={{ icon: "inventory_2", text: t(q || cat ? "search.nothing" : "ch.offers_empty_all") }}
          footer={next !== null && <div ref={more} className="rows-more"><Spinner /></div>} />
      )}
    </>
  );
}

function ProductPick({ storeId, initial, onPick, onCancel }) {
  const [v, setV] = useState("");
  const { found, active, box, find, findLater, close, listNow, navKey } = useProductFind(async (text) =>
    (await api.get(api.url(`/api/stores/${storeId}/products/find`, { q: text }))).items || []);
  const pick = (p) => { close(); onPick(p); };
  // камера: один товар з цим штрихкодом — одразу привʼязуємо; кілька — список під полем
  const onScan = async (c) => {
    setV(c);
    const l = await find(c);
    if (l.length === 1) { pick(l[0]); return { ok: true, text: t("scan.found", { name: l[0].name }) }; }
    return l.length ? { ok: true, text: c } : { ok: false, text: t("scan.not_found", { code: c }) };
  };
  return (
    <div className="doc-find offer__find" ref={box}>
      <div className="search">
        <span className="ms search__icon" aria-hidden="true">search</span>
        <input className="search__input" type="text" autoFocus autoComplete="off" spellCheck="false" placeholder={t("ch.find_ph", { q: initial })} aria-label={t("ch.link")}
          value={v} onChange={(e) => { setV(e.target.value); findLater(e.target.value); }}
          onKeyDown={async (e) => {
            if (navKey(e)) return;
            if (e.key === "Escape") { e.stopPropagation(); onCancel(); return; }
            if (e.key !== "Enter") return;
            e.preventDefault();
            const { list, fresh } = await listNow(v);
            if (list.length) pick(list[fresh ? active : 0]);
          }} />
        <ScanButton onCode={onScan} />
      </div>
      <button type="button" className="icon-btn" title={t("btn.cancel")} aria-label={t("btn.cancel")} onClick={onCancel}><span className="ms">close</span></button>
      {found && <FindResults found={found} active={active} onLost={close} onPick={pick}>{!found.length && <EmptyNote as="li">{t("search.nothing")}</EmptyNote>}</FindResults>}
    </div>
  );
}
