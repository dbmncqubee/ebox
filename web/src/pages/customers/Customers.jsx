// База клієнтів мережі (телефон — 10 цифр без +38, ПІБ одним полем) і бонусна програма мережі.
import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../../lib/api.js";
import { t } from "../../lib/i18n.js";
import { phoneDigits, phoneText } from "../../lib/format.js";
import { useApp } from "../../app/state.jsx";
import { useTitle } from "../../app/Layout.jsx";
import { Toolbar, useStore } from "../../app/StoreLayout.jsx";
import { Modal, PhoneField, SearchInput, TextField } from "../../ui/index.js";
import { BonusTab } from "../stores/settings/BonusTab.jsx";
import { DataTable, actColumn } from "../../ui/DataTable.jsx";
import { useReconnect } from "../../lib/net.js";
import { useForm } from "../../lib/form.js";

const MONEY = { type: "number", min: "0", step: "0.01", inputMode: "decimal" };

export default function Customers() {
  const { ctx, reload: reloadCtx, storeId } = useStore();
  const { toast } = useApp();
  const navigate = useNavigate();
  const [data, setData] = useState(null);
  const [items, setItems] = useState([]);
  const [edit, setEdit] = useState(null);          // {c} — існуючий / {c:null} — новий
  const [bonusOpen, setBonusOpen] = useState(false);
  const timer = useRef(null), query = useRef("");
  useTitle(t("customers.title"), ctx.store.name);

  const base = `/api/stores/${storeId}/customers`;
  const apply = (d) => { if (d.ok) { setItems(d.customers); } };
  useEffect(() => { api.get(base).then((d) => { if (d.ok) { setData(d); apply(d); } else toast(d.error, "error"); }); }, [base]); // eslint-disable-line
  // зв'язок повернувся — права й список (з тим самим пошуком)
  useReconnect(async () => {
    const d = await api.get(base);
    if (!d.ok) return;
    setData(d);
    if (query.current) load(query.current); else apply(d);
  });
  const load = async (q) => {
    query.current = q;
    const d = await api.get(api.url(`${base}.json`, { q }));
    if (query.current === q) apply(d);
  };
  if (!data) return null;
  const can = { add: data.can_add, edit: data.can_edit, del: data.can_delete, balance: data.can_balance, bonus: data.can_bonus };
  const place = new Map(items.map((c, i) => [c.id, i + 1]));       // № рядка
  return (
    <>
      <Toolbar>
        <div className="page-toolbar">
          {can.add && <button type="button" className="btn btn--primary" data-customer-new onClick={() => setEdit({ c: null })}><span className="ms">person_add</span>{t("customers.add")}</button>}
          <SearchInput placeholder={t("customers.search")}
            onInput={(e) => { const v = e.currentTarget.value; clearTimeout(timer.current); timer.current = setTimeout(() => load(v), 200); }} />
          <div className="toolbar__end">
            {can.bonus && (
              <button type="button" className={`icon-btn${data.bonus.enabled ? " is-active" : ""}`} data-modal-open="bonus-modal" aria-label={t("bonus.settings_btn")} title={t("bonus.settings_btn")}
                onClick={() => (data.is_owner ? navigate(`/stores?settings=${storeId}&tab=bonus`) : setBonusOpen(true))}><span className="ms">loyalty</span></button>
            )}
          </div>
        </div>
      </Toolbar>
      <div className="page-scroll">
        <h1 className="sr-only">{t("customers.title")}</h1>
        <DataTable label={t("customers.title")} rows={items} empty={query.current ? { icon: "search_off", text: t("customers.nothing") } : { icon: "group", text: t("customers.empty") }} columns={[
          { key: "num", head: t("product.id"), w: "3.25rem", hide: 40, cardHide: true, render: (c) => <span className="nums fg-muted">{place.get(c.id)}</span> },
          { key: "phone", head: t("customers.phone"), w: "10rem", hide: 34, into: "name", render: (c) => <span className="dt-strong">+38 {c.phone_text}</span>,
            under: (c) => <span className="nums">+38 {c.phone_text}</span> },
          { key: "name", head: t("customers.name"), w: "minmax(0, 1fr)",
            render: (c) => <span className={c.name ? "dt-name" : "fg-muted"}>{c.name || t("customers.unnamed")}</span> },
          { key: "note", head: t("customers.note"), w: "minmax(0, 1fr)", hide: 48, into: "name", render: (c) => (c.note ? <span className="fg-muted">{c.note}</span> : null) },
          { key: "bonus", head: t("bonus.balance"), w: "7.5rem", end: true, render: (c) => (
            <span className={`bonus-pill${parseFloat(c.bonus) ? "" : " bonus-pill--zero"}`}><span className="ms">loyalty</span><span>{c.bonus}</span></span>) },
          ...((can.edit || can.del || can.balance) ? [actColumn(1, (c) => (
            <div className="act-btns"><button type="button" className="icon-btn" title={t("customers.edit")} aria-label={t("customers.edit")} onClick={() => setEdit({ c })}><span className="ms">edit</span></button></div>
          ), { sr: t("customers.edit") })] : []),
        ]} />
      </div>
      <CustomerModal target={edit} onClose={() => setEdit(null)} base={base} can={can} onSaved={(d) => { apply(d); setEdit(null); }} />
      {can.bonus && !data.is_owner && <BonusModal open={bonusOpen} onClose={() => setBonusOpen(false)} storeId={storeId} bonus={data.bonus}
        onSaved={(b) => { setData((x) => ({ ...x, bonus: b })); reloadCtx(); }} />}
    </>
  );
}

