// Список товарів магазину — таблиця (і на «Товарах», і на «Продажі»): фото, ціни, залишок, кнопки; підвантаження наступних порцій.
import { memo, useEffect, useMemo, useRef } from "react";
import { t } from "../../lib/i18n.js";
import { qty as fmtQty } from "../../lib/format.js";
import { photoProps } from "../../lib/photos.js";
import { Spinner } from "../../ui/index.js";
import { DataTable, actColumn } from "../../ui/DataTable.jsx";
import { FONT_SIZES, defaultCols, defaultSaleCols } from "@shared/productTable.js";
import { tableLook } from "../../lib/fonts.js";

function Money({ m }) {
  return <>{m.uah}{m.orig && <span className="dt-sub">{m.orig}</span>}</>;
}

// позначки товару: виріб, підакцизний, ваговий
function Badges({ r }) {
  return (
    <>
      {r.is_recipe && <> <span className="recipe-badge" title={t("recipe.badge_hint")}><span className="ms">blender</span>{t("recipe.badge")}</span></>}
      {r.excise && <> <span className="excise-badge" title={t("excise.badge_hint")}><span className="ms">approval</span>{t("excise.badge")}</span></>}
      {r.label?.weighed && <> <span className="weight-badge" title={t("weigh.badge_hint")}><span className="ms">scale</span>{t("weigh.badge")}</span></>}
    </>
  );
}
// кнопки товару: опис, фото, у кошик, змінити, етикетка. Притиснуті праворуч: кнопки, якої в товару немає, просто немає —
// решта займає її місце

function Actions({ r, canSell, sellLocked, onCart, onEdit, onLabel, onPhotos, onInfo, photos = true, cartOnly = false, sellNegative = false }) {
  const empty = !r.qty_positive && !sellNegative;
  const info = r.description || r.params?.length > 0;
  const why = sellLocked ? t("prro.bar_closed") : empty ? t("cart.out_of_stock") : t("cart.add");
  // «Продаж»: лише «У кошик» — таблиця поруч із чеком вміщується без прокрутки вбік
  if (cartOnly) return <div className="act-btns">{canSell && r.cart && <button type="button" className="icon-btn icon-btn--accent" data-add-to-cart disabled={sellLocked || empty} title={why} aria-label={why} onClick={onCart}><span className="ms">add_shopping_cart</span></button>}</div>;
  return (
    <div className="act-btns">
      {info && <button type="button" className="icon-btn" aria-label={t("product.info")} title={t("product.info")} onClick={onInfo}><span className="ms">info</span></button>}
      {photos && r.photo_count > 0 && <button type="button" className="icon-btn" aria-label={t("photo.view")} title={`${t("photo.view")} (${r.photo_count})`} onClick={onPhotos}><span className="ms">photo_library</span></button>}
      {canSell && r.cart && <button type="button" className="icon-btn icon-btn--accent" data-add-to-cart disabled={sellLocked || empty} title={why} aria-label={why} onClick={onCart}><span className="ms">add_shopping_cart</span></button>}
      {r.form && <button type="button" className="icon-btn" data-edit-product aria-label={t("product.edit")} title={t("product.edit")} onClick={onEdit}><span className="ms">edit</span></button>}
      {/* ваговий товар: «зважити» — етикетка з вагою, сумою й штрихкодом для каси */}
      <button type="button" className="icon-btn" aria-label={t(r.label.weighed ? "scale.label_btn" : "label.print")} title={t(r.label.weighed ? "scale.label_btn" : "label.print")}
        onClick={onLabel}><span className="ms">{r.label.weighed ? "scale" : "print"}</span></button>
    </div>
  );
}

// дії рядка — через ref (act.current): функції щоразу нові, а рядки (memo) не повинні через це перемальовуватися
const handlers = (act, r) => ({ onCart: () => act.current.cart(r), onEdit: () => act.current.edit(r), onLabel: () => act.current.label(r),
  onPhotos: () => act.current.photos(r), onInfo: () => act.current.info(r) });


// категорії товару в рядку (основна, далі додаткові): натиснути — лише товари цієї категорії.
// catOn — обрана у фільтрі категорія (рядок id): її плашка підсвічена
function CatChips({ cats, catOn, act, small = false }) {
  if (!cats.length) return small ? null : <span className="cat-chip cat-chip--none">—</span>;
  const chips = cats.map((cat) => {
    const on = !!catOn && String(cat.id) === catOn;
    return (
      <button key={cat.id} type="button" className={`cat-chip${on ? " is-on" : ""}${small ? " cat-chip--sm" : ""}`} title={on ? t("cat.show_all") : t("cat.show_only", { name: cat.path })}
        onClick={(e) => { e.stopPropagation(); act.current.cat(cat.id); }}><span className="ms">folder</span><span>{cat.name}</span></button>
    );
  });
  return chips.length > 1 ? <span className="cat-chips">{chips}</span> : chips[0];
}

