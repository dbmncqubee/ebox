// Конструктор чека: стрічка 58 / 80 мм, шрифт (випадним списком) і його розмір, поля, роздільник, логотип; блоки — увімкнути, змінити порядок,
// вирівнювання, розмір, свої тексти. Праворуч — живе превью тим самим кодом, що друкує сервер (shared/print.js).
import { useEffect, useMemo, useRef, useState } from "react";
import { t } from "../../../../lib/i18n.js";
import { useApp } from "../../../../app/state.jsx";
import { Modal, Segmented, Switch } from "../../../../ui/index.js";
import { RECEIPT_BLOCKS, RECEIPT_MIN_W, RECEIPT_MAX_W, SAMPLE_RECEIPT, LOGO_MAX, defaultReceipt, newId, normalizeReceipt, renderReceipt } from "@shared/print.js";
import { useDesignerSave } from "../../../../lib/printTemplates.js";
import { FontSelect } from "../../../../components/FontSelect.jsx";

// необов'язкові блоки: їх можна прибрати й повернути кнопкою «+ …»
const OPTIONAL = Object.keys(RECEIPT_BLOCKS).filter((k) => RECEIPT_BLOCKS[k].one && !RECEIPT_BLOCKS[k].lock);
const DEFAULT_ORDER = ["logo", "brand", "seller", "info", "items", "totals", "payment", "bonuses", "fiscal"];

// Логотип → чорно-білий PNG завширшки до 384 точок (ширина друку 58-мм принтера)
async function logoFromFile(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
    const w = Math.min(384, img.naturalWidth), h = Math.round(img.naturalHeight * (w / img.naturalWidth));
    const c = document.createElement("canvas"); c.width = w; c.height = h;
    const x = c.getContext("2d");
    x.fillStyle = "#fff"; x.fillRect(0, 0, w, h); x.drawImage(img, 0, 0, w, h);
    const px = x.getImageData(0, 0, w, h), d = px.data;
    for (let i = 0; i < d.length; i += 4) {
      const lum = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
      const v = d[i + 3] < 128 || lum > 150 ? 255 : 0;
      d[i] = d[i + 1] = d[i + 2] = v; d[i + 3] = 255;
    }
    x.putImageData(px, 0, 0);
    return c.toDataURL("image/png");
  } finally { URL.revokeObjectURL(url); }
}

// Своя ширина стрічки: поки людина друкує, число не обрізається (6 → 60); застосовується, щойно воно в межах
function WidthInput({ value, onChange }) {
  const [draft, setDraft] = useState(String(value));
  const [last, setLast] = useState(value);
  if (value !== last) { setLast(value); setDraft(String(value)); }
  const ok = (v) => Number.isFinite(v) && v >= RECEIPT_MIN_W && v <= RECEIPT_MAX_W;
  return (
    <label className="price-input rcd__width-own" title={t("rcd.width_own")}>
      <input className="price-input__field" type="number" autoFocus inputMode="decimal" min={RECEIPT_MIN_W} max={RECEIPT_MAX_W} step="0.5" aria-label={t("rcd.width_own")}
        value={draft}
        onChange={(e) => { setDraft(e.target.value); const v = Number(e.target.value.replace(",", ".")); if (ok(v)) onChange(Math.round(v * 2) / 2); }}
        onBlur={() => setDraft(String(value))} />
      <span className="price-input__suffix">мм</span>
    </label>
  );
}

// Нова ширина стрічки — чек підлаштовується сам: рядки переносяться під нову ширину (як друкує термопринтер:
// на 80 мм — той самий шрифт, але більше символів у рядку), поля збоку масштабуються пропорційно,
// а превью праворуч одразу вписується в колонку
const half = (v) => Math.round(v * 2) / 2;
function rewidth(n, width) {
  if (!width || width === n.width) return;
  n.pad = Math.min(6, Math.max(0, half(n.pad * (width / n.width))));
  n.width = width;
}

