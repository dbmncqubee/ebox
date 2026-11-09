// Спільні незавершені документи «Запасів» без зв'язку (сервер — server/src/routes/stores/stockDrafts.js).
// Поки зв'язок є, програма зберігає останній відомий стан кожного відкритого документа (drafts-<магазин>.json:
// раз на хвилину й щоразу, коли сайт його читає чи змінює). Без зв'язку:
//   * сайт бачить цей останній стан, а поверх нього — свої дії, зроблені вже без зв'язку;
//   * дії над документом — один запис у черзі на документ (kind "draft": версія, яку бачили останньою, і дії по порядку);
//     щойно зв'язок з'явиться, сервер зливає їх із тим, що за цей час зробили інші, — розбіжності вирішує людина;
//   * «Провести» спільний документ — проведеться на сервері після злиття (якщо розбіжностей немає; інакше лишиться
//     незавершеним із розбіжностями); документ, створений без зв'язку і більше нікому не відомий, — проводиться одразу,
//     як звичайний документ без зв'язку;
//   * «Видалити» — на сервері, якщо тим часом у документі ніхто не працював.
import crypto from "node:crypto";
import { emptyState, withPending, num, fix } from "../vendor/shared/stockDraft.js";

const KINDS = ["income", "writeoff", "inventory"];
const LABEL = { income: "Прихід", writeoff: "Списання", inventory: "Інвентаризацію" };
const ok = (json) => ({ status: 200, json: { ok: true, ...json } });
const no = (error, extra = {}) => ({ status: 200, json: { ok: false, error, offline: true, ...extra } });

export class OfflineDrafts {
  // m — OfflineManager (draftCache(id), snap(id), queue(id), saveQueue, changed); e — OfflineEngine (find, stockPost, warehouses)
  constructor(m, e) { this.m = m; this.e = e; }

  st(id) { return this.m.snap(id)?.state || null; }
  can(id, kind) { const st = this.st(id); return !!(st?.can?.stock_docs && st.can["stock_" + kind]); }
  cachedList(id) { return (this.m.draftCache(id)?.drafts || []).filter((d) => d && d.uid); }
  cachedOne(id, uid) { return this.cachedList(id).find((d) => d.uid === uid) || null; }
  entry(id, uid) { return this.m.queue(id).ops.find((o) => o.kind === "draft" && o.draft === uid) || null; }

  // стан для сайту: останній відомий стан сервера + дії без зв'язку
  json(id, uid) {
    const c = this.cachedOne(id, uid), e = this.entry(id, uid);
    if (!c && !e) return null;
    const me = this.st(id)?.user?.short_name || "";
    const kind = c?.kind || e.dkind;
    const base = c ? c.state : emptyState({ wh: String(this.e.warehouses(id)[0]?.id || ""), ...(e.head || {}) });
    const state = withPending(base, e?.ops || [], me);
    const ids = [...new Set([...state.lines.map((l) => l.id), ...state.conflicts.map((x) => x.product)])];
    const found = ids.length ? this.e.find(id, { doc: "1", ids: ids.join(",") }).json.items || [] : [];
    const items = { ...(c?.items || {}), ...Object.fromEntries(found.map((p) => [p.id, p])) };
    const people = [...new Set([...(c?.people || [me]), ...(e?.ops.length ? [me] : [])].filter(Boolean))];
    const local = new Date(e?.at || Date.now());
    const pad = (n) => String(n).padStart(2, "0");
    return { uid, kind, status: "open", version: c?.version ?? 0, author: c?.author || me,
      started: c?.started || `${pad(local.getDate())}.${pad(local.getMonth() + 1)}.${local.getFullYear()} ${pad(local.getHours())}:${pad(local.getMinutes())}`,
      at: e?.at || c?.at || null, people, state, items, positions: state.lines.length, total_qty: fix(state.lines.reduce((a, l) => a + num(l.qty), 0)),
      conflicts: state.conflicts.length, closed_by: "", number: null, offline: true, local: !c, pending: e?.ops.length || 0 };
  }

  list(id, q) {
    const kinds = KINDS.filter((k) => this.can(id, k) && (!q.kind || q.kind === k));
    const uids = new Set(this.cachedList(id).filter((d) => kinds.includes(d.kind) && d.status === "open").map((d) => d.uid));
    for (const o of this.m.queue(id).ops) if (o.kind === "draft" && kinds.includes(o.dkind)) uids.add(o.draft);
    const drafts = [...uids].filter((u) => { const e = this.entry(id, u); return !(e?.post || e?.drop); }).map((u) => this.json(id, u)).filter(Boolean);
    return ok({ drafts, version: "offline" });
  }

  get(id, uid) {
    const d = this.json(id, uid);
    return d ? ok({ draft: d }) : { status: 404, json: { ok: false, missing: true, offline: true } };
  }

