// Категорії товарів (дерево, як групи на Prom): список для вибору з «Нова категорія…» прямо в ньому, вікно створення й
// зміни (назва, де — на верхньому рівні чи в іншій категорії; видалити). У EBox (картка товару, таблиця, фільтри) — лише
// ваші категорії; у вікні Prom до них додаються групи Prom, яких у EBox немає (id «p<номер>», prom: true, без «змінити»):
// обрали таку для товарів — вона стає категорією EBox.
import { useCallback, useState } from "react";
import { api } from "../lib/api.js";
import { t } from "../lib/i18n.js";
import { useApp } from "../app/state.jsx";
import { Modal, Select, SelectField, TextField } from "../ui/index.js";

const NEW_CATEGORY = "__new";

// list — дерево з сервера ([{id, name, path, depth, parent_id, n, prom?}]); url — звідки брати (за замовчуванням — категорії
// магазину; вікно Prom бере їх разом із групами Prom)
export function useCategories(storeId, url = null) {
  const [list, setList] = useState(null);
  const [edit, setEdit] = useState(null);                 // {cat?: категорія, parent?: id, onSaved?}
  const [error, setError] = useState("");
  const load = useCallback(async (q = {}) => {
    if (!storeId) return null;
    const d = await api.get(api.url(url || `/api/stores/${storeId}/categories`, q));
    if (d.ok) { setList(d.categories); setError(d.error || ""); }
    return d;
  }, [storeId, url]);
  const byId = new Map((list || []).map((c) => [String(c.id), c]));
  return {
    list, load, setList, error, byId,
    path: (id) => (id ? byId.get(String(id))?.path || "" : ""),
    openNew: (onSaved, parent = "") => setEdit({ parent, onSaved }),
    openEdit: (cat, onSaved) => setEdit({ cat, onSaved }),
    modal: <CategoryModal storeId={storeId} state={edit} list={list || []} onClose={() => setEdit(null)}
      onDone={async (d, cat) => {
        // вікно Prom: список — разом із групами Prom, тож беремо його наново (сервер категорій віддає лише категорії EBox)
        if (url) await load(); else setList(d.categories);
        const cb = edit?.onSaved; setEdit(null); cb?.(cat);
      }} />,
  };
}

// Пункти списку: none — підпис «без категорії» (або null — без такого пункту), add — «Нова категорія…» в кінці,
// edit — кнопка «змінити» в рядку категорії
function categoryOptions(cats, { none = t("cat.none"), add = true, edit = true, counts = null, extra = [] } = {}) {
  return [
    ...(none !== null ? [{ value: "", label: none }] : []),
    ...extra,
    ...(cats.list || []).map((c) => ({ value: String(c.id), label: c.name, title: c.prom ? `${c.path} · ${t("cat.prom_group")}` : c.path, depth: c.depth,
      icon: c.prom ? "storefront" : undefined,
      sub: counts ? (counts[c.id] ? String(counts[c.id]) : undefined) : undefined,
      // групу Prom змінюють у кабінеті Prom — тут лише ваші категорії
      action: edit && !c.prom ? { icon: "edit", label: t("cat.edit"), onClick: () => cats.openEdit(c) } : undefined })),
    ...(add ? [{ value: NEW_CATEGORY, label: t("cat.new"), icon: "create_new_folder", keep: true }] : []),
  ];
}

// Поле «Категорія»: вибір з дерева; «Нова категорія…» відкриває вікно, і нова одразу обрана
export function CategoryField({ cats, value, onChange, error, label = t("cat.title"), none, hint, extra, counts, wideTo }) {
  return (
    <>
      <SelectField label={label} value={value} error={error} hint={hint} search={(cats.list?.length || 0) > 8} wideTo={wideTo}
        options={categoryOptions(cats, { none, extra, counts })}
        onChange={(v) => (v === NEW_CATEGORY ? cats.openNew((c) => onChange(String(c.id))) : onChange(v))} />
      {cats.modal}
    </>
  );
}

