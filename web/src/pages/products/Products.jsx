// Товари магазину (або складу ?wh=): пошук і скан артикула на сервері, порції під час прокрутки,
// кошик (каса), картка товару, етикетка, фото, опис; зміна ПРРО над таблицею.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Navigate, useSearchParams } from "react-router-dom";
import { api } from "../../lib/api.js";
import { t } from "../../lib/i18n.js";
import { qty as fmtQty, money } from "../../lib/format.js";
import { useApp } from "../../app/state.jsx";
import { useTitle } from "../../app/Layout.jsx";
import { Toolbar, useStore } from "../../app/StoreLayout.jsx";
import { useWide } from "../../lib/phone.js";
import { UnfiscalBar } from "./PrroBar.jsx";
import { ShiftButton } from "../../app/ShiftNav.jsx";
import { ProductModal } from "./ProductModal.jsx";
import { PhotoGallery } from "./PhotoGallery.jsx";
import { ProductInfoModal } from "./ProductInfoModal.jsx";
import LabelModal from "./LabelModal.jsx";
import CartModal from "./cart/CartModal.jsx";
import { ReceiptModal } from "../../components/print/Receipt.jsx";
import { useDesk } from "../../desktop/Desk.jsx";
import { Segmented } from "../../ui/index.js";
import { useCategories } from "../../components/Categories.jsx";
import { FiltersModal, FilterChips, NO_FILTERS, filterCount } from "./ProductFilters.jsx";
import { useReconnect } from "../../lib/net.js";
import { local } from "../../lib/storage.js";
import { useTypeToSearch, SearchBox } from "../../components/SearchBox.jsx";
import { DeskSwitch } from "./cart/DeskSwitch.jsx";
import { ProductList } from "./ProductList.jsx";

const VIEW_KEY = "ebox:products-view";
const KIND_KEY = "ebox:products-kind";   // вкладка «Товари» / «Послуги» (послуга — одиниця «посл»)