  // інвентаризація без зв'язку: охоплення (категорія з підкатегоріями) і що ще не пораховано — зі збереженого каталогу
  uncounted(id, uid, q) {
    const d = this.json(id, uid);
    if (!d) return { status: 404, json: { ok: false, missing: true, offline: true } };
    const cat = Number(d.state.head.scope) || 0;
    let keep = null;
    if (cat) {
      keep = new Set([cat]);
      for (const c of this.e.x.categories(id)) if (c.parent_id && keep.has(c.parent_id)) keep.add(c.id);
    }
    const rows = this.e.allRows(id).filter((r) => !r.is_recipe && r.unit !== "service" && (!keep || keep.has(r.category_id)))
      .sort((a, b) => String(a.name).localeCompare(String(b.name), "uk"));
    const have = new Set(d.state.lines.map((l) => l.id));
    const left = rows.filter((r) => !have.has(r.id));
    const offset = Math.max(0, Math.floor(Number(q.offset) || 0));
    const page = left.slice(offset, offset + 50).map((r) => r.id);
    const items = page.length ? this.e.find(id, { doc: "1", ids: page.join(",") }).json.items || [] : [];
    return ok({ total: rows.length, counted: rows.length - left.length, left: left.length, items, next: offset + 50 < left.length ? offset + 50 : null });
  }

  // запис документа в черзі (один на документ): нові дії — в кінець черги (усе, від чого вони залежать, — раніше)
  touch(id, uid, kind, body = {}) {
    const qd = this.m.queue(id);
    let e = this.entry(id, uid);
    if (e) qd.ops = qd.ops.filter((o) => o !== e);
    else {
      const c = this.cachedOne(id, uid);
      e = { uid: crypto.randomUUID(), kind: "draft", draft: uid, dkind: kind, at: new Date().toISOString(), user_id: this.st(id)?.user?.id,
        base: Number.isInteger(body.base) ? body.base : c?.version ?? 0, src: String(body.src || `pc-${qd.pc ?? 0}`).slice(0, 40), head: body.head || {}, ops: [] };
    }
    qd.ops.push(e);
    return { qd, e };
  }

  ops(id, uid, body) {
    const c = this.cachedOne(id, uid), old = this.entry(id, uid);
    const kind = c?.kind || old?.dkind || (KINDS.includes(body.kind) ? body.kind : null);
    if (!kind) return no("Некоректні дані — оновіть сторінку");
    if (!this.st(id)) return no(this.m.unavailable);
    if (!this.can(id, kind)) return no("Недостатньо прав для цієї дії");
    const { qd, e } = this.touch(id, uid, kind, body);
    const have = new Set(e.ops.map((o) => o.uid));
    for (const o of Array.isArray(body.ops) ? body.ops : []) if (o?.uid && !have.has(o.uid)) { e.ops.push(o); have.add(o.uid); }
    this.m.saveQueue(id, qd);
    this.m.changed();
    return ok({ moved: false, draft: this.json(id, uid) });
  }

  // rest "zero" — непораховане вважати нулем (інвентаризація; на сервері, після злиття)
  post(id, uid, body = {}) {
    const d = this.json(id, uid);
    if (!d) return no("Документ не знайдено — оновіть сторінку");
    if (!this.can(id, d.kind)) return no("Недостатньо прав для цієї дії");
    if (d.state.conflicts.length) return no("Спершу вирішіть розбіжності — вони з'явились після роботи без зв'язку");
    const h = d.state.head;
    const zero = d.kind === "inventory" && body.rest === "zero";
    if (d.local && zero) return no("«Вважати, що їх 0» без зв'язку недоступне: залиште непораховане як є або проведіть, коли буде зв'язок");
    if (d.local) {
      // документ знає лише ця каса — звичайний документ без зв'язку (той самий шлях, що й раніше)
      const r = this.e.stockPost(id, { kind: d.kind, warehouse_id: h.wh, supplier_id: h.supplier || null, comment: h.comment, date: h.date || undefined, time: h.date ? h.time : undefined,
        lines: d.state.lines.map((l) => ({ id: l.id, qty: l.qty, buy_price: l.buy, buy_currency: l.buyCur, sale_price: l.sale, sale_currency: l.saleCur })) });
      if (r.json.ok) {
        const qd = this.m.queue(id);
        qd.ops = qd.ops.filter((o) => !(o.kind === "draft" && o.draft === uid));
        this.m.saveQueue(id, qd);
        this.m.changed();
      }
      return r;
    }
    if (d.kind === "writeoff" && !String(h.comment || "").trim()) return no("Вкажіть причину списання", { errors: { comment: ["Вкажіть причину списання"] } });
    if (!d.state.lines.length) return no("Додайте хоча б один товар");
    const { qd, e } = this.touch(id, uid, d.kind);
    e.post = true;
    if (zero) e.rest = "zero";
    this.m.saveQueue(id, qd);
    this.m.changed();
    return ok({ id: null, number: null, draft: { ...d, status: "open" },
      message: `${LABEL[d.kind]} проведеться, щойно з'явиться зв'язок: спершу звіримо з тим, що зробили інші` });
  }

  drop(id, uid) {
    const d = this.json(id, uid);
    if (!d) return ok({ draft: null });
    if (!this.can(id, d.kind)) return no("Недостатньо прав для цієї дії");
    const qd = this.m.queue(id);
    if (d.local) qd.ops = qd.ops.filter((o) => !(o.kind === "draft" && o.draft === uid));
    else this.touch(id, uid, d.kind).e.drop = true;
    this.m.saveQueue(id, qd);
    this.m.changed();
    return ok({ draft: null });
  }
}
