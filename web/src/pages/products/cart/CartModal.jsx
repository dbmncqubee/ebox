// Кошик (каса) — вікно поверх сторінки товарів: товари ліворуч, праворуч покупець і бонуси, оплата (готівка / картка /
// змішана), чек. Відкривається кнопкою з візком у панелі (порожній кошик не відкривається); товари додаються й при
// закритому вікні — кнопкою в рядку чи сканером, число на візку показує, скільки їх.
// Свій кошик у кожного користувача в кожному магазині (localStorage). Ціни й залишки сервер перевіряє сам.
// Робочі столи: до 6 кошиків одночасно (кілька покупців — у кожного свій стіл). «+» угорі вікна — новий стіл;
// товари зі сторінки йдуть на обраний стіл; після продажу стіл лишається, лише порожніє.
import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import { api } from "../../../lib/api.js";
import { t } from "../../../lib/i18n.js";
import { money, num, phoneDigits, phoneText, round2 } from "../../../lib/format.js";
import { useApp } from "../../../app/state.jsx";
import { Field, Modal, PhoneField, Segmented, TextField } from "../../../ui/index.js";
import { isDesktop } from "../../../lib/desktop.js";
import { useNarrow } from "../../../lib/phone.js";
import { local } from "../../../lib/storage.js";
import { CartLine, normStamp } from "./CartLine.jsx";
import { WeightModal } from "./WeightModal.jsx";

export const MAX_DESKS = 6;
// { active: номер столу, list: [{ n: 1…6, cart: [рядки] }] }; був лише один кошик (старий ключ) — він стає столом 1
const loadDesks = (key, oldKey) => {
  const d = local.json(key, null);
  const list = Array.isArray(d?.list) ? d.list.filter((x) => x && x.n >= 1 && x.n <= MAX_DESKS && Array.isArray(x.cart)).slice(0, MAX_DESKS) : [];
  if (list.length) return { active: list.some((x) => x.n === d.active) ? d.active : list[0].n, list };
  const old = local.json(oldKey, []);
  return { active: 1, list: [{ n: 1, cart: Array.isArray(old) ? old : [] }] };
};
// стан покупця й оплати столу — кожен стіл пам'ятає свій, поки вікно відкрите
const FRESH = { phone: "", customer: null, custName: "", phoneErr: "", bonusSpend: "", payment: null, cash: "", mixed: "", fiscal: true };
// рядок кошика: товар (id) або вагова етикетка цього товару (кожна етикетка — окремий рядок з вагою з ваг)
// зважений без етикетки — теж окремий рядок (wkey): кожне зважування — своя вага
const lineKey = (l) => (l.label ? `${l.id}:${l.label}` : l.wkey ? `${l.id}:${l.wkey}` : String(l.id));