// Кінець списку: підходимо до нього (за 2000px, щоб при швидкій прокрутці порція встигала раніше) — наступна порція. Спостерігача створюємо заново після кожної порції
// і після зміни списку: якщо кінець усе ще видно, вантажимо далі, а не «крутимо» вічно
function MoreRows({ hasNext, onMore, count }) {
  const ref = useRef(null);
  useEffect(() => {
    const el = ref.current;
    if (!hasNext || !el) return undefined;
    // гортається не вікно, а картка таблиці чи сторінка — відступ рахуємо від неї
    let root = el.parentElement;
    while (root && !/auto|scroll/.test(getComputedStyle(root).overflowY)) root = root.parentElement;
    const io = new IntersectionObserver((en) => { if (en.some((x) => x.isIntersecting)) onMore(); }, { root, rootMargin: "2000px 0px" });
    io.observe(el);
    return () => io.disconnect();
  }, [hasNext, onMore, count]);
  return <div className="rows-more" ref={ref} hidden={!hasNext}><Spinner /></div>;
}

// Колонки таблиці товарів: які й у якому порядку — з налаштувань магазину («Вигляд товарів», shared/productTable.js);
// більший текст — ширші колонки. Колонки не ховаються ніколи: з ширин нижче рахується мінімальна ширина таблиці
// (minWidth) — тісніше таблиця трохи зменшується, а далі гортається вбік.
const W = { photo: 4.5, num: 3.25, sku: 9.75, code: 8, cat: 10.5, unit: 4.5, uktzed: 7, plu: 4.25, desc: 12, params: 12, buy: 7, sale: 7.75, market: 8, qty: 6.25, min: 6.5 };
// назва — завжди повна (переноситься, рядок росте): місця під неї — не менше NAME_MIN
const NAME_MIN = 12;
const btnsW = (n) => n * 2 + Math.max(0, n - 1) * 0.125 + 0.625 + 1.5;
const dash = <span className="fg-muted">—</span>;
const paramsText = (r, sep = " · ") => (r.params || []).map(([k, v]) => `${k}: ${v}`).join(sep);

