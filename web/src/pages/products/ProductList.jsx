// Список товарів магазину: таблиця або картки (фото, ціни, залишок, кнопки), підвантаження наступних порцій.
import { Fragment, memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { t } from "../../lib/i18n.js";
import { qty as fmtQty } from "../../lib/format.js";
import { photoProps } from "../../lib/photos.js";
import { useVirtual } from "../../lib/virtual.js";
import { EmptyNote, Spinner } from "../../ui/index.js";
import { DataTable, actColumn, useTopOn } from "../../ui/DataTable.jsx";
import { CARD_INLINE, FONT_SIZES, defaultCards, defaultCols } from "@shared/productTable.js";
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
// кнопки товару — однакові в таблиці й на картці: опис, фото, у кошик, змінити, етикетка. Притиснуті праворуч: кнопки,
// якої в товару немає, просто немає — решта займає її місце. photos=false — фото показує сама картка.

function Actions({ r, canSell, sellLocked, onCart, onEdit, onLabel, onPhotos, onInfo, photos = true }) {
  const empty = !r.qty_positive;
  const info = r.description || r.params?.length > 0;
  const why = sellLocked ? t("prro.bar_closed") : empty ? t("cart.out_of_stock") : t("cart.add");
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

// дії рядка / картки — через ref (act.current): функції щоразу нові, а рядки (memo) не повинні через це перемальовуватися
const handlers = (act, r) => ({ onCart: () => act.current.cart(r), onEdit: () => act.current.edit(r), onLabel: () => act.current.label(r),
  onPhotos: () => act.current.photos(r), onInfo: () => act.current.info(r) });

// Картка товару: фото (натиснути — галерея) і поля в порядку з налаштувань магазину («Вигляд товарів» → «Картки»):
// назва, артикул / код / УКТЗЕД / PLU (що стоять поруч — одним рядочком через «·»), категорія, опис, ціни, залишок; кнопки.
// Жирний / курсив поля — класами is-b / is-i. memo: при довантаженні наступної порції решта карток не перемальовується
const kl = (base, c) => (c ? `${base} ${c}` : base);
const FIELD = {
  name: (r, c) => <p className={kl("product-card__name", c)}>{r.name}</p>,
  sku: (r, c) => r.sku, code: (r, c) => r.code, num: (r, c) => (r.number ? `ID ${r.number}` : ""), uktzed: (r, c) => (r.uktzed ? `${t("pcol.h_uktzed")} ${r.uktzed}` : ""),
  plu: (r, c) => (r.plu ? `PLU ${r.plu}` : ""), unit: (r, c) => r.unit_label,
  desc: (r, c) => r.description && <p className={kl("product-card__desc", c)} title={r.description}>{r.description}</p>,
  params: (r, c) => paramsText(r) && <p className={kl("product-card__desc", c)} title={paramsText(r, "\n")}>{paramsText(r)}</p>,
  sale: (r, c) => (r.promo
    // акція: нова ціна, стара закреслена, позначка «−10%» — в один ряд, по центру висоти
    ? <p className={kl("product-card__price product-card__price--promo", c)}><span>{r.promo.price}</span><s className="fg-muted">{r.sale.uah}</s><span className="promo-badge">{r.promo.badge}</span></p>
    : <p className={kl("product-card__price", c)}>{r.sale.uah}{r.label?.weighed && <span className="fg-muted"> / {r.unit_label}</span>}
      {r.market_promo && <span className="product-card__mpromo">{t("promo.market_line", r.market_promo)}</span>}</p>),
  buy: (r, c) => r.purchase && <p className={kl("product-card__buy", c)}>{t("view.purchase", { price: r.purchase.uah })}</p>,
  // увімкнули поле — видно завжди (як колонка таблиці): своя ціна або «як основна»
  market: (r, c) => <p className={kl("product-card__buy", c)}>{t("pcol.h_market")}: {r.market ? r.market.uah : t("product.market_same_short")}</p>,
  qty: (r, c) => (
    <p className={kl(`product-card__qty${r.low ? " qty-low" : ""}`, c)} title={r.low ? t("product.low_stock", { min: fmtQty(r.min) }) : undefined}>
      {r.service ? t("recipe.kind_service") : r.is_recipe ? t("recipe.can_make", { n: fmtQty(r.qty) }) : <>{r.low && <span className="ms">warning</span>}{t("view.stock", { qty: `${fmtQty(r.qty)} ${r.unit_label}` })}</>}
    </p>),
  min: (r, c) => r.min != null && <p className={kl("product-card__buy", c)}>{t("pcol.min_under", { value: `${fmtQty(r.min)} ${r.unit_label}` })}</p>,
};
const cls = (b, i, a) => [b && "is-b", i && "is-i", a && a !== "l" && `al-${a}`].filter(Boolean).join(" ") || undefined;
export const ProductCard = memo(function ProductCard({ r, canSell, sellLocked, flash, act, cats = [], catOn, fields, photo = true }) {
  const { onCart, onEdit, onLabel, onPhotos, onInfo } = handlers(act, r);
  const empty = !r.qty_positive;
  // поля по черзі; поруч стоять «рядочкові» (артикул, код…) — один рядочок; позначки (вага, акциз, виріб) — у першому
  // такому рядочку або під назвою
  const body = [];
  let badges = false;
  const list = (fields || defaultCards().fields).filter(([k, on]) => on && (k !== "buy" || r.purchase));
  for (let n = 0; n < list.length; n++) {
    const [k, , b, i, a] = list[n];
    if (CARD_INLINE.has(k)) {
      const run = [];
      while (n < list.length && CARD_INLINE.has(list[n][0])) { const [kk, , bb, ii] = list[n]; const v = FIELD[kk](r); if (v) run.push(<span key={kk} className={cls(bb, ii)}>{v}</span>); n++; }
      n--;
      const marks = !badges && (r.is_recipe || r.excise || r.label?.weighed);
      if (!run.length && !marks) continue;
      body.push(<p key={`in-${k}`} className={kl("product-card__sku", a && a !== "l" ? `al-${a}` : "")}>{run.flatMap((x, j) => (j ? [<span key={`d${j}`} className="product-card__dot">·</span>, x] : [x]))}{marks && <Badges r={r} />}</p>);
      badges = true;
      continue;
    }
    if (k === "cat") { if (cats.length) body.push(<p key="cat" className={kl("product-card__cat", cls(b, i, a))}><CatChips cats={cats} catOn={catOn} act={act} /></p>); continue; }
    const node = FIELD[k]?.(r, cls(b, i, a));
    if (!node) continue;
    body.push(<Fragment key={k}>{node}</Fragment>);
    if (k === "name" && !list.slice(n + 1).some(([kk]) => CARD_INLINE.has(kk)) && (r.is_recipe || r.excise || r.label?.weighed)) {
      body.push(<p key="badges" className="product-card__sku"><Badges r={r} /></p>);
      badges = true;
    }
  }
  return (
    <article data-product-id={r.id} className={["product-card", empty && "is-empty", flash && "is-flash"].filter(Boolean).join(" ")}>
      {photo && (r.photo
        ? <button type="button" className="product-card__photo" onClick={onPhotos} aria-label={t("photo.view")} title={t("photo.view")}>
            <img {...photoProps(r.photo)} alt="" loading="lazy" decoding="async" />
            {r.photo_count > 1 && <span className="product-card__count"><span className="ms">photo_library</span>{r.photo_count}</span>}
          </button>
        : <span className="product-card__photo product-card__photo--none" aria-hidden="true"><span className="ms">{r.is_recipe ? "blender" : "inventory_2"}</span></span>)}
      <div className="product-card__body">{body}</div>
      <div className="product-card__actions">
        <Actions r={r} canSell={canSell} sellLocked={sellLocked} onCart={onCart} onEdit={onEdit} onLabel={onLabel} onPhotos={onPhotos} onInfo={onInfo} photos={!photo || !r.photo} />
      </div>
    </article>
  );
// категорії порівнюємо за змістом: масив щоразу новий, а картка не має через це перемальовуватися
}, (a, b) => a.r === b.r && a.canSell === b.canSell && a.sellLocked === b.sellLocked && a.flash === b.flash && a.catOn === b.catOn && a.fields === b.fields && a.photo === b.photo
  && a.cats?.map((c) => c.path).join() === b.cats?.map((c) => c.path).join());
// сітка карток: формат (пропорції фото), розмір тексту, шрифт — змінні CSS. Ширина картки — завжди однакова (CSS),
// у налаштуваннях її не змінюють
export function cardsLook(look) {
  const c = look?.cards || defaultCards();
  return {
    className: `product-grid${c.fit === "contain" ? " product-grid--contain" : ""}`,
    style: { "--card-ratio": c.photo === "none" ? "4/3" : c.photo, "--card-size": `${c.size}px`,
      ...(look?.font && look.font !== "Inter" ? { "--card-font": tableLook(look).style["--dt-font"] } : {}) },
    photo: c.photo !== "none",
    fields: c.fields,
  };
}

// категорії товару в рядку / на картці (основна, далі додаткові): натиснути — лише товари цієї категорії.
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

// Картки рядами: на екрані малюємо лише ряди поблизу, тож прокрутка однаково плавна і на десятках, і на тисячах товарів.
// Ширина картки — як у .product-grid (14rem), на телефоні — дві в ряд
const CARD_REM = 14;
// Ряд карток: перемальовується й вимірюється лише коли змінився сам, а не на кожне оновлення списку
const CardRow = memo(function CardRow({ row, cols, className, style, card, measure }) {
  const ref = useMemo(() => (measure ? measure(row.id) : undefined), [measure, row.id]);
  return <section ref={ref} className={`${className} product-grid--row`} style={{ ...style, "--card-cols": cols }}>{row.items.map(card)}</section>;
});
function ProductCards({ rows, className, style, card }) {
  const box = useRef(null);
  const [cols, setCols] = useState(4);
  useLayoutEffect(() => {
    const ro = new ResizeObserver(([e]) => {
      if (window.innerWidth < 640) return setCols(2);
      const gap = window.innerWidth >= 768 ? 24 : 16;
      setCols(Math.max(1, Math.floor((e.contentRect.width + gap) / (CARD_REM * 16 + gap))));
    });
    ro.observe(box.current);
    return () => ro.disconnect();
  }, []);
  const chunks = useMemo(() => {
    const out = [];
    for (let i = 0; i < rows.length; i += cols) out.push({ id: `${cols}:${rows[i].id}`, items: rows.slice(i, i + cols) });
    return out;
  }, [rows, cols]);
  const v = useVirtual(chunks, { estimate: 440, overscan: 1200, min: 8 });
  return (
    <div ref={box}>
      <div ref={v.anchor}>
        {v.top > 0 && <div className="virt-gap" aria-hidden="true" style={{ height: v.top }} />}
        {v.list.map((c) => <CardRow key={c.id} row={c} cols={cols} className={className} style={style} card={card} measure={v.measure} />)}
        {v.bottom > 0 && <div className="virt-gap" aria-hidden="true" style={{ height: v.bottom }} />}
      </div>
    </div>
  );
}

// Кінець списку: підходимо до нього (за 2000px, щоб при швидкій прокрутці порція встигала раніше) — наступна порція. Спостерігача створюємо заново після кожної порції
// і після зміни вигляду (таблиця ↔ картки — новий елемент): якщо кінець усе ще видно, вантажимо далі, а не «крутимо» вічно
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

export function productColumns({ cols, size = FONT_SIZES.def, canSell, sellLocked, canCost, hasCats, hasCode, catOf, catOn, act, slots, fit = true, buttons = true }) {
  const k1 = size / FONT_SIZES.def;      // ширини колонок — у тій самій пропорції, що й текст (фото й кнопки — ні)
  const wOf = (k) => (k === "photo" ? W.photo : Math.round((k === "sale" && !canCost ? 7 : W[k]) * k1 * 100) / 100);
  const until = (r) => (r.promo?.until ? r.promo.until.split("-").reverse().join(".") : null);
  const chip = (r, small) => <CatChips cats={catOf(r)} catOn={catOn} act={act} small={small} />;
  const nBtns = 1 + Object.values(slots).filter(Boolean).length;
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
        <span className={r.low ? "qty-low" : undefined} title={r.low ? t("product.low_stock", { min: fmtQty(r.min) }) : undefined}>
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
    return <Actions r={r} canSell={canSell} sellLocked={sellLocked} onCart={onCart} onEdit={onEdit} onLabel={onLabel} onPhotos={onPhotos} onInfo={onInfo} />;
  }, { sr: t("product.edit") }));
  // мінімальна ширина таблиці (rem, при масштабі 1): назва + усі колонки + кнопки + відступи країв
  list.minWidth = Math.round((NAME_MIN * k1 + keys.reduce((s, x) => s + wOf(x), 0) + (buttons ? btnsW(nBtns) : 0) + 3) * 100) / 100;
  return list;
}