// catalog — Map(id → дані товару для кошика) зі сторінки; desk — каса цього ПК (лише програма для ПК)
// onCount(n) — скільки рядків у кошику (кнопка з візком: число, порожній — не відкривається)
const CartModal = forwardRef(function CartModal({ ctx, user, catalog, catalogVersion, open, onClose, onSold, onCount, desk, inline = false, payLocked = false }, ref) {
  const { toast, confirm, closeConfirm } = useApp();
  const storeId = ctx.store.id;
  const OLD_KEY = `ebox-lite:cart:u${user.id}:s${storeId}`, KEY = `ebox-lite:desks:u${user.id}:s${storeId}`;
  const canDiscount = !!ctx.can.sell_discount, canBonusSpend = !!ctx.can.bonus_spend;
  const bonusCfg = ctx.network.bonus;
  const fiscalChoice = ctx.prro.mode !== "off" && ctx.can.fiscal_choice;
  const [desks, setDesks] = useState(() => loadDesks(KEY, OLD_KEY));
  const active = desks.active;
  const cart = useMemo(() => desks.list.find((d) => d.n === active)?.cart || [], [desks, active]);
  // зміна кошика — завжди обраного столу
  const setCart = useCallback((v) => setDesks((D) => ({ ...D, list: D.list.map((d) => (d.n === D.active ? { ...d, cart: typeof v === "function" ? v(d.cart) : v } : d)) })), []);
  const [payment, setPayment] = useState(null);
  const [cash, setCash] = useState("");
  const [mixed, setMixed] = useState("");
  const [phone, setPhone] = useState("");
  const [customer, setCustomer] = useState(null);
  const [phoneErr, setPhoneErr] = useState("");
  const [custName, setCustName] = useState("");
  const [bonusSpend, setBonusSpend] = useState("");
  const [fiscal, setFiscal] = useState(true);
  const [termId, setTermId] = useState(null);
  const [busy, setBusy] = useState(false);
  const [hold, setHold] = useState(true);       // поки дані «невидимих» товарів вантажаться — кошик не перезаписуємо
  const [bump, setBump] = useState(0);
  const cashRef = useRef(null), mixRef = useRef(null), lookupTimer = useRef(null);
  const busyRef = useRef(false);
  busyRef.current = busy;                         // під час оплати кошик з інших пристроїв не підміняємо

  // Товари кошика, чиїх рядків ще немає на сторінці, — дані з сервера (а не викидаємо з кошика)
  useEffect(() => {
    const missing = [...new Set(desks.list.flatMap((d) => d.cart.map((l) => l.id)))].filter((id) => !catalog.has(id));
    if (!missing.length) { setHold(false); return; }
    api.get(`/api/stores/${storeId}/products/cart?ids=${missing.join(",")}`).then((d) => {
      (d.items || []).forEach((it) => catalog.set(it.id, { ...it, price: parseFloat(it.price), stock: parseFloat(it.stock) }));
      setHold(false);
    });
  }, []); // eslint-disable-line
  // звіряємо кошик з каталогом: зниклі товари прибираємо, кількість — не більше залишку
  // «Продавати без залишку» — у кошику лишається все, кількість не обмежена залишком (залишок піде в мінус)
  const sellNeg = !!ctx.store.sell_negative;
  const keep = (c) => (sellNeg ? c.filter((l) => catalog.has(l.id))
    : c.filter((l) => catalog.has(l.id) && catalog.get(l.id).stock > 0).map((l) => ({ ...l, qty: Math.min(l.qty, catalog.get(l.id).stock) })));
  const lines = useMemo(() => (hold ? [] : keep(cart)), [cart, hold, catalogVersion]); // eslint-disable-line
  useEffect(() => {
    if (hold) return;
    local.setJson(KEY, { active, list: desks.list.map((d) => ({ n: d.n, cart: keep(d.cart) })) });
    local.set(OLD_KEY, null);
  }, [desks, hold, catalogVersion, KEY]); // eslint-disable-line

  // Кошик — один на всіх пристроях цього користувача (сервер: routes/stores/cartSync.js): додали товар на телефоні — він
  // одразу в кошику на ПК, де й оплачують (картка — через термінал каси). Свою зміну надсилаємо за 0,3 с; чужу отримуємо
  // одразу (запит чекає на сервері). Обидва пристрої змінили одночасно — лишається та, що встигла першою.
  const syncRef = useRef({ version: 0, sent: "", ready: false, pending: false, timer: null });
  const syncUrl = `/api/stores/${storeId}/cart-sync`;
  const snapshot = (D) => JSON.stringify({ active: D.active, list: D.list.map((d) => ({ n: d.n, cart: d.cart })) });
  const adopt = useCallback(async (data) => {
    const list = Array.isArray(data?.list) ? data.list.filter((d) => d && Number.isInteger(d.n) && Array.isArray(d.cart)) : null;
    if (!list) return;
    const ids = [...new Set(list.flatMap((d) => d.cart.map((l) => l.id)))].filter((id) => !catalog.has(id));
    if (ids.length) {
      const d = await api.get(`/api/stores/${storeId}/products/cart?ids=${ids.join(",")}`);
      (d.items || []).forEach((it) => catalog.set(it.id, { ...it, price: parseFloat(it.price), stock: parseFloat(it.stock) }));
    }
    const next = list.length ? { active: list.some((d) => d.n === data.active) ? data.active : list[0].n, list } : { active: 1, list: [{ n: 1, cart: [] }] };
    syncRef.current.sent = snapshot(next);         // це вже на сервері — назад не надсилаємо
    setDesks(next);
  }, [catalog, storeId]); // eslint-disable-line react-hooks/exhaustive-deps
  const push = useCallback(async (payload) => {
    const s = syncRef.current;
    s.pending = true;
    const r = await api.post(syncUrl, { data: JSON.parse(payload), version: s.version });
    s.pending = false;
    if (r.ok) { s.version = r.version; s.sent = payload; }
    else if (r.conflict) { s.version = r.version; if (r.data) await adopt(r.data); }
  }, [syncUrl, adopt]);
  // своя зміна → на сервер
  useEffect(() => {
    const s = syncRef.current;
    if (hold || !s.ready) return undefined;
    const payload = snapshot(desks);
    if (payload === s.sent) return undefined;
    s.pending = true;
    clearTimeout(s.timer);
    s.timer = setTimeout(() => push(payload), 300);
    return undefined;
  }, [desks, hold, push]); // eslint-disable-line react-hooks/exhaustive-deps
  // чужа зміна (інший пристрій) → сюди одразу: запит чекає на сервері, поки кошик зміниться (до 20 с), і повторюється.
  // Уперше — що на сервері (немає — надсилаємо свій кошик). Сторінку сховано — чекаємо, поки її знову видно
  useEffect(() => {
    if (hold) return undefined;
    let stop = false;
    const ctrl = new AbortController();
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const visible = () => new Promise((r) => { const on = () => { if (!document.hidden || stop) { document.removeEventListener("visibilitychange", on); r(); } }; document.addEventListener("visibilitychange", on); on(); });
    (async () => {
      while (!stop) {
        if (document.hidden) { await visible(); continue; }
        const s = syncRef.current;
        let r;
        try { r = await api.get(s.ready ? `${syncUrl}?after=${s.version}&wait=1` : syncUrl, { signal: ctrl.signal }); } catch { r = null; }
        if (stop) return;
        if (!r?.ok) { await sleep(3000); continue; }
        if (s.pending || busyRef.current) { await sleep(400); continue; }
        if (!s.ready) {
          s.ready = true;
          s.version = r.version || 0;
          if (r.version && r.data) await adopt(r.data);
          else setDesks((D) => ({ ...D }));             // сервер порожній — наш кошик піде туди
          continue;
        }
        if (r.version > s.version) { s.version = r.version; if (r.data) await adopt(r.data); }
      }
    })();
    return () => { stop = true; ctrl.abort(); };
  }, [hold, syncUrl, adopt]);
  // скільки кожного товару вже лежить на інших столах — разом не більше залишку
  const others = useMemo(() => {
    const m = new Map();
    desks.list.forEach((d) => { if (d.n !== active) d.cart.forEach((l) => m.set(l.id, (m.get(l.id) || 0) + l.qty)); });
    return m;
  }, [desks.list, active]);
  const left = useCallback((id) => (sellNeg ? Infinity : Math.max(0, catalog.get(id).stock - (others.get(id) || 0))), [catalog, others, sellNeg]);

  // підакцизні: марка на кожну одиницю — інакше оплату не пропускаємо
  const stampsLeft = lines.reduce((s, l) => s + (catalog.get(l.id).excise ? Math.max(0, l.qty - (l.excise?.length || 0)) : 0), 0);
  const linePrice = (l) => (canDiscount && l.price != null ? l.price : catalog.get(l.id).price);
  const regular = (p) => (p.base_price != null ? parseFloat(p.base_price) : p.price);
  const total = round2(lines.reduce((s, l) => s + linePrice(l) * l.qty, 0));
  const discount = round2(lines.reduce((s, l) => s + Math.max(0, regular(catalog.get(l.id)) - linePrice(l)) * l.qty, 0));
  const balance = customer ? parseFloat(customer.bonus) || 0 : 0;
  const spend = round2(Math.min(Math.max(num(bonusSpend), 0), Math.min(balance, total)));
  const due = round2(total - spend);
  const digits = phoneDigits(phone);

  // очікуване нарахування — ті самі правила, що й на сервері
  const earn = (() => {
    if (!customer || !bonusCfg.enabled) return 0;
    const minTotal = parseFloat(bonusCfg.min_total) || 0;
    const minOk = minTotal <= 0 || total >= minTotal;
    const netValue = parseFloat(bonusCfg.value) || 0;
    let earned = 0, shared = 0;
    lines.forEach((l) => {
      const b = catalog.get(l.id).bonus || { mode: "inherit" };
      const sum = round2(linePrice(l) * l.qty);
      if (b.mode === "none") return;
      if (b.mode !== "percent" && b.mode !== "fixed") { shared += sum; return; }
      if (b.when === "min" && !minOk) return;
      const own = parseFloat(b.value) || 0;
      earned += b.mode === "percent" ? round2(sum * own / 100) : round2(own * l.qty);
    });
    if (shared > 0 && minOk && netValue > 0) earned += bonusCfg.mode === "percent" ? round2(shared * netValue / 100) : round2(netValue);
    const cap = parseFloat(bonusCfg.max) || 0;
    if (cap > 0 && earned > cap) earned = cap;
    return round2(Math.max(earned, 0));
  })();

  const setQty = (key, qty, silent) => {
    const line = lines.find((l) => lineKey(l) === key);
    if (!line) return;
    const p = catalog.get(line.id);
    if (p.whole) qty = Math.round(qty);
    qty = Math.round(qty * 1000) / 1000;
    const max = left(line.id);
    if (qty > max) { qty = p.whole ? Math.floor(max) : max; if (!silent) toast(t("cart.max_reached"), "error"); }
    setCart(lines.flatMap((l) => (lineKey(l) !== key ? [l] : qty <= 0 ? [] : [{ ...l, qty, ...(l.excise ? { excise: l.excise.slice(0, qty) } : {}) }])));
  };
  // з таблиці: + 1 (або новий рядок)
  const add = useCallback((id) => {
    setCart((old) => {
      const cur = old.filter((l) => catalog.has(l.id));
      const line = cur.find((l) => l.id === id && !l.label && !l.wkey);
      const max = left(id);
      if (line) {
        if (line.qty >= max) { toast(t("cart.max_reached"), "error"); return old; }
        return cur.map((l) => (l === line ? { ...l, qty: Math.min(l.qty + 1, max) } : l));
      }
      if (max <= 0) { toast(t("cart.max_reached"), "error"); return old; }
      setBump((b) => b + 1);
      return [...cur, { id, qty: Math.min(1, max) }];
    });
  }, [catalog, toast, left, setCart]);
  // з етикетки ваг: окремий рядок з вагою; та сама етикетка вдруге — ні; разом з іншими рядками — не більше залишку
  const addLabel = useCallback(({ id, qty, label }) => {
    const cur = cart.filter((l) => catalog.has(l.id));
    if (cur.some((l) => l.label === label)) { toast(t("scale.err_dup", { code: label }), "error"); return false; }
    const taken = cur.filter((l) => l.id === id).reduce((a, l) => a + l.qty, 0);
    if (taken + qty > left(id) + 1e-9) { toast(t("cart.max_reached"), "error"); return false; }
    setCart([...cur, { id, qty, label }]);
    setBump((x) => x + 1);
    return true;
  }, [cart, catalog, toast, left, setCart]);
  // вагові товари без етикетки: вікно «Вага» — новий рядок або нова вага наявного (key)
  const [weigh, setWeigh] = useState(null);       // { id, key? }
  const openWeigh = useCallback((id, key = null) => setWeigh({ id, key }), []);
  const onWeighed = (qty) => {
    const { id, key } = weigh;
    const cur = cart.filter((l) => catalog.has(l.id));
    const taken = cur.filter((l) => l.id === id && lineKey(l) !== key).reduce((a, l) => a + l.qty, 0);
    if (taken + qty > left(id) + 1e-9) { toast(t("cart.max_reached"), "error"); return false; }
    if (key) setCart(cur.map((l) => (lineKey(l) === key ? { ...l, qty } : l)));
    else { setCart([...cur, { id, qty, wkey: `w${Date.now().toString(36)}` }]); setBump((x) => x + 1); }
    setWeigh(null);
    return true;
  };
  // акцизна марка, відсканована в загальний пошук: до останнього рядка, де марок ще бракує (товар → марка → товар → марка)
  const addStamp = useCallback((raw) => {
    const s = normStamp(raw);
    if (s.length < 4 || s.length > 64) return { error: t("excise.err_stamp_short") };
    if (lines.some((l) => (l.excise || []).includes(s))) return { error: t("excise.err_dup", { stamp: s }) };
    const line = [...lines].reverse().find((l) => catalog.get(l.id).excise && (l.excise?.length || 0) < l.qty);
    if (!line) return null;
    const list = [...(line.excise || []), s];
    setCart(lines.map((l) => (l === line ? { ...l, excise: list } : l)));
    return { name: catalog.get(line.id).name, have: list.length, need: line.qty };
  }, [lines, catalog, setCart]);
  // goDesk / addDesk — для списку столів біля кнопки кошика на сторінці (оголошені нижче, тож через ref)
  const deskApi = useRef({});
  useImperativeHandle(ref, () => ({ add, addLabel, addStamp, stampsLeft, weigh: openWeigh, count: lines.length,
    goDesk: (n) => deskApi.current.goDesk(n), addDesk: () => deskApi.current.addDesk() }),
    [add, addLabel, addStamp, stampsLeft, openWeigh, lines.length]);

  // Покупець: 10 цифр — шукаємо в базі
  const onPhone = (v) => {
    const d = phoneDigits(v);
    setPhone(phoneText(d)); setPhoneErr("");
    clearTimeout(lookupTimer.current);
    if (d.length !== 10) { setCustomer(null); return; }
    const at = active;
    lookupTimer.current = setTimeout(async () => {
      const r = await api.get(`/api/stores/${storeId}/customers/lookup?phone=${d}`);
      if (activeRef.current !== at) return;        // поки шукали, касир перейшов на інший стіл
      if (!r.ok) { setPhoneErr(r.error || t("err.phone")); setCustomer(null); }
      else setCustomer(r.found ? r : { id: null, name: "", short_name: "", initials: "+", bonus: "0" });
    }, 250);
  };
  const clearPhone = () => { setPhone(""); setCustName(""); setCustomer(null); setPhoneErr(""); setBonusSpend(""); };
  useEffect(() => { if (!(canBonusSpend && customer && bonusCfg.enabled && balance > 0)) setBonusSpend(""); }, [customer]); // eslint-disable-line

  // Робочі столи: перейти — покупець і оплата цього столу ховаються, а того — повертаються
  const activeRef = useRef(active);
  activeRef.current = active;
  const stash = useRef({});
  const restore = (s) => {
    clearTimeout(lookupTimer.current);
    setPhone(s.phone); setCustomer(s.customer); setCustName(s.custName); setPhoneErr(s.phoneErr);
    setBonusSpend(s.bonusSpend); setPayment(s.payment); setCash(s.cash); setMixed(s.mixed); setFiscal(s.fiscal);
  };
  const park = () => { stash.current[active] = { phone, customer, custName, phoneErr, bonusSpend, payment, cash, mixed, fiscal }; };
  const goDesk = (n) => {
    if (n === active || busy) return;
    park(); restore({ ...FRESH, ...stash.current[n] });
    setDesks((D) => ({ ...D, active: n }));
  };
  const addDesk = () => {
    if (desks.list.length >= MAX_DESKS || busy) return;
    const n = [1, 2, 3, 4, 5, 6].find((x) => !desks.list.some((d) => d.n === x));
    park(); restore(FRESH); delete stash.current[n];
    setDesks((D) => ({ active: n, list: [...D.list, { n, cart: [] }].sort((a, b) => a.n - b.n) }));
  };
  // прибрати можна лише порожній стіл, і не останній
  const dropDesk = (n) => {
    if (desks.list.length < 2 || busy) return;
    delete stash.current[n];
    const rest = desks.list.filter((d) => d.n !== n);
    if (n === active) {
      const next = [...rest].reverse().find((d) => d.n < n) || rest[0];
      restore({ ...FRESH, ...stash.current[next.n] });
      setDesks({ active: next.n, list: rest });
    } else setDesks((D) => ({ ...D, list: D.list.filter((d) => d.n !== n) }));
  };
  // «Очистити» — стіл лишається, порожніє разом з покупцем і оплатою
  const clearDesk = () => { setCart([]); restore(FRESH); };
  const deskCount = (d) => (d.n === active ? lines.length : keep(d.cart).length);
  deskApi.current = { goDesk, addDesk };

  const terms = desk?.terminals() || [];
  useEffect(() => { setTermId((terms.find((x) => x.default) || terms[0])?.id || null); }, [terms.map((x) => x.id).join()]); // eslint-disable-line
  const mixedOk = payment !== "mixed" || (num(mixed) > 0 && num(mixed) < due);
  const cashDiff = payment === "cash" && cash !== "" ? round2(num(cash) - due) : null;
  const setStamps = (id, list) => setCart(lines.map((x) => (x.id === id ? { ...x, excise: list } : x)));
  const ready = lines.length > 0 && payment !== null && mixedOk && !(cashDiff !== null && cashDiff < 0) && !busy && stampsLeft === 0;
  // чого бракує для оплати: «Оплатити» не блідне (вимкнена кнопка не каже, що робити) — натиснули, і вона пояснює й показує поле
  const missing = stampsLeft > 0 ? [t("pay.need_stamps", { n: stampsLeft }), ".stamp-box"]
    : payment === null ? [t("pay.need_method"), ".cart__foot > .segmented"]
    : !mixedOk ? [t("cart.mixed_err"), "#cart-mixed"]
    : cashDiff !== null && cashDiff < 0 ? [t("pay.need_cash"), "#cart-cash"] : null;
  const [nudge, setNudge] = useState(false);
  const tryPay = () => {
    // зміну не відкрито (чи вона на іншому пристрої) — товари в чеку лишаються, провести продаж не можна
    if (payLocked) { toast(t("cart.pay_locked"), "error"); return; }
    if (ready) { checkout(); return; }
    if (!missing) return;
    toast(missing[0], "error");
    const el = document.querySelector(`#cart-modal ${missing[1]}`);
    el?.scrollIntoView({ block: "center", behavior: "smooth" });
    if (el?.matches("input")) el.focus({ preventScroll: true });
    setNudge(true); setTimeout(() => setNudge(false), 1200);
  };

  const checkout = async () => {
    if (!ready) return;
    const soldAt = active;
    setBusy(true);
    try {
      const body = {
        items: lines.map((l) => ({ id: l.id, qty: l.qty, price: linePrice(l), ...(l.label ? { label: l.label } : {}),
          ...(catalog.get(l.id).excise ? { excise: l.excise || [] } : {}) })), payment,
        cash_given: payment === "cash" && cash !== "" ? cash : null, cash_part: payment === "mixed" ? mixed : null,
        phone: digits, customer_name: custName.trim(), bonus_spend: spend, fiscal: fiscalChoice ? fiscal : null,
      };
      const sell = (b) => api.post(`/api/stores/${storeId}/sell`, b);
      let data;
      if (desk?.binding) body.workstation = { id: desk.binding.workstation_id, token: desk.binding.token };
      if (desk?.hasTerminal() && (payment === "card" || payment === "mixed")) {
        // 1) сервер перевіряє кошик і каже точну суму для терміналу — нічого ще не продано
        const pre = await sell({ ...body, dry_run: true });
        if (!pre.ok) { toast(pre.error, "error"); return; }
        // термінал не на зв'язку — звичайна оплата карткою: касир сам вводить суму на терміналі
        const manual = async () => {
          const r = await sell(body);
          if (r.ok) r.manual = desk.msg("manual", { amount: money(Number(pre.card_amount)) });
          return r;
        };
        if (desk.online(termId) === false) data = await manual();
        else {
          // 2) оплата на терміналі каси
          const res = await desk.pay(pre.card_amount, termId);
          if (!res.ok && res.unreachable) data = await manual();
          else if (!res.ok) {
            toast(res.cancelled && /перерван/i.test(res.error || "") ? desk.msg("cancelled") : desk.msg("declined", { reason: res.error }), res.cancelled ? "info" : "error");
            return;
          } else {
            body.card_tx = res.tx;
            // 3) чек з даними транзакції; не збережеться — касир бачить RRN, щоб скасувати оплату
            const done = await sell(body);
            if (!done.ok) { toast(desk.msg("savedFail", { rrn: res.tx.rrn || "—", reason: done.error || "" }), "error", 0); return; }
            data = done;
          }
        }
      } else data = await sell(body);
      if (data.ok) {
        // стіл лишається — лише порожніє (наступний покупець — на тому ж столі)
        setDesks((D) => ({ ...D, list: D.list.map((d) => (d.n === soldAt ? { ...d, cart: [] } : d)) }));
        restore(FRESH);
        onClose();
        toast(data.message, "success");
        if (data.warning) toast(data.warning, "error");
        if (data.manual) toast(data.manual, "info", 0);
        onSold?.(data.receipt_url);
        return;
      }
      toast(data.error, "error");
    } finally { setBusy(false); }
  };
  const choosePay = (v) => {
    setPayment(v);
    setTimeout(() => (v === "cash" ? cashRef.current : v === "mixed" ? mixRef.current : null)?.focus(), 0);
  };
  const enter = (e) => { if (e.key === "Enter") { e.preventDefault(); checkout(); } };
  // сторінці (кнопка з візком): скільки рядків на обраному столі, який стіл і чи є що відкривати;
  // єдиний стіл спорожнів (продано, очищено) — вікно закривається, кілька столів — лишається (перейти на інший)
  const many = desks.list.length > 1;
  const deskSig = hold ? "" : desks.list.map((d) => `${d.n}:${deskCount(d)}`).join();
  // + сума чека — для плашки чека внизу на телефоні
  useEffect(() => {
    if (!hold) onCount?.({ n: lines.length, desk: active, list: desks.list.map((d) => ({ n: d.n, count: deskCount(d) })), busy, total });
  }, [lines.length, hold, active, deskSig, busy, total]); // eslint-disable-line
  // порожній кошик теж відкривається (видно столи й підказку); закривається сам лише коли єдиний стіл щойно спорожнів
  // (продано чи очищено), а не коли його відкрили порожнім
  const hadLines = useRef(lines.length);
  useEffect(() => {
    if (!inline && open && !hold && !lines.length && hadLines.current > 0 && !many) onClose();
    hadLines.current = lines.length;
  }, [open, hold, lines.length, many]); // eslint-disable-line
  const known = !!customer;
  // вузький екран: «Оплатити» — окрема панель унизу вікна (завжди видна, нічого не закриває); ширше — під оплатою праворуч
  // кошик праворуч на «Продажі» (inline) — завжди видно; «Оплатити» внизу колонки
  const narrow = useNarrow() && !inline;
  const payBtn = (
    <button type="button" className="btn btn--primary btn--block cart__pay-btn" disabled={!lines.length || busy || payLocked} aria-busy={busy || undefined}
      title={payLocked ? t("cart.pay_locked") : undefined} onClick={tryPay}>
      <span className="ms">{payLocked ? "lock" : "check_circle"}</span>{t(payLocked ? "cart.pay_locked_btn" : "cart.pay")}<span className="cart__pay-sum">{money(due)}</span></button>
  );
  const showBonus = canBonusSpend && known && bonusCfg.enabled && balance > 0;
  return (
    <>
      <CartBadge bump={bump} />
      <WeightModal target={weigh && catalog.get(weigh.id) ? { p: catalog.get(weigh.id), qty: weigh.key ? lines.find((l) => lineKey(l) === weigh.key)?.qty : null } : null}
        onClose={() => setWeigh(null)} onDone={onWeighed} />
      <Modal inline={inline} open={inline || (open && !hold)} onClose={onClose} id="cart-modal" className={`modal--cart cart${inline ? " cart--inline" : ""}`} footer={narrow && lines.length > 0 ? payBtn : null} footerClass="cart__dock"
        title={!inline ? <>{t("cart.title")} <span className="chip nums">{lines.length}</span></> : <>
          <DeskMenu list={desks.list.map((d) => ({ n: d.n, count: deskCount(d) }))} active={active} busy={busy}
            onPick={goDesk} onAdd={addDesk} canAdd={desks.list.length < MAX_DESKS}
            onDrop={(n, cnt) => (cnt ? confirm({ title: t("desk.remove"), text: t("desk.remove_full", { n, count: cnt }), okLabel: t("desk.remove"), icon: "delete",
              onOk: () => { closeConfirm(); dropDesk(n); } }) : dropDesk(n))} /></>}
        headerActions={<button type="button" className="btn btn--text" disabled={!lines.length || busy} onClick={clearDesk}>{t("cart.clear")}</button>}>
        {/* робочі столи — по центру між шапкою й колонками; «+» — ще один стіл (до 6). «Продаж» на ПК — випадним списком у шапці */}
        {!inline && (
        <div className="desks" role="group" aria-label={t("desk.bar")}>
          {desks.list.map((d) => {
            const on = d.n === active, cnt = deskCount(d);
            return (
              <div key={d.n} className={`desks__tab${on ? " is-active" : ""}`}>
                <button type="button" aria-pressed={on} className="desks__pick" data-desk={d.n} disabled={busy && !on} onClick={() => goDesk(d.n)}
                  title={cnt ? t("desk.title_n", { n: d.n, count: cnt }) : t("desk.title_empty", { n: d.n })}>
                  <span className="ms">{cnt ? "shopping_basket" : "person"}</span><span><span className="desks__word">{t("desk.word")} </span>{d.n}</span>
                  {cnt > 0 && <span className="desks__count">{cnt}</span>}
                </button>
                {!cnt && many && (
                  <button type="button" className="desks__del" disabled={busy} title={t("desk.remove")} aria-label={t("desk.remove")} onClick={() => dropDesk(d.n)}>
                    <span className="ms">close</span></button>
                )}
              </div>
            );
          })}
          {/* досягли максимуму — кнопки «+» немає зовсім */}
          {desks.list.length < MAX_DESKS && (
            <button type="button" className="desks__add" data-desk-add disabled={busy} onClick={addDesk} title={t("desk.add")} aria-label={t("desk.add")}>
              <span className="ms">add</span></button>
          )}
        </div>
        )}
        <div className="cart__grid">
          <div className="cart__items">
            {!lines.length && (
              <div className="empty cart__empty">
                <span className="empty__icon ms">add_shopping_cart</span>
                <p className="empty__title">{t("desk.empty", { n: active })}</p>
                <p className="empty__text">{t("desk.empty_hint")}</p>
                {!inline && <button type="button" className="btn" onClick={onClose}><span className="ms">inventory_2</span>{t("desk.to_products")}</button>}
              </div>
            )}
            <ul className="cart__lines">
              {lines.map((l) => <CartLine key={lineKey(l)} l={l} p={catalog.get(l.id)} price={linePrice(l)} regular={regular(catalog.get(l.id))} max={left(l.id)} canDiscount={canDiscount}
                onQty={(q) => setQty(lineKey(l), q)} onStamps={(list) => setStamps(l.id, list)} onWeigh={() => openWeigh(l.id, lineKey(l))}
                onPrice={(v) => setCart(lines.map((x) => { if (x.id !== l.id) return x; const { price: _old, ...rest } = x; return v === null ? rest : { ...x, price: v }; }))} />)}
            </ul>
          </div>
          <footer className="cart__foot" hidden={!lines.length}>
            <div className="cart__row" hidden={discount <= 0}><span>{t("cart.discount")}</span><span>−{money(discount)}</span></div>
            <div className="cart__total"><span>{t("cart.total")}</span><strong>{money(total)}</strong></div>
            <div className="cart__customer">
              <PhoneField label={t("cart.phone")} id="cart-phone" error={phoneErr} value={phone} onChange={onPhone} onClear={digits.length ? clearPhone : null} />
              {known && (
                <div className="customer-card">
                  <span className="avatar avatar--md">{customer.initials || "?"}</span>
                  <div className="customer-card__info">
                    <span className="customer-card__name">{customer.name || t("cart.customer_new")}</span>
                    <span className="customer-card__bonus">{t("cart.bonus_available", { value: money(balance) })}</span>
                  </div>
                </div>
              )}
              {digits.length === 10 && (!known || !customer.name) && (
                <TextField label={t("customers.name")} id="cart-customer-name" autoComplete="off" placeholder={t("customers.name")} value={custName} onChange={setCustName} />
              )}
              {showBonus && (
                <Field label={t("cart.bonus_spend")} htmlFor="cart-bonus" hint={t("cart.bonus_available", { value: money(balance) })}>
                  <div className="combo">
                    <input className="combo__input" id="cart-bonus" type="number" min="0" step="0.01" inputMode="decimal" placeholder="0" value={bonusSpend}
                      onChange={(e) => setBonusSpend(e.target.value)} onBlur={() => setBonusSpend(spend ? spend.toFixed(2) : "")} />
                    <button type="button" className="btn btn--text combo__action" onClick={() => setBonusSpend(Math.min(balance, total).toFixed(2))}>{t("cart.bonus_all")}</button>
                  </div>
                </Field>
              )}
              <div className="cart__row" hidden={!(earn > 0)}><span>{t("cart.bonus_will_earn", { value: money(earn) })}</span></div>
              <div className="cart__row cart__row--due" hidden={spend <= 0}><span>{t("cart.to_pay")}</span><strong>{money(due)}</strong></div>
            </div>
            <p className="cart__label" id="cart-pay-label">{t("cart.payment")}</p>
            <Segmented name="payment" value={payment} onChange={choosePay} ariaLabel={t("cart.payment")} className={nudge && payment === null ? "is-nudge" : ""}
              options={[["cash", "payments", "cart.cash"], ["card", "credit_card", "cart.card"], ["mixed", "call_split", "cart.mixed_short"]]
                .map(([value, icon, lab]) => ({ value, icon, label: t(lab) }))} />
            {/* у каси кілька терміналів — касир обирає, на який піде оплата (основний обрано одразу) */}
            {isDesktop && terms.length > 1 && (payment === "card" || payment === "mixed") && (
              <div className="field">
                <span className="field__label">{t("ws.cart_terminal")}</span>
                <div className="pick-list" role="radiogroup" aria-label={t("ws.cart_terminal")}>
                  {terms.map((x) => (
                    <label key={x.id} className="pick-row pick-row--compact" title={x.name}>
                      <input type="radio" name="pay_terminal" className="sr-only" checked={termId === x.id} onChange={() => setTermId(x.id)} />
                      <span className="ms">contactless</span><span className="pick-row__body"><b>{x.name}</b></span><span className="ms pick-row__check">check_circle</span>
                    </label>
                  ))}
                </div>
              </div>
            )}
            {fiscalChoice && (
              <label className="check">
                <input type="checkbox" checked={fiscal} onChange={(e) => setFiscal(e.target.checked)} />
                <span className="check__body"><b>{t("cart.fiscal")}</b><i>{t("cart.fiscal_hint")}</i></span>
              </label>
            )}
            {/* картка без терміналу на цій касі: суму на терміналі вводять вручну */}
            {isDesktop && (payment === "card" || payment === "mixed") && !desk?.hasTerminal() && (
              <p className="note note--sm"><span className="ms">contactless</span><span>{t("ws.cart_hint")}</span></p>
            )}
            <div className="field" hidden={payment !== "mixed"}>
              <label className="field__label" htmlFor="cart-mixed">{t("cart.mixed_cash")}</label>
              <input ref={mixRef} className="field__input" id="cart-mixed" type="number" min="0" step="0.01" inputMode="decimal" placeholder="0.00"
                value={mixed} onChange={(e) => setMixed(e.target.value)} onKeyDown={enter} />
              <p className={`cart__change${payment === "mixed" && mixed !== "" && !mixedOk ? " is-short" : ""}`}>
                {payment === "mixed" ? (mixedOk ? (num(mixed) > 0 ? t("cart.mixed_rest", { value: money(round2(due - num(mixed))) }) : "") : (mixed !== "" ? t("cart.mixed_err") : "")) : ""}</p>
            </div>
            <div className="field" hidden={payment !== "cash"}>
              <label className="field__label" htmlFor="cart-cash">{t("cart.given")}</label>
              <input ref={cashRef} className="field__input" id="cart-cash" type="number" min="0" step="0.01" inputMode="decimal" placeholder="0.00"
                value={cash} onChange={(e) => setCash(e.target.value)} onKeyDown={enter} />
              <p className={`cart__change${cashDiff > 0 ? " is-big" : ""}${cashDiff !== null && cashDiff < 0 ? " is-short" : ""}`}>
                {cashDiff !== null && !isNaN(cashDiff) ? t(cashDiff < 0 ? "cart.short" : "cart.change", { value: money(Math.abs(cashDiff)) }) : ""}</p>
            </div>
            {stampsLeft > 0 && <p className="note note--amber note--sm"><span className="ms">qr_code_scanner</span><span>{t("excise.scan_left", { n: stampsLeft })}</span></p>}
            {!narrow && <div className="cart__pay">{payBtn}</div>}
          </footer>
        </div>
      </Modal>
    </>
  );
});
export default CartModal;