// Той самий вибір без підпису поля (панелі над списками)
export function CategorySelect({ cats, value, onChange, none, placeholder, add = true, edit = true, counts, extra, ariaLabel = t("cat.title") }) {
  return (
    <div className="combo combo--single">
      <Select full value={value} ariaLabel={ariaLabel} placeholder={placeholder} search={(cats.list?.length || 0) > 8}
        options={categoryOptions(cats, { none, add, edit, counts, extra })}
        onChange={(v) => (v === NEW_CATEGORY ? cats.openNew((c) => onChange(String(c.id))) : onChange(v))} />
    </div>
  );
}

function CategoryModal({ storeId, state, list, onClose, onDone }) {
  const { toast, confirm, closeConfirm } = useApp();
  const cat = state?.cat || null;
  const [name, setName] = useState("");
  const [parent, setParent] = useState("");
  const [err, setErr] = useState({});
  const [busy, setBusy] = useState(false);
  const [was, setWas] = useState(null);
  if (state !== was) {
    setWas(state);
    if (state) { setName(cat?.name || ""); setParent(String(cat ? cat.parent_id || "" : state.parent || "")); setErr({}); }
  }
  // перенести можна куди завгодно, крім самої категорії та її підкатегорій
  const banned = new Set(cat ? [cat.id] : []);
  if (cat) for (const c of list) if (c.parent_id && banned.has(c.parent_id)) banned.add(c.id);
  const parents = [{ value: "", label: t("cat.top") },
    ...list.filter((c) => !c.prom && !banned.has(c.id)).map((c) => ({ value: String(c.id), label: c.name, title: c.path, depth: c.depth }))];
  const save = async () => {
    if (busy) return;
    if (!name.trim()) { setErr({ name: [t("err.required")] }); return; }
    setBusy(true);
    const d = await api.post(cat ? `/api/stores/${storeId}/categories/${cat.id}` : `/api/stores/${storeId}/categories`, { name: name.trim(), parent_id: parent || null });
    setBusy(false);
    if (!d.ok) { setErr(d.errors || { name: [d.error || t("err.bad_request")] }); return; }
    toast(d.message, "success");
    onDone(d, d.category);
  };
  const remove = () => confirm({
    title: t("cat.delete") + ` «${cat.path}»?`, text: t("cat.delete_text"), okLabel: t("btn.delete"), icon: "folder_delete",
    onOk: async () => {
      closeConfirm();
      const d = await api.del(`/api/stores/${storeId}/categories/${cat.id}`);
      if (!d.ok) { toast(d.error, "error"); return; }
      toast(d.message, "success");
      onDone(d, null);
    },
  });
  return (
    <Modal open={!!state} onClose={onClose} id="category-modal" title={cat ? t("cat.edit_title", { name: cat.name }) : t("cat.new_title")}
      footer={<>
        {cat && <button type="button" className="btn btn--danger" onClick={remove}><span className="ms">delete</span>{t("cat.delete")}</button>}
        <button type="button" className="btn" onClick={onClose}>{t("btn.cancel")}</button>
        <button type="button" className="btn btn--primary" disabled={busy} onClick={save} data-category-save>{t("btn.save_short")}</button>
      </>}>
      <div className="modal__body" onKeyDown={(e) => { if (e.key === "Enter" && e.target.tagName === "INPUT" && e.target.type === "text" && !e.target.closest(".cs-search")) { e.preventDefault(); save(); } }}>
        <TextField label={t("cat.name")} value={name} maxLength={120} error={err.name?.[0]} placeholder={t("cat.name_ph")} autoComplete="off" data-autofocus
          onChange={(v) => { setName(v); setErr({}); }} />
        <SelectField label={t("cat.parent")} value={parent} options={parents} error={err.parent_id?.[0]} onChange={setParent} search={list.length > 8} />
        <p className="field__hint">{t("cat.hint")}</p>
      </div>
    </Modal>
  );
}