export function productColumns({ cols, size = FONT_SIZES.def, canSell, sellLocked, canCost, hasCats, hasCode, catOf, catOn, act, slots, fit = true, buttons = true, cartOnly = false, sellNegative = false }) {
  const k1 = size / FONT_SIZES.def;      // ширини колонок — у тій самій пропорції, що й текст (фото й кнопки — ні)
  const wOf = (k) => (k === "photo" ? W.photo : Math.round((k === "sale" && !canCost ? 7 : W[k]) * k1 * 100) / 100);
  const until = (r) => (r.promo?.until ? r.promo.until.split("-").reverse().join(".") : null);
  const chip = (r, small) => <CatChips cats={catOf(r)} catOn={catOn} act={act} small={small} />;
  const nBtns = cartOnly ? 1 : 1 + Object.values(slots).filter(Boolean).length;
  const ALL = {
    photo: { head: null, sr: t("pcol.photo"), cls: "dt-c--photo", render: (r) => (r.photo
      ? <button type="button" className="thumb thumb--btn" onClick={() => act.current.photos(r)} aria-label={t("photo.view")} title={t("photo.view")}><img {...photoProps(r.photo)} alt="" loading="lazy" decoding="async" /></button>
      : <span className="thumb" aria-hidden="true"><span className="ms">{r.is_recipe ? "blender" : "image"}</span></span>) },
    num: { head: t("product.id"), cardHide: true, render: (r) => <span className="nums fg-muted">{r.number}</span> },
    sku: { head: t("product.sku"), into: "name", render: (r) => <span className="dt-strong truncate">{r.sku}</span>, under: (r) => <span className="nums">{r.sku}</span> },
    code: { head: t("pcol.h_code"), into: "name", render: (r) => (r.code ? <span className="truncate" title={r.code}>{r.code}</span> : dash),
      under: (r) => r.code && <span title={t("product.code")}>{r.code}</span> },
    cat: { head: t("cat.title"), into: "name", render: (r) => chip(r, false), under: (r) => chip(r, true) },
    unit: { head: t("pcol.h_unit"), render: (r) => <span className="fg-muted">{r.unit_label}</span> },
    uktzed: { head: t("pcol.h_uktzed"), into: "name", render: (r) => (r.uktzed ? <span className="nums">{r.uktzed}</span> : dash),
      under: (r) => r.uktzed && <span className="nums">{t("pcol.h_uktzed")} {r.uktzed}</span> },
    plu: { head: t("pcol.h_plu"), into: "name", render: (r) => (r.plu ? <span className="nums">{r.plu}</span> : dash),
      under: (r) => r.plu && <span className="nums">PLU {r.plu}</span> },
    desc: { head: t("pcol.h_desc"), into: "name", render: (r) => (r.description ? <span className="dt-clamp" title={r.description}>{r.description}</span> : dash),
      under: (r) => r.description && <span className="dt-under" title={r.description}>{r.description}</span> },
    params: { head: t("pcol.h_params"), into: "name", render: (r) => (paramsText(r) ? <span className="dt-clamp" title={paramsText(r, "\n")}>{paramsText(r)}</span> : dash),
      under: (r) => paramsText(r) && <span className="dt-under" title={paramsText(r, "\n")}>{paramsText(r)}</span> },
    buy: { head: t("product.purchase_price"), into: "sale", render: (r) => r.purchase && <Money m={r.purchase} />,
      under: (r) => r.purchase && <span title={t("view.purchase_hint")}>{t("view.purchase_short", { price: r.purchase.uah })}</span> },
    sale: { head: t("product.sale_price"), render: (r) => (r.promo ? (
      // акція: нова ціна, стара — закреслена, позначка «−10%» і дата закінчення
      // нова ціна, під нею — стара закреслена і поруч позначка «−10%» (по центру того ж рядка)
      <span className="dt-promo" title={until(r) ? t("promo.until", { date: until(r) }) : t("promo.title")}>
        <span>{r.promo.price}</span>
        <span className="dt-promo__old"><s>{r.sale.uah}</s><span className="promo-badge">{r.promo.badge}</span></span>
      </span>
    ) : <span className="dt-strong"><Money m={r.sale} />{r.market_promo && <span className="dt-sub dt-sub--promo">{t("promo.market_line", r.market_promo)}</span>}</span>) },
    // додаткова ціна: своя — сума; немає — «як основна»; тісно — під ціною продажу
    market: { head: t("pcol.h_market"), into: "sale", render: (r) => (r.market ? <Money m={r.market} /> : <span className="fg-muted">{t("product.market_same_short")}</span>),
      under: (r) => r.market && <span title={t("product.market_price")}>{t("pcol.h_market")}: {r.market.uah}</span> },
    qty: { head: t("product.quantity"), render: (r) => (r.service ? <span className="fg-muted">{t("recipe.kind_service")}</span> : r.is_recipe
      ? <span title={t("recipe.can_make_hint")}>{t("recipe.can_make", { n: fmtQty(r.qty) })}</span>
      : <>
        <span className={r.low || Number(r.qty) < 0 ? "qty-low" : undefined} title={r.low ? t("product.low_stock", { min: fmtQty(r.min) }) : undefined}>
          {r.low && <span className="ms">warning</span>}{fmtQty(r.qty)} {r.unit_label}</span>
        {r.network_qty !== undefined && <span className="dt-sub" title={r.network_title}>{t("product.network_stock", { value: fmtQty(r.network_qty) })}</span>}
      </>) },
    min: { head: t("pcol.h_min"), into: "qty", render: (r) => (r.min != null ? <span className="nums fg-muted">{fmtQty(r.min)} {r.unit_label}</span> : dash),
      under: (r) => r.min != null && <span className="nums">{t("pcol.min_under", { value: `${fmtQty(r.min)} ${r.unit_label}` })}</span> },
  };
  // лише увімкнені й доречні: закупівлю бачить не кожен, категорії — коли вони є, код — коли хоч один товар його має
  const skip = { buy: !canCost, cat: !hasCats, code: !hasCode };
  const on = (cols || defaultCols()).filter(([k, v]) => k === "name" || (v && !skip[k] && ALL[k]));
  // жирний / курсив колонки — класом клітинки; перейшла під назву — тим самим класом на її рядочку (subCls)
  const styleOf = (b, i) => [b && "is-b", i && "is-i"].filter(Boolean).join(" ");
  const st = Object.fromEntries(on.map(([k, , b, i]) => [k, styleOf(b, i)]));
  const al = Object.fromEntries(on.map(([k, , , , a]) => [k, a || "c"]));      // вирівнювання: шапка й клітинки
  // Колонки НЕ ховаються: потрібна ширина = назва + кнопки + усі колонки. Тісніше — таблиця трохи зменшується
  // (--dt-k, не дрібніше 85 %), а далі гортається вбік (DataTable minWidth). Ширини — множаться на --dt-k разом із текстом
  const keys = on.map(([k]) => k).filter((k) => k !== "name");
  const scaled = (rem) => `calc(${rem}rem * var(--dt-k, 1))`;
  const list = on.map(([k]) => (k === "name"
    ? { key: "name", head: t("product.name"), w: "minmax(0, 1fr)", places: true, align: al.name, cls: st.name || undefined, render: (r, moved) => <>
      <span className="dt-name" title={r.name}>{r.name}</span>
      {(moved.length > 0 || r.is_recipe || r.excise || r.label?.weighed) && <span className="dt-moved">{moved}<Badges r={r} /></span>}
    </> }
    : { key: k, ...ALL[k], align: al[k], cls: [ALL[k].cls, st[k]].filter(Boolean).join(" ") || undefined, subCls: st[k] || undefined,
      w: scaled(wOf(k)) }));
  if (buttons) list.push(actColumn(nBtns, (r) => {
    const { onCart, onEdit, onLabel, onPhotos, onInfo } = handlers(act, r);
    return <Actions r={r} canSell={canSell} sellLocked={sellLocked} onCart={onCart} onEdit={onEdit} onLabel={onLabel} onPhotos={onPhotos} onInfo={onInfo} cartOnly={cartOnly} sellNegative={sellNegative} />;
  }, { sr: t("product.edit") }));
  // мінімальна ширина таблиці (rem, при масштабі 1): назва + усі колонки + кнопки + відступи країв
  list.minWidth = Math.round((NAME_MIN * k1 + keys.reduce((s, x) => s + wOf(x), 0) + (buttons ? btnsW(nBtns) : 0) + 3) * 100) / 100;
  return list;
}