// Лічильник на кнопці кошика = кількість позицій (рядків); рендериться в кнопку через портал-ідентифікатор
function CartBadge({ bump }) {
  useEffect(() => {
    if (!bump) return;
    const el = document.querySelector("[data-cart-badge]");
    if (!el) return;
    el.classList.remove("is-bump"); void el.offsetWidth; el.classList.add("is-bump");
  }, [bump]);
  return null;
}

// Кошики — випадним списком замість заголовка чека (ПК, «Продаж»): кнопка «Кошик N ⇕» (як кнопка профілю); у списку — усі кошики
// з кількістю позицій, «×» — видалити (з товарами — з підтвердженням; останній не видаляється), унизу — «Новий кошик»
function DeskMenu({ list, active, busy, canAdd, onPick, onAdd, onDrop }) {
  const [open, setOpen] = useState(false);
  const box = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const out = (e) => { if (!box.current?.contains(e.target)) setOpen(false); };
    const esc = (e) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("pointerdown", out); document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("pointerdown", out); document.removeEventListener("keydown", esc); };
  }, [open]);
  const cur = list.find((d) => d.n === active);
  const many = list.length > 1;
  return (
    <span className="desk-pick" ref={box}>
      <button type="button" className={`btn desk-pick__btn${open ? " is-open" : ""}`} aria-haspopup="menu" aria-expanded={open} disabled={busy}
        title={t("desk.pick")} onClick={() => setOpen(!open)}>
        <span className="ms">shopping_cart</span>{t("desk.word")} {active}<span className="chip nums">{cur?.count || 0}</span>
        <span className="ms desk-pick__chev">unfold_more</span>
      </button>
      {open && (
        <span className="desk-pick__menu popover" role="menu" aria-label={t("desk.bar")}>
          {list.map((d) => (
            <span key={d.n} className={`desk-pick__row${d.n === active ? " is-current" : ""}`}>
              <button type="button" role="menuitemradio" aria-checked={d.n === active} className="desk-pick__item" data-desk={d.n}
                onClick={() => { setOpen(false); onPick(d.n); }}>
                <span className="ms">shopping_cart</span>{t("desk.word")} {d.n}
                {d.count > 0 && <span className="desks__count">{d.count}</span>}
              </button>
              {many && (
                <button type="button" className="icon-btn desk-pick__del" title={t("desk.remove")} aria-label={`${t("desk.remove")} ${d.n}`}
                  onClick={() => { setOpen(false); onDrop(d.n, d.count); }}><span className="ms">close</span></button>
              )}
            </span>
          ))}
          {canAdd && (
            <button type="button" role="menuitem" className="desk-pick__item desk-pick__add" data-desk-add onClick={() => { setOpen(false); onAdd(); }}>
              <span className="ms">add</span>{t("desk.new")}</button>
          )}
        </span>
      )}
    </span>
  );
}