// чи можна зараз продавати алкоголь (час — київський; вікно може переходити через північ)
function alcoholNow(alc) {
  if (!alc || alc.from === alc.to) return true;
  const now = new Intl.DateTimeFormat("uk-UA", { timeZone: "Europe/Kyiv", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date());
  return alc.from < alc.to ? now >= alc.from && now < alc.to : now >= alc.from || now < alc.to;
}

// схоже на штрихкод / артикул (без пробілів, щонайменше 4 цифри) — не знайшли такого: сигнал «не знайдено»;
// звичайний пошук за назвою («масло мотул») — без сигналу
const digits = (v) => (v.match(/\d/g) || []).length;
const codeLike = (v) => !/\s/.test(v) && digits(v) >= 4;

const toCart = (c) => ({ ...c, price: parseFloat(c.price), stock: parseFloat(c.stock) });

// mode: "catalog" — «Товари»: каталог (таблиця чи картки, додати / змінити товар, етикетки), без кошика;
//       "sale" — «Продаж»: лише те, що в наявності, плитками; сканер одразу в чек; чек — колонкою праворуч (ПК), вікном (телефон, планшет)
export default function Products({ mode = "catalog" }) {
  const sale = mode === "sale";
  const wide = useWide();
  const { ctx, reload, storeId, wh: whInfo, setCartDock } = useStore();
  const { user, toast } = useApp();
  const [params, setParams] = useSearchParams();
  // товари складу — /warehouses/:id (склад спільний для мережі); старе посилання ?wh= веде туди ж
  const whParam = whInfo ? String(whInfo.id) : "";
  const oldWh = !whInfo && params.get("wh");
  const [rows, setRows] = useState([]);
  const [next, setNext] = useState(null);
  const [meta, setMeta] = useState(null);       // {next_sku, wh, wh_view}
  const [q, setQ] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [flash, setFlash] = useState(null);
  const [catalogVersion, setCatalogVersion] = useState(0);
  const catalog = useMemo(() => new Map(), [storeId]); // eslint-disable-line
  // вікна
  const [productModal, setProductModal] = useState(null);     // {mode, row}
  const [label, setLabel] = useState(null);
  // вигляд списку: таблиця або картки з фото (запам'ятовується на цьому комп'ютері)
  const [viewPref, setView] = useState(() => (local.get(VIEW_KEY) === "cards" ? "cards" : "table"));
  const view = sale ? "cards" : viewPref;
  const pickView = (v) => { setView(v); local.set(VIEW_KEY, v); };
  const [kind, setKind] = useState(() => (local.get(KIND_KEY) === "services" ? "services" : "goods"));
  const kindRef = useRef(kind);
  const [gallery, setGallery] = useState(null);
  const [info, setInfo] = useState(null);
  // кошик — вікно; кнопка з візком показує, скільки в ньому рядків (порожній — не відкривається)
  const [cartOpen, setCartOpen] = useState(false);
  const [cartInfo, setCartInfo] = useState({ n: 0, desk: 1, list: [] });   // рядків на обраному столі, який стіл, усі столи [{ n, count }]
  const [receipt, setReceipt] = useState(null);
  const [justSold, setJustSold] = useState(false);     // чек щойно пробитого продажу — можна друкувати одразу
  const search = useRef(null), cart = useRef(null);
  const seq = useRef(0), loading = useRef(false), nextRef = useRef(null), qRef = useRef("");
  // фільтри (вікно «Фільтри»): категорія ("" — усі, «none» — без категорії, номер — з підкатегоріями), ціна, дата, сортування
  const cats = useCategories(storeId);
  const [filters, setFilters] = useState(NO_FILTERS);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const filtersRef = useRef(NO_FILTERS);
  const cat = filters.cat;
  nextRef.current = next; qRef.current = q;

  const whView = !!meta?.wh_view;
  // кошик — лише на «Продажі»; у каталозі товар у чек не додають (кнопки з візком у рядку немає)
  const canSell = sale && !!ctx.can.sell && !whParam;
  const canAdd = !!ctx.can.product_add, canCost = !!ctx.can.see_cost;
  const sellLocked = ctx.prro.mode !== "off" && (!ctx.prro.shift || ctx.prro.shift.stale);
  // зміна: ПК — у бічній панелі (app/ShiftNav.jsx), телефон — у панелі каси внизу (app/CashDock.jsx)
  const prroOn = canSell && ctx.prro.mode !== "off";
  const hasCats = cats.list?.length > 0;
  // категорії за номером — для колонки «Категорія» (новий об'єкт лише коли змінився список: рядки не перемальовуються)
  const catInfo = useMemo(() => new Map((cats.list || []).map((c) => [c.id, c])), [cats.list]);
  // каса цього ПК обирається у вікні «Відкрити зміну» (app/OpenShift.jsx) — окремої кнопки й запитання при відкритті сторінки немає
  const { desk, modals: deskModals } = useDesk({ storeId, storeName: ctx.store.name, withChip: false });
  useTitle(meta?.wh_view ? meta.wh.name : ctx.store.name);

  const register = useCallback((list) => {
    let changed = false;
    list.forEach((r) => { if (r.cart) { catalog.set(r.id, toCart(r.cart)); changed = true; } });
    if (changed) setCatalogVersion((v) => v + 1);
  }, [catalog]);
  const rowsUrl = (extra) => api.url(`/api/stores/${storeId}/products/rows`, { wh: whParam, kind: kindRef.current, ...(sale ? { instock: 1 } : {}), ...filtersRef.current, ...extra });

  const load = useCallback(async (reset, extra = {}, query = qRef.current) => {
    if (!reset && (loading.current || nextRef.current == null)) return null;
    const my = ++seq.current;
    loading.current = true;
    try {
      const j = await api.get(rowsUrl({ q: query, offset: reset ? 0 : nextRef.current, ...extra }));
      if (my !== seq.current) return null;
      if (!j.ok) { toast(j.error || t("cart.network"), "error"); return null; }
      register(j.rows);
      setRows((old) => (reset ? j.rows : [...old, ...j.rows]));
      setNext(j.next); nextRef.current = j.next;
      if (j.next_sku) setMeta({ next_sku: j.next_sku, next_plu: j.next_plu, wh: j.wh, wh_view: j.wh_view });
      setLoaded(true);
      return j;
    } finally { if (my === seq.current) loading.current = false; }
  }, [storeId, whParam, register, toast]); // eslint-disable-line

  // Свіжі дані всіх уже завантажених рядків, разом: їх стільки ж, тож список лишається на тому самому місці
  // (load(true) залишив би одну першу порцію — і таблиця стрибала б угору)
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  const refreshLoaded = useCallback(async (extra = {}) => {
    const my = ++seq.current;
    loading.current = true;
    try {
      const want = rowsRef.current.length, out = [];
      let offset = 0, more = null, first = null;
      do {
        const j = await api.get(rowsUrl({ q: qRef.current, offset, ...(offset ? {} : extra) }));
        if (my !== seq.current) return;
        if (!j.ok) { toast(j.error || t("cart.network"), "error"); return; }
        first ||= j;
        out.push(...j.rows);
        more = j.next;
        offset = more;
      } while (more != null && out.length < want);
      register(out);
      setRows(out);
      setNext(more); nextRef.current = more;
      if (first.next_sku) setMeta({ next_sku: first.next_sku, next_plu: first.next_plu, wh: first.wh, wh_view: first.wh_view });
      setLoaded(true);
    } finally { if (my === seq.current) loading.current = false; }
  }, [storeId, whParam, register, toast]); // eslint-disable-line

  useEffect(() => {
    setQ(""); qRef.current = ""; setFilters(NO_FILTERS); filtersRef.current = NO_FILTERS; setRows([]); setLoaded(false);
    load(true, { meta: 1 }, ""); cats.load();
  }, [storeId, whParam, mode]); // eslint-disable-line
  const pickKind = (v) => { setKind(v); kindRef.current = v; local.set(KIND_KEY, v); setRows([]); setLoaded(false); load(true); };
  const applyFilters = (f) => { setFilters(f); filtersRef.current = f; setFiltersOpen(false); load(true); };
  useReconnect(() => refreshLoaded({ meta: 1 }));   // зв'язок повернувся — свіжі товари й залишки (з тим самим пошуком і на тому самому місці)
  const loadMore = useCallback(() => load(false), [load]);
  useTypeToSearch(search);

  // після закриття зміни сторінка може відкритися з чеком Z-звіту (?doc=); ?cart=1 — «До оплати» з панелі каси на іншій сторінці
  useEffect(() => {
    const doc = Number(params.get("doc"));
    if (doc) { setReceipt(`/api/stores/${storeId}/prro/docs/${doc}/receipt`); params.delete("doc"); setParams(params, { replace: true }); }
    if (params.get("cart")) { if (canSell) setCartOpen(true); params.delete("cart"); setParams(params, { replace: true }); }
  }, []); // eslint-disable-line
  // панель каси внизу (телефон) бере звідси чек: сума, позиції, стіл — і відкриває кошик
  useEffect(() => { if (canSell) setCartDock?.({ info: cartInfo, open: () => setCartOpen(true) }); }, [cartInfo, canSell]); // eslint-disable-line
  useEffect(() => () => setCartDock?.(null), []); // eslint-disable-line

  // Enter (і сканер): пошук на сервері. Точний артикул (скан штрихкоду) — товар одразу в кошик.
  // → { ok, text }: що вийшло (для сканера камерою — звук удачі / невдачі й підпис)
  const onEnter = async (value) => {
    setQ(value); qRef.current = value;
    const j = await load(true, value ? { scan: 1 } : {}, value);
    // етикетка ваг — одразу в кошик з вагою (окремим рядком)
    if (j?.scale) {
      if (j.scale.error) { toast(j.scale.error, "error"); return { ok: false, alert: true, text: j.scale.error }; }
      const r = j.rows.find((x) => x.id === j.scale.id);
      if (!r) return { ok: false, alert: true, text: t("scan.not_found", { code: value }) };
      if (!canSell) return { ok: true, text: t("scan.found", { name: r.name }) };
      if (sellLocked) { toast(t("prro.bar_closed"), "error"); return { ok: false, alert: true, text: t("prro.bar_closed") }; }
      if (!r.qty_positive) { toast(`${r.name}: ${t("cart.out_of_stock")}`, "error"); return { ok: false, alert: true, text: `${r.name}: ${t("cart.out_of_stock")}` }; }
      if (cart.current?.addLabel(j.scale)) {
        const text = t("scale.added", { name: j.scale.name, qty: fmtQty(j.scale.qty), unit: j.scale.unit });
        toast(text, "success", 2000);
        return { ok: true, text };
      }
      return { ok: false, text: j.scale.name };
    }
    // нічого не знайдено, а в кошику бракує акцизних марок — це марка: до рядка, якому її бракує
    // (марка — щонайменше 8 символів з цифрами: «АААВ123456» чи цифри штрихкоду; помилка в назві товару маркою не стане)
    if (j && !j.sku_id && !j.rows.length && /\d/.test(value) && value.replace(/\s/g, "").length >= 8 && cart.current?.stampsLeft > 0) {
      const res = cart.current.addStamp(value);
      if (res?.error) { toast(res.error, "error"); return { ok: false, alert: true, text: res.error }; }
      if (res) {
        toast(t("excise.stamp_added", res), res.have >= res.need ? "success" : "info", 2500);
        setQ(""); qRef.current = ""; load(true, {}, "");
        return { ok: true, text: t("excise.stamp_added", res) };
      }
      return { ok: false, alert: true, text: t("scan.not_found", { code: value }) };
    }
    // штрихкод (точний збіг артикула) — товар одразу в кошик; ваговий — через вікно «Вага»
    const id = j?.sku_id ?? null;
    const r = id ? j.rows.find((x) => x.id === id) : null;
    if (r) return addToCart(r);
    // код не знайдено: повідомлення й (у SearchBox / сканері камерою) — низький сигнал
    // (повний штрихкод — від 8 цифр — без точного збігу; коротший код — лише коли не знайшлося взагалі нічого)
    const missing = codeLike(value) && (!j?.rows?.length || digits(value) >= 8);
    if (missing) toast(t("scan.not_found", { code: value }), "error");
    return { ok: false, alert: missing, text: t("scan.not_found", { code: value }) };
  };
  const onEscape = (value) => {
    if (!value && !qRef.current) return false;
    setQ(""); qRef.current = "";
    load(true, {}, "");
    return true;
  };

  // → { ok, text } (для сканера камерою); без права продавати — товар лише знайдено
  const addToCart = (r) => {
    if (!canSell) return { ok: true, text: t("scan.found", { name: r.name }) };
    const fail = (text) => { toast(text, "error"); return { ok: false, alert: true, text }; };
    if (sellLocked) return fail(t("prro.bar_closed"));
    if (!r.qty_positive) return fail(`${r.name}: ${t("cart.out_of_stock")}`);
    // алкоголь — лише в дозволені години (налаштування магазину → «Податки»)
    if (r.cart?.alcohol && !alcoholNow(ctx.store.alc)) return fail(t("excise.err_alc_hours", ctx.store.alc));
    // ваговий товар без етикетки — вікно «Вага»; штучний — +1
    if (r.cart?.weighed) cart.current?.weigh(r.id);
    else {
      cart.current?.add(r.id);
      if (r.cart?.excise) toast(t("excise.scan_next", { name: r.name }), "info", 2500);    // далі — сканер на марку
    }
    return { ok: true, text: t("scan.added", { name: r.name }) };
  };

  // після збереження товару — лише його рядок: змінений замінюємо на місці, новий додаємо в кінець
  // (якщо таблицю вже догорнуто до кінця; інакше він з'явиться під час прокрутки)
  const refreshRow = async (id) => {
    const j = await api.get(rowsUrl({ ids: id }));
    const r = j.rows?.[0];
    if (!r) return null;
    register([r]);
    let shown = true;
    setRows((old) => {
      if (old.some((x) => x.id === id)) return old.map((x) => (x.id === id ? r : x));
      if (nextRef.current == null) return [...old, r];
      shown = false;
      return old;
    });
    if (shown) { setFlash(id); setTimeout(() => setFlash((f) => (f === id ? null : f)), 1600); }
    return r;
  };
  const onSaved = async (id, printQty, deletedId, many) => {
    if (deletedId) { setRows((old) => old.filter((x) => x.id !== deletedId)); catalog.delete(deletedId); setCatalogVersion((v) => v + 1); return; }
    if (many) await refreshLoaded();     // варіанти: нові товари й спільні поля в інших рядках
    const r = await refreshRow(id);
    cats.load();                                   // лічильники й нові категорії
    api.get(rowsUrl({ ids: id, meta: 1 })).then((j) => j.next_sku && setMeta({ next_sku: j.next_sku, next_plu: j.next_plu, wh: j.wh, wh_view: j.wh_view }));
    if (printQty != null && r) setLabel({ product: r.label, copies: printQty });
  };
  // дії рядка — через ref: функції щоразу нові, а список не повинен через це перемальовуватися
  const act = useRef({});
  act.current = {
    cart: (r) => addToCart(r), edit: (r) => setProductModal({ mode: "edit", row: r }), label: (r) => setLabel({ product: r.label, copies: 1 }),
    photos: (r) => setGallery(r), info: (r) => setInfo(r),
    // натиснули категорію в рядку — показати товари цієї категорії (ще раз — усі)
    cat: (id) => applyFilters({ ...filtersRef.current, cat: String(id) === filtersRef.current.cat ? "" : String(id) }),
  };
  const onSold = (url) => {
    setJustSold(true);
    setReceipt(url);
    refreshLoaded();               // залишки змінилися; таблиця лишається на місці
    if (prroOn) reload();          // «у касі» в смузі зміни — з цим продажем
  };

  const wh = meta?.wh;
  if (oldWh) return <Navigate to={`/warehouses/${oldWh}`} replace />;
  return (
    <>
      <Toolbar title={whView ? wh?.name : sale ? t("nav.sale") : t("nav.products_short")} sub={whView ? t("nav.warehouses") : ctx.store.name}>
        {/* панель товарів — один рядок: «Додати товар» ліворуч, пошук посередині, праворуч каса (ПК) і кошик */}
        <div className="ptoolbar">
          {/* ліворуч: «Товари» — «Додати товар»; «Продаж» — зміна каси (відкрити / меню відкритої); телефон — зміна в смузі каси внизу */}
          {canAdd && !sale ? <button type="button" className="btn btn--primary ptoolbar__add" data-modal-open="product-modal" title={t("product.add")}
            onClick={() => setProductModal({ mode: "create" })}><span className="ms">add</span>{t("product.add")}</button>
            : <span />}
          {/* пошук і поруч фільтри — одним блоком по центру панелі */}
          <div className="ptoolbar__search">
            <SearchBox inputRef={search} onEnter={onEnter} onEscape={onEscape} onScan={onEnter} className="ptoolbar__find"
              scanExtra={canSell && !sellLocked && cartInfo.n > 0 ? (close) => (
                // сканер камерою: у чеку вже є товари — «До оплати» прямо звідси (закриває камеру й відкриває кошик)
                <div className="scan-pay">
                  <button type="button" className="sell-bar__main is-primary" data-modal-open="cart-modal" onClick={() => { close(); setCartOpen(true); }}>
                    <span className="sell-bar__info"><b>{t("cash.to_pay")}</b><i>{t("cash.lines", { n: cartInfo.n })}{cartInfo.list.length > 1 ? ` · ${t("desk.word")} ${cartInfo.desk}` : ""}</i></span>
                    <span className="sell-bar__sum">{money(cartInfo.total || 0)}<span className="ms">chevron_right</span></span>
                  </button>
                </div>
              ) : undefined} />
            {/* фільтри й сортування: категорія, назва, ціна, дата додавання — значком усередині поля пошуку (усі пристрої) */}
            <button type="button" className={`icon-btn filters-btn${filterCount(filters) ? " is-on" : ""}`} data-filters-open
              aria-label={t("flt.title")} title={t("flt.title")} onClick={() => { cats.load(); setFiltersOpen(true); }}>
              <span className="ms">tune</span>{filterCount(filters) > 0 && <span className="filters-btn__badge">{filterCount(filters)}</span>}</button>
          </div>
          <div className="ptoolbar__end">
            {/* вигляд товарів (таблиця / картки) — ліворуч від каси; на телефоні — у шапці поруч із назвою, лише значки */}
            {!sale && <Segmented name="products-view" value={view} onChange={pickView} className="segmented--icons" ariaLabel={t("view.title")}
              options={[{ value: "table", icon: "table_rows", title: t("view.table"), aria: t("view.table") }, { value: "cards", icon: "grid_view", title: t("view.cards"), aria: t("view.cards") }]} />}
            {/* «Продаж»: зміна каси — праворуч від пошуку (відкрити — з вибором каси / меню відкритої); телефон — у смузі каси внизу */}
            {canSell && <span className="ptoolbar__shift max-md:hidden"><ShiftButton store={ctx} /></span>}
            {canSell && !wide && (() => {
              // кошик — вікно: на кнопці «Стіл N» (куди йдуть товари; саме словом — щоб не плутати з числом товарів) і число рядків на ньому.
              // Відкривається завжди, навіть порожній (там — столи й підказка, як додати товар). Стрілка поруч —
              // список столів: вибрати інший, не відкриваючи кошик, або «Новий стіл»
              const { n, desk: dn } = cartInfo;
              const why = sellLocked ? t("prro.bar_closed") : t("cart.show_desk", { n: dn });
              const btn = (
                <button type="button" className="icon-btn cart-btn cart-btn--desk" data-modal-open="cart-modal" disabled={sellLocked}
                  aria-label={why} title={why} onClick={() => setCartOpen(true)}>
                  <span className="ms">shopping_cart</span>
                  <span className="cart-btn__desk" aria-hidden="true">{t("desk.word")} {dn}</span>
                  {n > 0 && <span className="cart-btn__badge" data-cart-badge>{n > 99 ? "99+" : n}</span>}
                </button>
              );
              return <DeskSwitch info={cartInfo} disabled={sellLocked} canOpen onOpen={() => setCartOpen(true)} onPick={(x) => cart.current?.goDesk(x)} onAdd={() => cart.current?.addDesk()}>{btn}</DeskSwitch>;
            })()}
          </div>
        </div>
      </Toolbar>

      <div className={sale && wide ? "sale" : "sale-off"}>
      <div className="page-scroll">
        {prroOn && <UnfiscalBar ctx={ctx} onChanged={reload} />}
        {/* без заголовка: де ми — видно в бічній панелі, таблиця починається одразу під панеллю кнопок */}
        {/* як вкладки в «Замовленнях»: товари чи послуги */}
        <Segmented name="products-kind" value={kind} onChange={pickKind} ariaLabel={t("pkind.title")} className="pkind"
          options={[{ value: "goods", icon: "inventory_2", label: t("pkind.goods") }, { value: "services", icon: "handyman", label: t("pkind.services") }]} />
        <FilterChips value={filters} cats={cats} onChange={applyFilters} />
        {/* список — окремий компонент: відкрити/сховати кошик чи інше вікно не перемальовує сотні рядків */}
        <ProductList rows={rows} view={view} look={ctx.store.table} hasCodes={!!ctx.store.has_codes} canSell={canSell} catInfo={hasCats ? catInfo : null} catOn={cat} sellLocked={sellLocked} canCost={canCost}
          flash={flash} loaded={loaded} q={q || (filterCount(filters) ? "1" : "")} listKey={`${kind}|${q}|${JSON.stringify(filters)}`} hasNext={next != null} onMore={loadMore} act={act}
          sale={sale} />
      </div>
      {/* чек: на ПК — колонкою праворуч (завжди видно), на телефоні й планшеті — вікном (смуга каси внизу) */}
      {canSell && <CartModal ref={cart} ctx={ctx} user={user} catalog={catalog} catalogVersion={catalogVersion} open={cartOpen && !sellLocked} inline={wide}
        onClose={() => setCartOpen(false)} onSold={onSold} onCount={setCartInfo} desk={desk} />}
      </div>
      {(canAdd || ctx.can.product_edit) && (
        <ProductModal open={!!productModal} mode={productModal?.mode || "create"} row={productModal?.row} ctx={ctx} nextSku={meta?.next_sku} nextPlu={meta?.next_plu}
          wh={whParam} preset={cat && cat !== "none" ? { category_id: cat } : undefined} onClose={() => setProductModal(null)} onSaved={(id, p, del, many) => onSaved(id ?? productModal?.row?.id, p, del, many)} />
      )}
      <FiltersModal open={filtersOpen} value={filters} cats={cats} onApply={applyFilters} onClose={() => setFiltersOpen(false)} />
      <LabelModal target={label} onClose={() => setLabel(null)} storeId={storeId} shop={ctx.store.name} scale={ctx.store.scale} />
      <PhotoGallery open={!!gallery} onClose={() => setGallery(null)} storeId={storeId} productId={gallery?.photo_from || gallery?.id} name={gallery?.name} edit={false} />
      <ProductInfoModal row={info} onClose={() => setInfo(null)} />
      <ReceiptModal url={receipt} storeId={storeId} autoPrint={justSold} onClose={() => { setReceipt(null); setJustSold(false); }} />
      {canSell && deskModals}
    </>
  );
}
