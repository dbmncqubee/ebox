// Поле «Код УКТЗЕД» підакцизного товару: користувач вписує повний код з накладної — EBox звіряє його з переліком
// підакцизних товарів (ПКУ, ст. 215; shared/uktzed.json) і показує, що це за товар. Не знає коду — «Обрати з класифікатора»:
// вікно з деревом (група → товарна позиція → підгрупи → коди) і пошуком за кодом чи назвою.
// Довідник вантажиться окремим файлом лише тоді, коли поле відкрили.
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { t } from "../../lib/i18n.js";
import { norm } from "../../lib/format.js";
import { exciseLookup } from "@shared/excise.js";
import { EmptyNote, Field, Modal } from "../../ui/index.js";

let dict = null;               // { headings, short, groups, items } — один раз на сторінку
const loadDict = () => (dict ??= import("@shared/uktzed.json").then((m) => {
  const d = m.default;
  // текст для пошуку: код, назва, шлях і назва товарної позиції
  d.items.forEach((it) => { it.text = norm([it.c, d.headings[it.h], d.short[it.h], ...it.p, it.n].join(" ")); });
  return d;
}));

// 2208601100 → «2208 60 11 00», 240110 → «2401 10»
const fmtCode = (c) => [c.slice(0, 4), ...(c.slice(4).match(/\d{1,2}/g) || [])].join(" ");
const digits = (v) => String(v || "").replace(/\D/g, "");
const fullName = (d, it) => [d.headings[it.h], ...it.p, it.n].join(" › ");
// що це за товар: перший змістовний рівень шляху («горілка», «вина ігристі»), а якщо там лише «у посудинах…» / «інші» —
// коротка назва товарної позиції («Пиво із солоду»); решта шляху — уточнення
const GENERIC = /^(у |в |з |із |інш|більш)/;
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
function describe(d, it) {
  const own = it.p[0] && !GENERIC.test(it.p[0]);
  const title = own ? it.p[0] : d.short[it.h];
  const rest = (own ? it.p.slice(1) : it.p).filter((x) => !GENERIC.test(x) || x.length > 12);
  return { title: cap(title), rest: [...rest, it.n].join(" › ") };
}

export default function UktzedField({ value, onChange, error, eager = false }) {
  const id = useId();
  const [d, setD] = useState(null);
  const [pick, setPick] = useState(false);
  const [touched, setTouched] = useState(false);
  useEffect(() => { loadDict().then(setD); }, []);
  const code = digits(value);
  // перевіряємо повний код (10 цифр) або коротший — коли поле покинули
  const check = d && code && (code.length >= 10 || touched || eager) ? exciseLookup(d, code) : null;
  const what = check?.status === "exact" && describe(d, check.item);
  return (
    <Field label={t("product.uktzed")} htmlFor={id} error={error}>
      <input className="field__input nums" id={id} autoComplete="off" spellCheck={false} inputMode="numeric" maxLength={13}
        placeholder={t("uktzed.ph")} value={value || ""}
        onChange={(e) => { onChange(e.target.value.replace(/[^\d ]/g, "")); setTouched(false); }} onBlur={() => setTouched(true)} />
      {what && (
        <p className="uktzed-name" title={fullName(d, check.item)}><span className="ms">check_circle</span>
          <span><b>{what.title}</b> · {what.rest}</span></p>
      )}
      {check?.status === "heading" && <p className="uktzed-name uktzed-name--warn"><span className="ms">info</span><span>{t("uktzed.heading", { h: check.heading, name: check.name })}</span></p>}
      {check?.status === "none" && !error && <p className="uktzed-name uktzed-name--bad"><span className="ms">error</span><span>{t("uktzed.unknown")}</span></p>}
      {!check && <p className="field__hint">{t("uktzed.type_full")}</p>}
      <button type="button" className="btn btn--text uktzed-pick" onClick={() => setPick(true)}><span className="ms">add</span>{t("uktzed.pick")}</button>
      <UktzedPicker open={pick} d={d} current={code} onClose={() => setPick(false)}
        onPick={(c) => { onChange(fmtCode(c)); setTouched(true); setPick(false); }} />
    </Field>
  );
}

