import { useEffect, useState } from "react";
import { api } from "../../lib/api.js";
import { t } from "../../lib/i18n.js";
import { useApp } from "../../app/state.jsx";
import { Modal, TextField } from "../../ui/index.js";

// Поле «Мережа магазинів» (новий магазин, налаштування магазину): без мережі, мережі власника,
// окремі магазини (до них можна приєднатися — і стане мережа) та «+ Створити нову мережу» (відкриває NetworkModal)
const NEW_NET = "__new";
export function networkOptions(nets, exceptId = null) {
  const named = nets.filter((n) => !n.standalone), single = nets.filter((n) => n.standalone && String(n.id) !== exceptId);
  return [{ value: "", label: t("store.network_none") },
    ...named.map((n) => ({ value: String(n.id), label: n.stores ? t("store.network_opt", { name: n.name, n: n.stores }) : t("store.network_empty", { name: n.name }) })),
    ...single.map((n) => ({ value: String(n.id), label: t("store.network_with", { name: n.name }) })),
    { value: NEW_NET, label: t("store.network_create") }];
}
// Список мереж для поля + вікно «Нова мережа»: створена мережа додається до списку й одразу обирається (pick)
export function useNetworks(pick) {
  const [nets, setNets] = useState([]);
  const [open, setOpen] = useState(false);
  const onSelect = (v) => (v === NEW_NET ? setOpen(true) : pick(v));
  const modal = <NetworkModal open={open} onClose={() => setOpen(false)}
    onCreated={(n) => { setNets((x) => [...x, { id: n.id, name: n.name, stores: 0 }]); pick(String(n.id)); setOpen(false); }} />;
  return { nets, setNets, onSelect, modal };
}

// Нова мережа магазинів: лише назва (каталог, ціни й клієнти — спільні для її магазинів)
function NetworkModal({ open, onClose, onCreated }) {
  const { toast } = useApp();
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) { setName(""); setError(""); } }, [open]);
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true); setError("");
    const d = await api.post("/api/stores/networks", { name });
    setBusy(false);
    if (d.ok) { toast(d.message, "success"); onCreated(d); return; }
    setError(d.errors?.name?.[0] || d.error || "");
  };
  return (
    <Modal open={open} onClose={onClose} id="network-modal" className="modal--sm" title={t("store.network_new_title")} as="form"
      panelProps={{ onSubmit: submit, noValidate: true }}
      footer={<button type="submit" className="btn btn--primary" disabled={busy}>{t("btn.create")}</button>}>
      <div className="modal__body">
        <TextField label={t("store.network_name")} id="network-name" autoComplete="off" value={name} onChange={setName} error={error} data-autofocus />
        <p className="field__hint">{t("store.network_hint")}</p>
      </div>
    </Modal>
  );
}
