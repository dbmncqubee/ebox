// Вікно товару (нового й наявного) — як вікно налаштувань: розділи зліва, вміст розділу справа, одна кнопка збереження.
// Основне · Ціни · Залишок (склад виробу) · Характеристики · Варіанти · Бонуси й акція.
import { useEffect, useRef, useState } from "react";
import { api } from "../../lib/api.js";
import { t, unitLabel } from "../../lib/i18n.js";
import { money as fmtMoney } from "../../lib/format.js";
import { useApp } from "../../app/state.jsx";
import { ComboField, Modal, Segmented, SelectField, Setting, SideNav, Switch, TextField } from "../../ui/index.js";
import { UNITS, WHOLE_UNITS } from "@shared/data.js";
import { WEIGHT_UNITS } from "@shared/scale.js";
import { needsStamps } from "@shared/excise.js";
import { VAT_RATES, VAT_CODES } from "@shared/vat.js";
import { useSuppliers } from "../stock/SupplierModal.jsx";
import { CategorySelect, useCategories } from "../../components/Categories.jsx";
import { ParamsEditor } from "./Params.jsx";
import { VariantsBox, variantBody } from "./VariantsBox.jsx";
import UktzedField from "./UktzedField.jsx";
import { local } from "../../lib/storage.js";
import { useForm } from "../../lib/form.js";
import { RecipeBox } from "./RecipeBox.jsx";
import { PhotoGallery } from "./PhotoGallery.jsx";
import { ScanButton } from "../../components/CameraScanner.jsx";

export const CURRENCIES = [{ value: "UAH", label: "₴ UAH" }, { value: "USD", label: "$ USD" }];
const UNIT_OPTIONS = UNITS.map((u) => ({ value: u, label: unitLabel(u) }));
const WHOLE_OPTIONS = UNIT_OPTIONS.filter((o) => WHOLE_UNITS.has(o.value));    // підакцизний — лише поштучно
const WEIGHT_OPTIONS = UNIT_OPTIONS.filter((o) => WEIGHT_UNITS.has(o.value));   // ваговий — кг або г
const PLAIN_OPTIONS = UNIT_OPTIONS.filter((o) => !WEIGHT_UNITS.has(o.value) && o.value !== "service");   // звичайний товар — без кг і г («Ваговий») і без «посл» («Послуга»)
// «Що це»: товар, ваговий (кг / г — етикетка з вагою, вікно «Вага» в кошику), підакцизний (алкоголь, тютюн — з марками) або виріб
const KINDS = [["product", "inventory_2", "recipe.kind_product"], ["service", "handyman", "recipe.kind_service"], ["weighed", "scale", "weigh.kind"], ["excise", "approval", "excise.kind"], ["recipe", "blender", "recipe.kind_recipe"]];
const EMPTY = { sku: "", code: "", name: "", purchase_price: "", purchase_currency: "UAH", sale_price: "", sale_currency: "UAH",
  market_same: true, market_price: "", market_currency: "UAH", quantity: "0", unit: "pcs",
  min_stock: "1", description: "", bonus_mode: "inherit", bonus_value: "0", bonus_when: "always", promo_mode: "none", promo_value: "0", promo_scope: "both",
  promo_from: "", promo_to: "", kind: "product", recipe: "[]", supplier_id: "", category_id: "", extra_categories: [], params: "[]", uktzed: "", excise: false, plu: "", vat: "" };
const printKey = (mode) => "ebox-lite:print-after:" + mode;
// помилка поля → розділ, де воно лежить: відкриваємо його, щоб помилку було видно
const FIELD_TAB = { purchase_price: "price", sale_price: "price", market_price: "price", vat: "price",
  quantity: "stock", min_stock: "stock", unit: "stock", plu: "stock", recipe: "stock", params: "params", variant_options: "variants",
  bonus_mode: "extra", bonus_value: "extra", bonus_when: "extra", promo_mode: "extra", promo_value: "extra", promo_scope: "extra", promo_from: "extra", promo_to: "extra" };

