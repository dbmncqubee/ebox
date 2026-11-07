// Налаштування магазину → «Друк»: шаблони цінників і вагових етикеток (основний, редагувати, копія, видалити) і вигляд чека.
// Принтер і спосіб друку — свої на кожному комп'ютері: «Налаштування» → «Друк».
import { useState } from "react";
import { api } from "../../../../lib/api.js";
import { t } from "../../../../lib/i18n.js";
import { useApp } from "../../../../app/state.jsx";
import { LABEL_CSS, newId } from "@shared/print.js";
import { usePrintTemplates, templatesChanged, labelChoices, weightLabels } from "../../../../lib/printTemplates.js";
import { labelHtml, labelData, SAMPLE_PRODUCT, SAMPLE_WEIGHED } from "../../../../lib/label.js";
import LabelDesigner from "../../../../components/print/LabelDesigner.jsx";
import ReceiptDesigner from "./ReceiptDesigner.jsx";
import { useFont } from "../../../../lib/fonts.js";
import { PrefGroup, PrefRow } from "../../../../ui/index.js";

export function PrintTab({ storeId, storeName }) {
  const { toast, confirm, closeConfirm, withBusy, openModal } = useApp();
  const [data] = usePrintTemplates(storeId);
  const [designer, setDesigner] = useState(null);     // { template?, weighed? }
  const [receiptOpen, setReceiptOpen] = useState(false);
  // шрифти шаблонів (Google) завантажились — мініатюри малюються ще раз, уже ними
  useFont(data ? [...labelChoices(data), ...weightLabels(data)].map((l) => l.font) : []);
  if (!data) return null;
  const post = async (url, body) => {
    const d = await withBusy(() => api.post(`/api/stores/${storeId}${url}`, body));
    if (!d.ok) toast(d.error, "error"); else { if (d.message) toast(d.message, "success"); templatesChanged(storeId); }
    return d;
  };
  const copy = (l, weighed) => post("/print/labels", { weighed, data: { ...l, id: undefined, name: t("print.copy_of", { name: l.name }), els: l.els.map((e) => ({ ...e, id: newId() })) } });
  const del = (l) => confirm({ title: t("print.delete"), text: t("print.delete_confirm", { name: l.name }), okLabel: t("btn.delete"),
    async onOk() { closeConfirm(); await post(`/print/labels/${l.id}/delete`); } });
  // цінники й вагові етикетки — однакові списки, у кожного свій основний шаблон і свій приклад
  const list = (sub, title, hint, empty, own, items, weighed) => {
    const sample = labelData(weighed ? SAMPLE_WEIGHED : SAMPLE_PRODUCT, storeName);
    return (
      <PrefGroup sub={sub} title={t(title)} hint={t(hint)}
        suffix={<button type="button" className="btn btn--sm" data-new-label={sub} onClick={() => setDesigner({ template: null, weighed })}>
          <span className="ms">add</span>{t("print.new_label")}</button>}>
        {!own.length && (
          <div className="pref-row pref-row--note"><span className="ms">info</span><span className="pref-row__sub">{t(empty)}</span></div>
        )}
        {items.map((l) => (
          <div key={l.id ?? "std"} className="pref-row">
            <span className="set-row__thumb" aria-hidden="true">
              <span className="set-row__mini" style={{ width: `${l.w}mm`, height: `${l.h}mm`, transform: `scale(${Math.min(56 / (l.w * 3.78), 40 / (l.h * 3.78))})` }}
                dangerouslySetInnerHTML={{ __html: labelHtml(l, sample) }} />
            </span>
            <span className="pref-row__body">
              <span className="pref-row__title flex flex-wrap items-center gap-2">{l.name}{l.is_default && items.length > 1 && <span className="role-badge">{t("print.default")}</span>}</span>
              <span className="pref-row__sub nums">{t("print.size", { w: l.w, h: l.h })}{data.is_chain && l.id && !l.own && l.store_name && <> · {t("print.from_store", { name: l.store_name })}</>}</span>
            </span>
            <span className="pref-row__suffix">
              {l.id && !l.is_default && (
                <button type="button" className="icon-btn icon-btn--sm" title={t("print.make_default")} aria-label={t("print.make_default")} onClick={() => post(`/print/labels/${l.id}/default`)}><span className="ms">star</span></button>
              )}
              {l.id && <button type="button" className="icon-btn icon-btn--sm" title={t("print.duplicate")} aria-label={t("print.duplicate")} onClick={() => copy(l, weighed)}><span className="ms">content_copy</span></button>}
              {l.id && <button type="button" className="icon-btn icon-btn--sm icon-btn--danger" title={t("print.delete")} aria-label={t("print.delete")} onClick={() => del(l)}><span className="ms">delete</span></button>}
              <button type="button" className="btn btn--sm" onClick={() => setDesigner({ template: l.id ? l : null, weighed })}><span className="ms">edit</span>{t("print.edit")}</button>
            </span>
          </div>
        ))}
      </PrefGroup>
    );
  };
  return (
    <>
      <style>{LABEL_CSS}</style>
      {list("labels", "print.labels", "print.labels_hint", "print.no_labels", data.labels, labelChoices(data), false)}
      {list("weight", "print.weight_labels", "print.weight_labels_hint", "print.no_weight_labels", data.weight_labels || [], weightLabels(data), true)}

      <PrefGroup sub="receipt" title={t("print.receipt")} hint={t("print.receipt_hint")}>
        <PrefRow icon="receipt_long" title={data.receipt ? t("print.receipt_custom") : t("print.receipt_std")} sub={t("print.paper", { n: data.receipt?.width || 58 })}>
          <button type="button" className="btn btn--sm" onClick={() => setReceiptOpen(true)}><span className="ms">tune</span>{t("print.receipt_edit")}</button>
        </PrefRow>
      </PrefGroup>

      <PrefGroup sub="device">
        <PrefRow icon="print" title={t("print.device")} sub={t("print.device_hint")} onClick={() => openModal("settings", { section: "print" })} />
      </PrefGroup>

      <LabelDesigner target={designer} storeId={storeId} shop={storeName} onClose={() => setDesigner(null)} />
      <ReceiptDesigner open={receiptOpen} storeId={storeId} shop={storeName} template={data.receipt} onClose={() => setReceiptOpen(false)} />
    </>
  );
}
