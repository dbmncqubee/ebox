// Новий постачальник — з поля «Постачальник» у картці товару. onSaved(d) отримує d.supplier.
import { useState } from "react";
import { api } from "../../lib/api.js";
import { t } from "../../lib/i18n.js";
import { useApp } from "../../app/state.jsx";
import { phoneText } from "../../lib/format.js";
import { Modal, PhoneField, TextField } from "../../ui/index.js";

const EMPTY = { name: "", phone: "", email: "", note: "" };
// Поле «Постачальник» з пунктом «+ Додати постачальника»: довідник, вибір і вікно нового (новий одразу обирається — pick)
export function useSuppliers(storeId, id, pick) {
  const [list, setList] = useState(null);
  const [open, setOpen] = useState(false);
  return {
    list,
    load: () => api.get(`/api/stores/${storeId}/suppliers`).then((d) => setList(d.ok ? d.rows : [])),
    options: [{ value: "", label: t("product.supplier_none") }, ...(list || []).map((x) => ({ value: String(x.id), label: x.name })),
      ...(list ? [{ value: "new", label: t("sup.add_option") }] : [])],
    onSelect: (v) => (v === "new" ? setOpen(true) : pick(v)),
    modal: <SupplierModal open={open} storeId={storeId} id={id} onClose={() => setOpen(false)}
      onSaved={(d) => { setOpen(false); setList((l) => [...(l || []), d.supplier].sort((a, b) => a.name.localeCompare(b.name, "uk"))); pick(String(d.supplier.id)); }} />,
  };
}

function SupplierModal({ open, storeId, onClose, onSaved, id = "supplier-modal" }) {
  const { toast } = useApp();
  const [f, setF] = useState(EMPTY);
  const [err, setErr] = useState({});
  const [busy, setBusy] = useState(false);
  const [was, setWas] = useState(open);
  if (open !== was) { setWas(open); if (open) { setF(EMPTY); setErr({}); } }
  const save = async () => {
    if (busy) return;
    setErr({}); setBusy(true);
    const d = await api.post(`/api/stores/${storeId}/suppliers`, f);
    setBusy(false);
    if (!d.ok) { setErr(d.errors || { _: [d.error || t("err.bad_request")] }); return; }
    toast(d.message, "success");
    onSaved(d);
  };
  const field = (k, label, props = {}) => (
    <TextField id={`${id}-${k}`} label={label} error={err[k]?.[0]} autoComplete="off" value={f[k]}
      onChange={(v) => setF((x) => ({ ...x, [k]: v }))} {...props} />
  );
  return (
    <Modal open={open} onClose={onClose} id={id} title={t("sup.new")}
      footer={<button type="button" className="btn btn--primary" disabled={busy} onClick={save}>{t("btn.save_short")}</button>}>
      <div className="modal__body" onKeyDown={(e) => { if (e.key === "Enter" && !e.target.closest("button")) { e.preventDefault(); save(); } }}>
        {field("name", t("sup.name"), { maxLength: 120, "data-autofocus": true, placeholder: t("sup.name_ph") })}
        {/* телефон — як скрізь: «+38» попереду, одне поле на всю ширину */}
        <PhoneField label={t("sup.phone")} id={`${id}-phone`} error={err.phone?.[0]} value={f.phone}
          onChange={(v) => setF((x) => ({ ...x, phone: phoneText(v) }))} />
        {field("email", t("sup.email"), { type: "email", maxLength: 120, placeholder: "name@example.com" })}
        {field("note", t("sup.note"), { maxLength: 255, placeholder: t("sup.note_ph") })}
        {err._ && <p className="field__error">{err._[0]}</p>}
      </div>
    </Modal>
  );
}