// Список товарів (таблиця або картки). memo: перемальовується лише коли змінились самі товари, вигляд чи колонки
// Плитка «Продажу»: назва, ціна, залишок; натиснути — у чек (ваговий — вікно «Вага»). Лише те, що є в наявності (сервер)
const SaleTile = memo(function SaleTile({ r, sellLocked, flash, act }) {
  const weighed = r.label?.weighed;
  return (
    <button type="button" data-product-id={r.id} className={`sale-tile${flash ? " is-flash" : ""}`} disabled={sellLocked || !r.cart}
      onClick={() => act.current.cart(r)} title={r.name}>
      <span className="sale-tile__top">
        <span className="sale-tile__name">{r.name}</span>
        {weighed && <span className="sale-tile__tag">{r.unit_label}</span>}
      </span>
      <span className="sale-tile__foot">
        <b className="sale-tile__price">{r.promo ? r.promo.price : r.sale.uah}{weighed && <span className="fg-muted"> / {r.unit_label}</span>}</b>
        <span className={`sale-tile__qty${r.low ? " is-low" : ""}`}>{r.service ? t("recipe.kind_service") : r.is_recipe ? "" : `${fmtQty(r.qty)} ${r.unit_label}`}</span>
      </span>
    </button>
  );
}, (a, b) => a.r === b.r && a.sellLocked === b.sellLocked && a.flash === b.flash);