// Клієнт: телефон + одне поле ПІБ (+ примітка, ручна зміна бонусів)
function CustomerModal({ target, onClose, base, can, onSaved }) {
  const { confirm, closeConfirm, toast } = useApp();
  const { f, setF, set, bind } = useForm({ phone: "", name: "", note: "", bonus: "" });
  const [err, setErr] = useState("");
  const [last, setLast] = useState(null);
  if (target && target !== last) {
    setLast(target); setErr("");
    const c = target.c;
    setF({ phone: c ? phoneText(c.phone) : "", name: c?.name || "", note: c?.note || "", bonus: c ? c.bonus : "" });
  }
  const c = (target || last)?.c || null;
  // існуючого клієнта без права редагування — лише переглядаємо
  const locked = !!c && !can.edit;
  const canSave = !(locked && !can.balance);
  const save = async () => {
    if (!canSave) return;
    setErr("");
    const body = { phone: phoneDigits(f.phone), name: f.name.trim(), note: f.note.trim() };
    if (c && can.balance) body.bonus = f.bonus;
    const d = await api.post(c ? `${base}/${c.id}` : base, body);
    if (!d.ok) { setErr(d.error); return; }
    onSaved(d);
  };
  const remove = () => confirm({
    title: t("customers.delete_title"), text: t("customers.delete_confirm", { name: c.name || c.phone_text }), okLabel: t("btn.delete"), icon: "person_remove",
    async onOk() {
      const d = await api.post(`${base}/${c.id}/delete`);
      closeConfirm();
      if (d.ok) onSaved(d); else toast(d.error, "error");
    },
  });
  return (
    <Modal open={!!target} onClose={onClose} id="customer-modal" title={c ? t("customers.edit") : t("customers.new")}
      footer={(
        <>
          {c && can.del && <button type="button" className="btn btn--danger" onClick={remove}><span className="ms">delete</span>{t("customers.delete")}</button>}
          {canSave && <button type="button" className="btn btn--primary" onClick={save}>{t("btn.save_short")}</button>}
        </>
      )}>
      <div className="modal__body" onKeyDown={(e) => { if (e.key === "Enter" && !e.target.closest("button")) { e.preventDefault(); save(); } }}>
        <PhoneField label={t("customers.phone")} id="customer-phone" disabled={locked} data-autofocus={locked ? undefined : true}
          value={f.phone} onChange={(v) => set("phone")(phoneText(v))} />
        <TextField label={t("customers.name")} id="customer-name" autoComplete="off" disabled={locked} {...bind("name")} />
        <TextField label={t("customers.note")} id="customer-note" autoComplete="off" disabled={locked} {...bind("note")} />
        {can.balance && c && <TextField label={t("bonus.manual_value")} id="customer-bonus" {...MONEY} {...bind("bonus")} />}
      </div>
      <p className="field__error">{err}</p>
    </Modal>
  );
}

// Бонусна програма для учасника з правом «Бонуси»: власник налаштовує її в налаштуваннях магазину, а учаснику вони недоступні
function BonusModal({ open, onClose, storeId, bonus, onSaved }) {
  const save = useRef(null);
  return (
    <Modal open={open} onClose={onClose} id="bonus-modal" title={t("bonus.title")}
      footer={<button type="button" className="btn btn--primary" onClick={async () => { if (await save.current?.()) onClose(); }}>{t("btn.save_short")}</button>}>
      <div className="modal__body">
        {open && <BonusTab storeId={storeId} saveRef={save} initial={bonus} onSaved={onSaved} />}
      </div>
    </Modal>
  );
}