export default function ReceiptDesigner({ open, storeId, shop, template, onClose }) {
  const { toast, confirm, closeConfirm } = useApp();
  // вимкнені необов'язкові блоки в конструкторі не показуємо — вони чекають у кнопках «+ …» під списком
  const strip = (x) => ({ ...x, blocks: x.blocks.filter((b) => b.on) });
  const [tpl, setTpl] = useState(null);
  const [openBlock, setOpenBlock] = useState(null);
  const [pane, setPane] = useState("blocks");        // ліва колонка: «Блоки» | «Папір і шрифт»
  const listRef = useRef(null);
  // клік по блоку в превью — відкрити його налаштування (вкладка «Блоки») і показати в списку
  const pickFromPreview = (e) => {
    const id = e.target.closest("[data-b]")?.dataset.b;
    if (!id) return;
    setPane("blocks"); setOpenBlock(id);
    requestAnimationFrame(() => listRef.current?.querySelector(`[data-block="${CSS.escape(id)}"]`)?.scrollIntoView({ block: "nearest", behavior: "smooth" }));
  };
  const [ownWidth, setOwnWidth] = useState(false);   // обрано «Своя» — видно поле ширини
  const { dirty, save: saveTpl, tryClose } = useDesignerSave(storeId, onClose);
  // превью завжди вміщується в свою колонку: масштаб — за шириною стрічки (не більше 130 %)
  const preview = useRef(null);
  const [fit, setFit] = useState(1.3);
  const paperW = tpl?.width || 58;
  useEffect(() => {
    const el = preview.current;
    if (!el || typeof ResizeObserver === "undefined") return undefined;
    const calc = () => setFit(Math.max(0.6, Math.min(1.3, (el.clientWidth - 48) / (paperW * 96 / 25.4))));
    calc();
    const ro = new ResizeObserver(calc);
    ro.observe(el);
    return () => ro.disconnect();
  }, [paperW, open]);
  useEffect(() => {
    if (!open) return;
    const n = normalizeReceipt(template || defaultReceipt());
    setTpl(strip(n));
    setOpenBlock(null); setPane("blocks");
    setOwnWidth(![58, 80].includes(n.width));
    dirty.current = false;
  }, [open, template, dirty]);
  const change = (fn) => setTpl((cur) => { const n = structuredClone(cur); fn(n); dirty.current = true; return normalizeReceipt(n); });
  const setBlock = (id, patch) => change((n) => { const b = n.blocks.find((x) => x.id === id); if (b) Object.assign(b, patch); });
  const move = (i, dir) => change((n) => { const j = i + dir; if (j < 0 || j >= n.blocks.length) return; [n.blocks[i], n.blocks[j]] = [n.blocks[j], n.blocks[i]]; });
  const addBlock = (type) => {
    const b = { id: newId(), type, on: true, align: "c", size: 100, ...(type === "text" ? { text: "" } : {}) };
    change((n) => { const fi = n.blocks.findIndex((x) => x.type === "fiscal"); n.blocks.splice(fi < 0 ? n.blocks.length : fi, 0, b); });
    if (type === "text") setOpenBlock(b.id);
  };
  // повернути видалений блок (логотип, назва, касир, бонуси) на його звичне місце
  const restoreBlock = (n, type) => {
    if (n.blocks.some((x) => x.type === type)) return;
    const order = DEFAULT_ORDER.indexOf(type);
    const at = n.blocks.findIndex((x) => DEFAULT_ORDER.indexOf(x.type) > order && x.type !== "text" && x.type !== "divider");
    n.blocks.splice(at < 0 ? n.blocks.length : at, 0, { id: newId(), type, on: true, align: "c", size: type === "logo" ? 60 : 100 });
  };
  const removeBlock = (id) => { change((n) => { n.blocks = n.blocks.filter((x) => x.id !== id); }); if (openBlock === id) setOpenBlock(null); };
  const missing = OPTIONAL.filter((type) => !tpl?.blocks.some((b) => b.type === type));
  const pickLogo = async (file) => {
    try {
      const data = await logoFromFile(file);
      if (data.length > LOGO_MAX) { toast(t("rcd.logo_bad"), "error"); return; }
      change((n) => { n.logo = data; restoreBlock(n, "logo"); });
    } catch { toast(t("rcd.logo_bad"), "error"); }
  };

  const save = async (data) => { if (await saveTpl("receipt", { data })) onClose(); };
  const reset = () => confirm({ title: t("rcd.reset_title"), text: t("rcd.reset_text"), okLabel: t("rcd.reset"), icon: "restart_alt",
    onOk() { closeConfirm(); setTpl(strip(defaultReceipt())); setOwnWidth(false); dirty.current = true; } });

  // превью — лише коли змінився шаблон чи назва магазину (не на кожну зміну масштабу чи відкритого блоку)
  const html = useMemo(() => (tpl ? renderReceipt({ ...SAMPLE_RECEIPT, brand: shop || SAMPLE_RECEIPT.brand }, tpl, { mark: true }) : ""), [tpl, shop]);
  return (
    <Modal open={open} onClose={tryClose} id="receipt-designer" className="modal--designer modal--designer-rc" title={t("rcd.title")}
      sub={tpl ? t("print.paper", { n: tpl.width }) : ""} selfScroll
      footer={(
        <>
          <button type="button" className="btn btn--text mr-auto" onClick={reset}><span className="ms">restart_alt</span>{t("rcd.reset")}</button>
          <button type="button" className="btn" onClick={tryClose}>{t("btn.cancel")}</button>
          <button type="button" className="btn btn--primary" onClick={() => save(tpl)}><span className="ms">save</span>{t("btn.save_short")}</button>
        </>
      )}>
      {tpl && (
        <div className="rcd" data-autofocus tabIndex={-1}>
          {/* ліва колонка: вкладки — нерухома шапка, під нею гортається лише вміст */}
          <div className="rcd__side">
          <div className="rcd__tabs">
            <Segmented name="rcd-pane" value={pane} onChange={setPane} className="w-full" ariaLabel={t("rcd.title")}
              options={[{ value: "blocks", icon: "view_agenda", label: t("rcd.blocks") }, { value: "paper", icon: "receipt", label: t("rcd.pane_paper") }]} />
          </div>
          <div className="rcd__settings">
            {pane === "paper" && (<>
            <fieldset className="lbd__group">
              <legend className="lbd__legend">{t("rcd.paper")}</legend>
              <div className="rcd__width">
                <Segmented name="rcd-width" value={ownWidth ? "own" : tpl.width}
                  onChange={(v) => { if (v === "own") { setOwnWidth(true); return; } setOwnWidth(false); change((n) => rewidth(n, Number(v))); }}
                  options={[...[58, 80].map((w) => ({ value: w, label: `${w} мм` })), { value: "own", icon: "straighten", label: t("rcd.width_own_btn") }]} />
                {ownWidth && <WidthInput value={tpl.width} onChange={(w) => change((n) => rewidth(n, w))} />}
              </div>
              {ownWidth && <p className="lbd__sub">{t("rcd.width_hint", { min: RECEIPT_MIN_W, max: RECEIPT_MAX_W })}</p>}
            </fieldset>
            <fieldset className="lbd__group">
              <legend className="lbd__legend">{t("rcd.dash")}</legend>
              <Segmented name="rcd-dash" value={tpl.dash} onChange={(v) => change((n) => { n.dash = v; })} className="w-full"
                options={["dashed", "solid", "dotted"].map((v) => ({ value: v, label: t("rcd." + v) }))} />
            </fieldset>
            {/* шрифт чека — той самий список, що в таблиці товарів і в етикетках */}
            <fieldset className="lbd__group">
              <legend className="lbd__legend">{t("font.title")}</legend>
              <FontSelect value={tpl.family} onChange={(v) => change((n) => { n.family = v; })} />
              <p className="lbd__sub">{t("rcd.font_hint")}</p>
            </fieldset>
            <div className="lbd__pair">
              <fieldset className="lbd__group">
                <legend className="lbd__legend">{t("rcd.font")}</legend>
                <div className="lbd__range">
                  <input type="range" min="9" max="16" step="0.5" value={tpl.font} aria-label={t("rcd.font")} onChange={(e) => change((n) => { n.font = Number(e.target.value); })} />
                  <span className="lbd__range-val">{tpl.font}</span>
                </div>
              </fieldset>
              <fieldset className="lbd__group">
                <legend className="lbd__legend">{t("rcd.pad")}</legend>
                <div className="lbd__range">
                  <input type="range" min="0" max="6" step="0.5" value={tpl.pad} aria-label={t("rcd.pad")} onChange={(e) => change((n) => { n.pad = Number(e.target.value); })} />
                  <span className="lbd__range-val">{tpl.pad}</span>
                </div>
              </fieldset>
            </div>

            <fieldset className="lbd__group">
              <legend className="lbd__legend">{t("rcd.logo")}</legend>
              <div className="rcd__logo">
                {tpl.logo ? <img src={tpl.logo} alt="" /> : <span className="tile"><span className="ms">image</span></span>}
                <div className="flex flex-wrap gap-2">
                  <label className="btn cursor-pointer">
                    <span className="ms">upload</span>{tpl.logo ? t("rcd.logo_change") : t("rcd.logo_upload")}
                    <input type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" onChange={(e) => { const f = e.target.files[0]; e.target.value = ""; if (f) pickLogo(f); }} />
                  </label>
                  {tpl.logo && <button type="button" className="btn btn--text" onClick={() => change((n) => { n.logo = ""; })}>{t("rcd.logo_remove")}</button>}
                </div>
              </div>
              <p className="lbd__sub">{t("rcd.logo_hint")}</p>
            </fieldset>
            </>)}

            {pane === "blocks" && (
            <fieldset className="lbd__group">
              <p className="lbd__sub">{t("rcd.blocks_hint")} {t("rcd.click_hint")}</p>
              <ul className="rcd__blocks" ref={listRef}>
                {tpl.blocks.map((b, i) => {
                  const meta = RECEIPT_BLOCKS[b.type];
                  const expanded = openBlock === b.id;
                  const editable = b.type !== "divider";
                  return (
                    <li key={b.id} data-block={b.id} className={`rcd__block${expanded ? " is-open" : ""}`}>
                      <div className="rcd__block-row">
                        <span className="ms rcd__block-icon">{meta.icon}</span>
                        <button type="button" className="rcd__block-name" disabled={!editable} onClick={() => setOpenBlock(expanded ? null : b.id)}>
                          {t("rcd.b." + b.type)}{b.type === "text" && b.text ? <span className="rcd__block-text">{b.text}</span> : null}
                          {editable && <span className="ms rcd__chev">{expanded ? "expand_less" : "expand_more"}</span>}
                        </button>
                        <button type="button" className="icon-btn" title={t("rcd.up")} aria-label={t("rcd.up")} disabled={i === 0} onClick={() => move(i, -1)}><span className="ms">arrow_upward</span></button>
                        <button type="button" className="icon-btn" title={t("rcd.down")} aria-label={t("rcd.down")} disabled={i === tpl.blocks.length - 1} onClick={() => move(i, 1)}><span className="ms">arrow_downward</span></button>
                        {meta.lock
                          ? <span className="rcd__slot" title={t("rcd.locked")} aria-label={t("rcd.locked")}><span className="ms">lock</span></span>
                          : <button type="button" className="icon-btn icon-btn--danger" title={t("rcd.remove")} aria-label={t("rcd.remove")} onClick={() => removeBlock(b.id)}><span className="ms">close</span></button>}
                      </div>
                      {expanded && (
                        <div className="rcd__block-body">
                          {b.type === "text" && (
                            <textarea className="field__input field__area" rows={2} maxLength={400} placeholder={t("rcd.text_ph")} value={b.text} autoFocus
                              onChange={(e) => setBlock(b.id, { text: e.target.value })} />
                          )}
                          <div className="flex flex-wrap items-center gap-3">
                            {b.type !== "info" && b.type !== "items" && b.type !== "totals" && b.type !== "payment" && b.type !== "bonuses" && (
                              <Segmented name={`rcd-al-${b.id}`} value={b.align} onChange={(v) => setBlock(b.id, { align: v })} className="segmented--icons"
                                options={[["l", "format_align_left"], ["c", "format_align_center"], ["r", "format_align_right"]].map(([v, icon]) => ({ value: v, icon, aria: v }))} />
                            )}
                            {b.type !== "logo" && (
                              <button type="button" className="icon-btn label-el__toggle" aria-pressed={b.bold} title={t("lbd.bold")} aria-label={t("lbd.bold")} onClick={() => setBlock(b.id, { bold: !b.bold })}><span className="ms">format_bold</span></button>
                            )}
                            <label className="rcd__size">
                              <span>{t("rcd.size")}</span>
                              <input type="range" min="60" max={b.type === "logo" ? 100 : 200} step="5" value={b.size} onChange={(e) => setBlock(b.id, { size: Number(e.target.value) })} />
                              <span className="lbd__range-val">{b.size}</span>
                            </label>
                          </div>
                          {b.type === "items" && <Switch checked={b.sku} onChange={(v) => setBlock(b.id, { sku: v })}>{t("rcd.show_sku")}</Switch>}
                          {b.type === "info" && <Switch checked={b.cashier} onChange={(v) => setBlock(b.id, { cashier: v })}>{t("rcd.show_cashier")}</Switch>}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
              <div className="flex flex-wrap gap-2">
                <button type="button" className="btn" onClick={() => addBlock("text")}><span className="ms">add</span>{t("rcd.add_text")}</button>
                <button type="button" className="btn" onClick={() => addBlock("divider")}><span className="ms">add</span>{t("rcd.add_line")}</button>
                {missing.map((type) => (
                  <button key={type} type="button" className="btn" onClick={() => change((n) => restoreBlock(n, type))}><span className="ms">add</span>{t("rcd.add." + type)}</button>
                ))}
              </div>
            </fieldset>
            )}
          </div>
          </div>
          <section className="rcd__preview" aria-label={t("rcd.preview")} ref={preview}>
            <p className="lbd__sub">{t("rcd.preview")}</p>
            {/* обраний блок підсвічено в превью */}
            {openBlock && <style>{`.rcd__preview [data-b="${CSS.escape(openBlock)}"]{outline:2px solid var(--accent-500);outline-offset:1.5mm;border-radius:1mm}`}</style>}
            <div className="receipt-paper" style={{ zoom: fit }} onClick={pickFromPreview} dangerouslySetInnerHTML={{ __html: html }} />
          </section>
        </div>
      )}
    </Modal>
  );
}