export const ProductList = memo(function ProductList({ rows, view, look, hasCodes, canSell, sellLocked, canCost, flash, loaded, q, listKey, hasNext, onMore, act, catInfo, catOn, sale }) {
  // усі категорії товару: основна першою, далі додаткові
  const catOf = (r) => (catInfo ? [r.category_id, ...(r.extra_categories || [])].map((id) => id && catInfo.get(id)).filter(Boolean) : []);
  const more = <MoreRows hasNext={hasNext} onMore={onMore} count={rows.length} />;
  const slots = useMemo(() => ({
    info: rows.some((r) => r.description || r.params?.length > 0), photo: rows.some((r) => r.photo_count > 0),
    cart: canSell && rows.some((r) => r.cart), edit: rows.some((r) => r.form),
  }), [rows, canSell]);
  const hasCode = useMemo(() => hasCodes || rows.some((r) => r.code), [rows, hasCodes]);
  const empty = { icon: q ? "search_off" : "inventory_2", text: t(q ? "search.nothing" : "product.empty") };
  const cardsBox = useRef(null);
  useTopOn(listKey, cardsBox);
  // «Продаж»: плитки в сітці на всю ширину колонки товарів
  if (sale) {
    return (
      <div className="product-scroll" ref={cardsBox}>
        <div className="sale-grid">
          {rows.map((r) => <SaleTile key={r.id} r={r} sellLocked={sellLocked} flash={flash === r.id} act={act} />)}
        </div>
        {loaded && !rows.length && <EmptyNote icon={q ? "search_off" : "inventory_2"} big>{t(q ? "search.nothing" : "sale.empty")}</EmptyNote>}
        {more}
      </div>
    );
  }
  if (view === "cards") {
    const cv = cardsLook(look);
    return (
      <div className="product-scroll" ref={cardsBox}>
        <ProductCards rows={rows} className={cv.className} style={cv.style} card={(r) => (
          <ProductCard key={r.id} r={r} canSell={canSell} sellLocked={sellLocked} flash={flash === r.id} act={act} cats={catOf(r)} catOn={catOn}
            fields={cv.fields} photo={cv.photo} />
        )} />
        {loaded && !rows.length && <EmptyNote icon={empty.icon} big>{empty.text}</EmptyNote>}
        {more}
      </div>
    );
  }
  // таблиця: тисячі товарів — малюємо лише рядки на екрані. Колонка кнопок — завширшки під ті кнопки, що є хоч в одному рядку
  // вигляд (шрифт, розмір, жирний) — змінні CSS на картці таблиці: рядки через це не перемальовуються
  const { className, style } = tableLook(look);
  const columns = productColumns({ cols: look?.cols, size: look?.size, canSell, sellLocked, canCost, hasCats: !!catInfo, hasCode, catOf, catOn, act, slots });
  return (
    <DataTable label={t("nav.products")} data-products-table ownAlign virtual estimate={60} rows={rows} scrollKey={listKey} className={className} style={style}
      columns={columns} minWidth={columns.minWidth} shrink={0.85}
      rowProps={(r) => ({ "data-product-id": r.id, className: [!r.qty_positive && "is-empty", flash === r.id && "is-flash"].filter(Boolean).join(" ") })}
      sig={(r) => `${flash === r.id}|${catOf(r).map((c) => c.path).join(",")}|${catOn || ""}|${canSell}|${sellLocked}`}
      empty={loaded ? empty : null} footer={more} />
  );
});