// mode: "create" | "edit"; product — рядок таблиці (row.form) для редагування
// preset — початкові поля нового товару (наприклад, назва чи штрихкод із пошуку в приході)
export function ProductModal({ open, mode, row, ctx, nextSku, nextPlu, wh, preset, onClose, onSaved }) {
  const scaleOn = !!ctx.store.scale_on;
  const { toast, confirm, closeConfirm, withBusy } = useApp();
  const storeId = ctx.store.id;
  const rate = parseFloat(ctx.store.rate) || 0;
  const seeCost = !!ctx.can.see_cost;
  const { f, setF, set, setErrors, err, bind } = useForm(EMPTY);
  const [busy, setBusy] = useState(false);
  const [printAfter, setPrintAfter] = useState(false);
  const [conflict, setConflict] = useState(null);
  const [gallery, setGallery] = useState(false);
  const [queue, setQueue] = useState([]);            // фото нового товару: лише в пам'яті браузера, на сервер — після створення товару
  const queueRef = useRef(queue);
  queueRef.current = queue;
  const dropQueue = () => { queueRef.current.forEach((p) => URL.revokeObjectURL(p.url)); setQueue([]); };
  const [uploading, setUploading] = useState(false);
  const [variants, setVariants] = useState(null);    // блок «Варіанти»: null — товар без варіантів
  const [tab, setTab] = useState("main");
  const [catDraft, setCatDraft] = useState(false);   // порожній рядок категорії, коли категорій ще немає
  const sup = useSuppliers(storeId, "product-supplier-modal", set("supplier_id"));
  const cats = useCategories(storeId);
  const formRef = useRef(null);
  useEffect(() => {
    if (!open) return;
    setErrors({});
    setVariants(null);
    setTab("main");
    setCatDraft(false);
    sup.load();
    cats.load();
    setPrintAfter(local.get(printKey(mode)) === "1");
    setF(mode === "edit" && row ? { ...EMPTY, ...row.form, on_conflict: "" } : { ...EMPTY, sku: nextSku || "", plu: scaleOn && nextPlu ? String(nextPlu) : "", ...preset, on_conflict: "" });
  }, [open, mode, row, nextSku]); // eslint-disable-line react-hooks/exhaustive-deps
  // вікно закрили (товар створено чи ні) — фото з пам'яті прибираємо, на сервері від них нічого не лишається
  useEffect(() => { if (!open) { dropQueue(); setGallery(false); } }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => queueRef.current.forEach((p) => URL.revokeObjectURL(p.url)), []);
  // ціна закупівлі / продажу: сума + валюта, під полем — у гривнях за курсом
  const price = (kind, extra = {}) => (
    <ComboField label={t(`product.${kind}_price`)} value={f[`${kind}_price`]} onChange={set(`${kind}_price`)} error={err(`${kind}_price`)} hint={perUnit}
      moneyHint={hint(f[`${kind}_price`], f[`${kind}_currency`])} inputProps={{ type: "number", step: "0.01", min: "0", inputMode: "decimal", placeholder: "0.00", ...extra }}
      select={{ value: f[`${kind}_currency`], onChange: set(`${kind}_currency`), options: CURRENCIES, ariaLabel: t("product.currency") }} />
  );
  // на яку ціну акція — завжди одна з дозволених: ціни однакові — «обидві», окрема додаткова — основна чи додаткова
  const scope = f.market_same ? "both" : f.promo_scope === "both" ? "main" : f.promo_scope;
  const recipe = (() => { try { return JSON.parse(f.recipe || "[]"); } catch { return []; } })();
  const setRecipe = (items) => setF((x) => ({ ...x, recipe: JSON.stringify(items) }));
  // категорії — один список рядків (перша — основна); можна прибрати всі: товар без категорії
  const catRows = f.category_id || catDraft || f.extra_categories.length ? [f.category_id, ...f.extra_categories] : [];
  const setCats = (list) => {
    setCatDraft(list.length > 0 && !list[0]);
    setF((x) => ({ ...x, category_id: list[0] || "", extra_categories: list.slice(1) }));
  };
  const isRecipe = f.kind === "recipe";
  // ваговий — це звичайний товар з одиницею кг або г (окремого поля в базі немає)
  // послуга — одиниця «посл»: без складу (залишку й мінімуму немає, продається завжди)
  const view = isRecipe ? "recipe" : f.excise ? "excise" : WEIGHT_UNITS.has(f.unit) ? "weighed" : f.unit === "service" ? "service" : "product";
  const pickKind = (k) => {
    if ((k === "recipe" && tab === "variants") || (k === "service" && tab === "stock")) setTab("main");    // у виробу варіантів, у послуги складу немає
    setF((x) => ({
      ...x, kind: k === "recipe" ? "recipe" : "product", excise: k === "excise",
      ...(k === "recipe" ? { purchase_currency: "UAH" } : {}),
      ...(k === "excise" && !WHOLE_UNITS.has(x.unit) ? { unit: "pcs" } : {}),
      ...(k === "weighed" && !WEIGHT_UNITS.has(x.unit) ? { unit: "kg" } : {}),
      ...(k === "service" ? { unit: "service", quantity: "0" } : {}),
      ...((k === "product" || k === "excise" || k === "weighed") && x.unit === "service" ? { unit: k === "weighed" ? "kg" : "pcs" } : {}),
      ...(k === "product" && WEIGHT_UNITS.has(x.unit) ? { unit: "pcs" } : {}),
    }));
  };
  // підакцизний: алкоголь і тютюн — поштучно (марка на одиницю); пальне, електроенергія тощо — будь-які одиниці
  const stamps = view === "excise" && (!f.uktzed || needsStamps(String(f.uktzed).replace(/\D/g, "")));
  const unitOptions = view === "excise" ? (stamps ? WHOLE_OPTIONS : UNIT_OPTIONS) : view === "weighed" ? WEIGHT_OPTIONS : PLAIN_OPTIONS;
  const perUnit = view === "weighed" ? t("weigh.per_unit", { unit: unitLabel(f.unit) }) : "";

  const hint = (amount, cur) => {
    const a = parseFloat(String(amount).replace(",", "."));
    return cur === "USD" && !isNaN(a) ? t("product.rate_hint", { value: fmtMoney(a * rate), rate }) : "";
  };
  const submit = async (e, extra = {}) => {
    e?.preventDefault();
    setBusy(true); setErrors({});
    const chosen = catRows.filter(Boolean);    // порожні рядки не рахуються; перша обрана — основна
    const body = { ...f, ...extra, category_id: chosen[0] || "", extra_categories: chosen.slice(1), recipe: JSON.stringify(recipe.map((it) => ({ id: it.id, qty: it.qty }))), ...variantBody(isRecipe ? null : variants) };
    const url = mode === "edit" ? `/api/stores/${storeId}/products/${row.id}/edit` : `/api/stores/${storeId}/products`;
    const d = await api.post(api.url(url, { wh }), body);
    if (d.ok && mode !== "edit" && queue.length) {
      setUploading(true);
      const fd = new FormData();
      for (const p of queue) fd.append("photos", p.file);
      const up = await api.post(`/api/stores/${storeId}/products/${d.id}/photos`, fd);
      setUploading(false);
      if (!up.ok) toast(t("photo.upload_failed"), "error");    // товар уже створено: фото можна додати ще раз у ньому
    }
    setBusy(false);
    if (d.ok) {
      onClose();
      toast(d.message, "success");
      onSaved?.(d.id, printAfter ? f.quantity : null, null, !!variants);   // з варіантами змінюється кілька рядків
      return;
    }
    if (d.conflict) { setConflict(d.conflict); return; }
    if (d.errors) {
      setErrors(d.errors);
      setTab(FIELD_TAB[Object.keys(d.errors)[0]] || "main");
      setTimeout(() => formRef.current?.querySelector(".product-tab:not([hidden]) :is(.field--invalid .field__input, .field--invalid .combo__input)")?.focus(), 50);
    } else if (d.error) toast(d.error, "error");
  };
  const del = () => confirm({
    title: t("product.delete_title"), okLabel: t("product.delete"), text: t("product.delete_confirm").replace("{name}", row.name),
    async onOk() {
      const d = await withBusy(() => api.post(`/api/stores/${storeId}/products/${row.id}/delete`));
      closeConfirm();
      if (d.ok) { toast(d.message, "success"); onClose(); onSaved?.(null, null, row.id); } else toast(d.error, "error");
    },
  });
  const editing = mode === "edit";
  const id = editing ? "product-edit-modal" : "product-modal";
  const variantCount = variants?.items?.length || 0;
  const tabs = [
    { key: "main", icon: "info", label: t("product.tab_main") },
    { key: "price", icon: "payments", label: t("product.tab_price") },
    ...(view === "service" ? [] : [{ key: "stock", icon: isRecipe ? "blender" : "inventory_2", label: t(isRecipe ? "product.tab_recipe" : "product.tab_stock") }]),
    { key: "params", icon: "list_alt", label: t("product.tab_params") },
    ...(isRecipe ? [] : [{ key: "variants", icon: "style", label: t("variant.title") + (variantCount ? ` · ${variantCount}` : "") }]),
    { key: "extra", icon: "loyalty", label: t("product.tab_extra") },
  ];
  const tabTitle = tabs.find((x) => x.key === tab)?.label.split(" · ")[0];
  return (
    <>
      <Modal open={open} onClose={onClose} id={id} className="modal--product" title={tabTitle} sub={editing ? f.name : t("product.new")}
        as="form" panelProps={{ onSubmit: submit, noValidate: true, ref: formRef }}
        side={<SideNav label={t(editing ? "product.edit" : "product.new")} value={tab} onChange={setTab} search={false} items={tabs} />}
        footer={(
          <>
            {editing && row?.can_delete && (
              <button type="button" className="btn btn--danger" onClick={del}><span className="ms">delete</span>{t("product.delete")}</button>
            )}
            {(editing || ctx.can.product_edit) && (
              <button type="button" className="btn modal__footer-photos" data-product-photos onClick={() => setGallery(true)}><span className="ms">photo_library</span>{t("photo.title") + (!editing && queue.length ? ` · ${queue.length}` : "")}</button>
            )}
            <button type="submit" className="btn btn--primary" disabled={busy}>{uploading ? t("photo.uploading") : t(editing ? "product.save" : "product.add")}</button>
          </>
        )}>
        {/* розділи лишаються змонтованими: поля й завантажені дані не зникають під час перемикання */}
        <div className="product-tab" hidden={tab !== "main"}>
          <TextField label={t("product.name")} autoComplete="off" {...bind("name")} data-autofocus />
          <div className="field">
            <span className="field__label">{t("recipe.kind")}</span>
            <Segmented name={`${id}-kind`} value={view} onChange={pickKind} className="segmented--wrap" ariaLabel={t("recipe.kind")}
              // новий товар для складу (сторінка складу, документ запасів) — без «Послуги»: послуг на складі не буває
              options={KINDS.filter(([k]) => !(wh && mode === "create" && k === "service")).map(([value, icon, lab]) => ({ value, icon, label: t(lab) }))} />
          </div>
          {/* артикул (штрихкод) і свій код товару (необов'язковий: таблиці, Prom і Rozetka) — поруч */}
          <div className="row">
            {/* телефон і планшет: кнопка камери в полі — штрихкод з упаковки одразу в поле */}
            <TextField label={t("product.sku")} autoComplete="off" inputMode="numeric" {...bind("sku")}
              end={<ScanButton onCode={(c) => bind("sku").onChange(c)} />} />
            <TextField label={t("product.code")} autoComplete="off" maxLength={64} placeholder={t("product.code_ph")} {...bind("code")} data-product-code
              end={<ScanButton onCode={(c) => bind("code").onChange(c)} />} />
          </div>
          {view === "excise" && (
            <div className="stack">
              <UktzedField {...bind("uktzed")} />
              <p className="note note--amber note--sm"><span className="ms">qr_code_scanner</span><span>{t("product.excise_hint")}</span></p>
              {err("excise") && <p className="field__error">{err("excise")}</p>}
            </div>
          )}
          {/* категорія (як групи на Prom): вибір з дерева, «Нова категорія…» — прямо в списку */}
          {/* перша категорія — основна, решта — додаткові: товар видно в кожній (і на сайті); можна не обирати жодної */}
          <div className={`field product-cats${err("category_id") ? " field--invalid" : ""}`} data-product-category>
            <span className="field__label">{t("cat.title")}</span>
            {catRows.map((v, i) => (
              <div className="product-cats__row" key={i}>
                <CategorySelect cats={cats} value={v} none={null} placeholder={t("cat.pick")} ariaLabel={i ? t("cat.extra") : t("cat.title")}
                  extra={[]} onChange={(nv) => setCats(catRows.map((x, j) => (j === i ? nv : x)))} />
                <button type="button" className="icon-btn" title={t("cat.remove")} aria-label={t("cat.remove")}
                  onClick={() => setCats(catRows.filter((_, j) => j !== i))}><span className="ms">close</span></button>
              </div>
            ))}
            {err("category_id") && <p className="field__error">{err("category_id")}</p>}
            {err("extra_categories") && <p className="field__error">{err("extra_categories")}</p>}
            {catRows.length < 11 && (
              <button type="button" className="btn btn--text product-cats__add" onClick={() => setCats(catRows.length ? [...catRows, ""] : [""])}>
                <span className="ms">add</span>{t("cat.add_more")}
              </button>
            )}
            {cats.modal}
          </div>
          {/* постачальник (не обов'язково): кошик замовлення ділиться за ним на окремі замовлення */}
          <div hidden={isRecipe} data-product-supplier>
            <SelectField label={t("product.supplier")} value={f.supplier_id} error={err("supplier_id")}
              onChange={sup.onSelect} options={sup.options} />
          </div>
          <div className={`field${err("description") ? " field--invalid" : ""}`}>
            <label className="field__label" htmlFor={`${id}-description`}>{t("product.description")}</label>
            <textarea className="field__input field__area" id={`${id}-description`} rows={4} autoComplete="off" placeholder={t("product.description_ph")}
              value={f.description} onChange={(e) => set("description")(e.target.value)} />
            <p className="field__error">{err("description") || ""}</p>
          </div>
          <Switch checked={printAfter} onChange={(v) => { setPrintAfter(v); local.set(printKey(mode), v ? "1" : "0"); }}>{t("label.after_save")}</Switch>
        </div>

        <div className="product-tab" hidden={tab !== "price"}>
          {seeCost ? <div className="row">{price("purchase", { readOnly: isRecipe, title: isRecipe ? t("recipe.cost_auto") : "" })}{price("sale")}</div> : price("sale")}
          {/* додаткова ціна: за замовчуванням — та сама, що основна (ціна продажу); своя — сума й ₴ / $ */}
          {/* ціни однакові — акція лише на обидві; окрема додаткова — на основну чи додаткову (спершу — основну) */}
          <div className="grid gap-2" data-market-price>
            <Switch checked={f.market_same} data-market-same
              onChange={(v) => setF((x) => ({ ...x, market_same: v, promo_scope: v ? "both" : x.promo_scope === "both" ? "main" : x.promo_scope,
                ...(!v && !String(x.market_price).trim() ? { market_price: x.sale_price, market_currency: x.sale_currency } : {}) }))}>
              {t("product.market_same_label")}</Switch>
            {!f.market_same && <div className="row">{price("market")}<span aria-hidden="true" /></div>}
          </div>
          {/* платник ПДВ: ставка товару (порожньо — як у магазині) — літера й сума ПДВ у чеку */}
          {ctx.store.vat && (
            <SelectField label={t("vat.product")} {...bind("vat")} hint={t("vat.product_hint")}
              options={[{ value: "", label: t("vat.as_store", { rate: VAT_RATES[ctx.store.vat]?.name || "" }) },
                ...VAT_CODES.map((c) => ({ value: c, label: `${VAT_RATES[c].letter} — ${VAT_RATES[c].name}` }))]} />
          )}
        </div>

        <div className="product-tab" hidden={tab !== "stock"}>
          {isRecipe && <RecipeBox storeId={storeId} items={recipe} setItems={setRecipe} seeCost={seeCost} setF={setF} error={err("recipe")} />}
          <div className="row" hidden={isRecipe}>
            <ComboField label={t("product.quantity")} {...bind("quantity")}
              hint={variants ? t("variant.qty_below") : undefined}
              inputProps={{ type: "number", step: "any", min: "0", inputMode: "decimal", disabled: !!variants }}
              select={{ value: f.unit, onChange: set("unit"), options: unitOptions, ariaLabel: t("product.unit") }} />
            <TextField label={t("product.min_stock")} type="number" step="any" min="0" inputMode="decimal" {...bind("min_stock")} />
          </div>
          {/* ваговий товар: код на вагах — з ним етикетка ваг потрапляє в кошик з вагою */}
          {view === "weighed" && (
            <TextField label={t("scale.plu_label")} inputMode="numeric" autoComplete="off" {...bind("plu")}
              hint={t(scaleOn ? "scale.plu_hint" : "scale.plu_off")} placeholder={t("scale.plu_auto")} />
          )}
        </div>

        <div className="product-tab" hidden={tab !== "params"}>
          <ParamsEditor storeId={storeId} category={f.category_id} value={f.params} onChange={set("params")} error={err("params")} reloadKey={open} />
        </div>

        {/* варіанти: колір, розмір чи будь-що інше; кожне поєднання — свій товар і свій залишок */}
        {!isRecipe && (
          <div className="product-tab" hidden={tab !== "variants"}>
            <VariantsBox storeId={storeId} productId={editing && open ? row?.id : null} wh={wh} quantity={f.quantity} productName={f.name} value={variants} onChange={setVariants}
              error={err("variant_options")} canEdit={!!ctx.can.product_edit} reloadKey={open} />
          </div>
        )}

        <div className="product-tab product-tab--groups" hidden={tab !== "extra"}>
          <Setting title={t("bonus.product_title")} className="setting--bonus">
            <SelectField {...bind("bonus_mode")} ariaLabel={t("bonus.product_title")}
              options={["inherit", "none", "percent", "fixed"].map((m) => ({ value: m, label: t("bonus.mode_" + m) }))} />
            <div className="stack" hidden={!(f.bonus_mode === "percent" || f.bonus_mode === "fixed")}>
              <TextField label={t("bonus.value")} type="number" step="0.01" min="0" inputMode="decimal" placeholder="0" {...bind("bonus_value")} />
              <SelectField label={t("bonus.when")} {...bind("bonus_when")}
                options={[{ value: "always", label: t("bonus.when_always") }, { value: "min", label: t("bonus.when_min") }]} />
            </div>
          </Setting>
          <Setting title={t("promo.title")} className="setting--bonus" data-promo>
            <SelectField {...bind("promo_mode")} ariaLabel={t("promo.title")}
              options={[{ value: "none", label: t("promo.none") }, { value: "percent", label: t("promo.percent") }, { value: "price", label: t("promo.price") }]} />
            <div className="stack" hidden={f.promo_mode === "none"}>
              {/* на яку ціну: додаткова така сама, як основна — лише «Обидві»; окрема додаткова — «Основну» чи «Додаткову» */}
              <div className="field" data-promo-scope>
                <span className="field__label">{t("promo.scope")}</span>
                <Segmented name={`${id}-promo-scope`} value={scope} onChange={set("promo_scope")} ariaLabel={t("promo.scope")}
                  options={[{ value: "main", label: t("promo.scope_main"), disabled: f.market_same }, { value: "market", label: t("promo.scope_market"), disabled: f.market_same },
                    { value: "both", label: t("promo.scope_both"), disabled: !f.market_same }]} />
                {err("promo_scope") && <p className="field__error">{err("promo_scope")}</p>}
              </div>
              <TextField label={f.promo_mode === "price" ? t("promo.value_price") : t("promo.value_percent")} type="number" step="0.01" min="0" inputMode="decimal"
                placeholder="0" {...bind("promo_value")} />
              <div className="row">
                <TextField label={t("promo.from")} type="date" {...bind("promo_from")} />
                <TextField label={t("promo.to")} type="date" {...bind("promo_to")} />
              </div>
              <p className="field__hint">{t("promo.hint")}</p>
            </div>
          </Setting>
        </div>
      </Modal>
      <SkuConflictModal info={conflict} onClose={() => setConflict(null)}
        onChoice={(choice) => {
          const c = conflict;
          setConflict(null);
          if (choice === "keep") return;
          if (choice === "other") { setF((x) => ({ ...x, sku: c.suggest })); return; }
          submit(null, { on_conflict: "replace" });
        }} />
      {sup.modal}
      {editing && row && <PhotoGallery open={gallery} onClose={() => setGallery(false)} storeId={storeId} productId={row.id} name={f.name} edit />}
      {!editing && <PhotoGallery open={gallery} onClose={() => setGallery(false)} storeId={storeId} name={f.name} edit queue={queue} onQueue={setQueue} />}
    </>
  );
}
function SkuConflictModal({ info, onClose, onChoice }) {
  const [last, setLast] = useState(null);
  if (info && info !== last) setLast(info);
  const c = info || last || {};
  const rows = [["replace", "sync_alt", t("sku.replace"), t("sku.replace_hint")], ["other", "tag", t("sku.other"), t("sku.other_hint").replace("{sku}", c.suggest || "")],
    ["keep", "do_not_disturb_on", t("sku.keep"), t("sku.keep_hint")]];
  return (
    <Modal open={!!info} onClose={onClose} id="sku-conflict-modal" title={t("sku.conflict_title")}>
      <div className="modal__body">
        <p className="field__hint">{t("sku.conflict_text").replace("{sku}", c.sku || "")}</p>
        <div className="sub-card">
          <span className="field__hint">{t("sku.existing")}</span>
          <span className="sub-card__title">{c.name}</span>
          <span className="field__hint">{[c.price, c.qty && `${c.qty} ${c.unit}`].filter(Boolean).join(" · ")}</span>
        </div>
        <div className="pick-list">
          {rows.map(([k, icon, title, sub]) => (
            <button key={k} type="button" className="pick-row" onClick={() => onChoice(k)}>
              <span className="tile"><span className="ms">{icon}</span></span>
              <span className="pick-row__body"><b>{title}</b><i>{sub}</i></span>
              <span className="ms pick-row__chev">chevron_right</span>
            </button>
          ))}
        </div>
      </div>
    </Modal>
  );
}