// Вікно «Оберіть код УКТЗЕД»: дерево (як у класифікаторі) і пошук; Enter / подвійний клік / «Обрати» — код у поле
function UktzedPicker({ open, d, current, onClose, onPick }) {
  const [q, setQ] = useState("");
  const [sel, setSel] = useState(null);
  const [opened, setOpened] = useState(() => new Set());
  const search = useRef(null);
  useEffect(() => {
    if (!open || !d) return;
    // поточний код — обрано й розгорнуто до нього
    const it = d.items.find((x) => x.c === current);
    setQ(""); setSel(it?.c || null);
    setOpened(new Set(it ? [`g:${it.g}`, `h:${it.h}`, ...it.p.map((_, i) => `h:${it.h}|${it.p.slice(0, i + 1).join("|")}`)] : []));
    setTimeout(() => search.current?.focus(), 50);
  }, [open, d]); // eslint-disable-line react-hooks/exhaustive-deps

  // дерево: група → товарна позиція → підгрупи (шлях p) → коди
  const tree = useMemo(() => {
    if (!d) return [];
    return d.groups.map((g) => ({
      key: `g:${g.id}`, label: g.name, kids: [...g.h].sort().map((h) => {
        const root = { key: `h:${h}`, label: `${h} — ${d.short[h]}`, title: d.headings[h], kids: [], codes: [] };
        for (const it of d.items.filter((x) => x.h === h)) {
          let node = root;
          it.p.forEach((part, i) => {
            const key = `h:${h}|${it.p.slice(0, i + 1).join("|")}`;
            let next = node.kids.find((k) => k.key === key);
            if (!next) { next = { key, label: cap(part), kids: [], codes: [] }; node.kids.push(next); }
            node = next;
          });
          node.codes.push(it);
        }
        return root;
      }),
    }));
  }, [d]);

  const words = norm(q).split(/\s+/).filter(Boolean);
  const qDigits = digits(q);
  const found = !d || !q.trim() ? null : d.items.filter((it) => (qDigits && /^\d[\d\s]*$/.test(q.trim()) ? it.c.startsWith(qDigits) : words.every((w) => it.text.includes(w)))).slice(0, 100);
  const toggle = (key) => setOpened((s) => { const n = new Set(s); if (n.has(key)) n.delete(key); else n.add(key); return n; });
  const done = () => { if (sel) onPick(sel); };

  const Code = ({ it, text = cap(it.n) }) => (
    <li>
      <button type="button" className={`uktzed-tree__code${sel === it.c ? " is-active" : ""}`} onClick={() => setSel(it.c)} onDoubleClick={() => onPick(it.c)} title={fullName(d, it)}>
        <b>{fmtCode(it.c)}</b><span>{text}</span>
      </button>
    </li>
  );
  const Node = ({ n }) => {
    const isOpen = opened.has(n.key);
    return (
      <li>
        <button type="button" className="uktzed-tree__node" aria-expanded={isOpen} title={n.title} onClick={() => toggle(n.key)}>
          <span className="ms">{isOpen ? "arrow_drop_down" : "arrow_right"}</span><span>{n.label}</span>
        </button>
        {isOpen && (
          <ul className="uktzed-tree__kids">
            {n.kids.map((k) => <Node key={k.key} n={k} />)}
            {(n.codes || []).map((it) => <Code key={it.c} it={it} />)}
          </ul>
        )}
      </li>
    );
  };
  return (
    <Modal open={open} onClose={onClose} id="uktzed-picker" className="modal--wide" title={t("uktzed.pick_title")}
      footer={<button type="button" className="btn btn--primary" disabled={!sel} onClick={done}><span className="ms">check</span>{t("uktzed.pick_btn")}</button>}>
      <div className="modal__body uktzed-picker">
        <label className="search">
          <span className="ms search__icon">search</span>
          <input ref={search} className="search__input" autoComplete="off" spellCheck={false} placeholder={t("uktzed.pick_search")} value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); if (found?.length === 1) onPick(found[0].c); else done(); } }} />
        </label>
        {found ? (
          <ul className="uktzed-tree">
            {!found.length && <EmptyNote as="li" icon="search_off">{t("uktzed.none")}</EmptyNote>}
            {found.map((it) => <Code key={it.c} it={it} text={[d.short[it.h], ...it.p, it.n].join(" › ")} />)}
          </ul>
        ) : (
          <ul className="uktzed-tree">{tree.map((g) => <Node key={g.key} n={g} />)}</ul>
        )}
      </div>
    </Modal>
  );
}