// Список товарів — таблиця. memo: перемальовується лише коли змінились самі товари чи колонки.
// sale — сторінка «Продаж»: лише те, що в наявності (сервер), кнопка «У кошик» у кожному рядку
export const ProductList = memo(function ProductList({ rows, look, sellNegative = false, hasCodes, canSell, sellLocked, canCost, flash, loaded, q, listKey, hasNext, onMore, act, catInfo, catOn, sale }) {
  // усі категорії товару: основна першою, далі додаткові
  const catOf = (r) => (catInfo ? [r.category_id, ...(r.extra_categories || [])].map((id) => id && catInfo.get(id)).filter(Boolean) : []);
  const more = <MoreRows hasNext={hasNext} onMore={onMore} count={rows.length} />;
  const slots = useMemo(() => ({
    info: rows.some((r) => r.description || r.params?.length > 0), photo: rows.some((r) => r.photo_count > 0),
    cart: canSell && rows.some((r) => r.cart), edit: rows.some((r) => r.form),
  }), [rows, canSell]);
  const hasCode = useMemo(() => hasCodes || rows.some((r) => r.code), [rows, hasCodes]);
  const empty = { icon: q ? "search_off" : "inventory_2", text: t(q ? "search.nothing" : sale ? "sale.empty" : "product.empty") };
  // тисячі товарів — малюємо лише рядки на екрані. Колонка кнопок — завширшки під ті кнопки, що є хоч в одному рядку;
  // вигляд (шрифт, розмір, жирний) — змінні CSS на картці таблиці: рядки через це не перемальовуються
  const { className, style } = tableLook(look);
  // «Продаж» — свій набір колонок (налаштування магазину → «Вигляд товарів» → «Продаж»): за замовчуванням артикул, код, назва, ціна, залишок
  const cols = sale ? look?.sale_cols || defaultSaleCols() : look?.cols;
  const columns = productColumns({ cols, size: look?.size, canSell, sellLocked, canCost, hasCats: !!catInfo, hasCode, catOf, catOn, act, slots, cartOnly: !!sale, sellNegative });
  return (
    <DataTable label={t("nav.products")} data-products-table ownAlign virtual estimate={60} rows={rows} scrollKey={listKey} className={className} style={style}
      columns={columns} minWidth={columns.minWidth} shrink={0.85}
      rowProps={(r) => ({ "data-product-id": r.id, className: [!r.qty_positive && "is-empty", flash === r.id && "is-flash"].filter(Boolean).join(" ") })}
      sig={(r) => `${flash === r.id}|${catOf(r).map((c) => c.path).join(",")}|${catOn || ""}|${canSell}|${sellLocked}`}
      empty={loaded ? empty : null} footer={more} />
  );
});
