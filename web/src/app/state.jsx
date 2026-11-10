// Спільний стан сайту: хто увійшов, підписка, повідомлення (тости), вікно підтвердження, загальні вікна.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { api, setApiHooks } from "../lib/api.js";
import { t } from "../lib/i18n.js";
import { onNetChange, onReconnect } from "../lib/net.js";
import { local } from "../lib/storage.js";

const Ctx = createContext(null);
export const useApp = () => useContext(Ctx);

// магазин у адресі запиту (/api/stores/12/...) — для режиму «лише перегляд»
const storeOfUrl = (url) => {
  const m = /^\/api\/stores\/(\d+)(\/.*)?$/.exec(new URL(url, location.href).pathname);
  return m ? { id: +m[1], rest: m[2] || "" } : null;
};
// Дозволено без підписки (вимога закону про ПРРО): закрити зміну й дослати чеки; журнал друку; зв'язок каси
const RO_ALLOWED = /\/prro\/(shift\/close|retry-all|receipts\/\d+\/retry)$|\/log$|\/workstations\/\d+\/ping$/;

export function AppProvider({ children }) {
  const [me, setMe] = useState(null);          // {user, billing, readonly, owned} | {user:null}
  const [toasts, setToasts] = useState([]);
  const [confirmState, setConfirm] = useState(null);
  const [modal, setModal] = useState({});      // загальні вікна: settings, help, info(tab), sub, liqpay
  const [busy, setBusy] = useState(0);
  const leaving = useRef(false);
  const meRef = useRef(null);
  meRef.current = me;

  // id — свій ключ: тост із тим самим id замінює попередній (не дублюється)
  const hideToast = useCallback((id) => {
    setToasts((list) => list.map((x) => (x.id === id ? { ...x, hiding: true } : x)));
    // прибираємо лише те, що ховається: якщо за цей час з тим самим id показали нове — лишається
    setTimeout(() => setToasts((list) => list.filter((x) => !(x.id === id && x.hiding))), 220);
  }, []);
  const toast = useCallback((text, type = "info", ms = 4000, key) => {
    if (!text) return;
    const id = key || Math.random().toString(36).slice(2);
    setToasts((list) => [...list.filter((x) => x.id !== id), { id, text, type, sticky: !ms }]);
    if (ms) setTimeout(() => hideToast(id), ms);
  }, [hideToast]);
  // Постійне повідомлення з кнопками (у куті поверх усього, саме не зникає): {icon, title, text, actions:[{label, icon, primary, onClick}]}.
  // Зникає після кнопки або × ; той самий id замінює попереднє
  const notice = useCallback((id, n) => {
    setToasts((list) => [...list.filter((x) => x.id !== id), { ...n, id, type: "notice", sticky: true }]);
  }, []);

  const loadMe = useCallback(async () => {
    const d = await api.get("/api/me");
    if (d.ok) {
      setMe(d);
      if (d.theme) applyTheme(d.theme, false);
    } else if (!meRef.current && !d.network) setMe({ user: null });   // немає зв'язку — ще не знаємо, хто увійшов
    return d;
  }, []);

  const leave = useCallback((url) => {
    if (leaving.current) return;
    leaving.current = true;
    location.replace(url || "/login?ended=1");
  }, []);

  useEffect(() => {
    setApiHooks({
      onSessionEnded: leave,
      isBlocked: (url) => {
        const ro = meRef.current?.readonly || [];
        const st = storeOfUrl(url);
        return !!st && ro.includes(st.id) && !RO_ALLOWED.test(st.rest);
      },
      onBlocked: (url) => {
        const st = storeOfUrl(url);
        const own = (meRef.current?.owned || []).includes(st?.id);
        if (own) setModal((m) => ({ ...m, sub: true }));
        else toast(t("bill.banner_staff"), "error");
      },
    });
    loadMe();
  }, [leave, loadMe, toast]);

  // Сеанс живий? Кожні 5 с і щойно вкладка знову активна
  useEffect(() => {
    if (!me?.user) return undefined;
    const check = async () => {
      if (leaving.current || document.hidden) return;
      const d = await api.get("/api/auth/ping");
      if (d.network) return;
      if (d.session_ended || !d.ok) leave(d.redirect);
    };
    const id = setInterval(check, 5000);
    document.addEventListener("visibilitychange", check);
    window.addEventListener("focus", check);
    return () => { clearInterval(id); document.removeEventListener("visibilitychange", check); window.removeEventListener("focus", check); };
  }, [me?.user, leave]);

  // Зв'язок із сервером: зник — постійне повідомлення; повернувся — оновлюємо дані (кожна сторінка — свої, див. useReconnect)
  const [netOk, setNetOk] = useState(true);
  useEffect(() => {
    let shown = false, timer = null;
    // програма для ПК з касою без зв'язку: про зв'язок каже лише кнопка в панелі (NetChip) — повідомлень немає
    const deskOff = typeof window !== "undefined" && !!window.eboxDesktop?.offline;
    const offChange = onNetChange((ok) => {
      setNetOk(ok);
      clearTimeout(timer);
      if (deskOff) return;
      if (!ok) {
        // короткий збій (до 1,5 с) не показуємо
        timer = setTimeout(() => { shown = true; toast(t("net.offline"), "error", 0, "net"); }, 1500);
      } else if (shown) {
        shown = false;
        hideToast("net");
        toast(t("net.back"), "success", 3000, "net-back");
      }
    });
    const offBack = onReconnect(() => { loadMe(); });
    return () => { offChange(); offBack(); clearTimeout(timer); };
  }, [toast, hideToast, loadMe]);

  useEffect(() => { document.body.classList.toggle("is-busy", busy > 0); }, [busy]);
  const withBusy = useCallback(async (fn) => {
    setBusy((n) => n + 1);
    try { return await fn(); } finally { setBusy((n) => n - 1); }
  }, []);

  const value = useMemo(() => ({
    me, user: me?.user || null, loadMe, toast, notice, netOk, hideToast, toasts, withBusy,
    confirm: (opts) => setConfirm(opts), closeConfirm: () => setConfirm(null), confirmState,
    modal, openModal: (name, val = true) => setModal((m) => ({ ...m, [name]: val })), closeModal: (name) => setModal((m) => ({ ...m, [name]: false })),
    isReadonly: (storeId) => (me?.readonly || []).includes(Number(storeId)),
    isOwnStore: (storeId) => (me?.owned || []).includes(Number(storeId)),
  }), [me, loadMe, toast, notice, netOk, hideToast, toasts, withBusy, confirmState, modal]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

// --- Тема: light | dark | auto («як у системі») ---
const darkMq = typeof window !== "undefined" ? window.matchMedia?.("(prefers-color-scheme: dark)") : null;
export const reduceMotion = typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
function paintTheme(animate) {
  const root = document.documentElement;
  const pref = root.dataset.themePref || "auto";
  const next = pref === "auto" ? (darkMq?.matches ? "dark" : "light") : pref;
  if (root.dataset.theme === next) return;
  const set = () => { root.dataset.theme = next; };
  if (animate && document.startViewTransition && !reduceMotion) document.startViewTransition(set);
  else set();
}
export function applyTheme(pref, animate = true) {
  document.documentElement.dataset.themePref = pref;
  local.set("ebox:theme", pref);
  paintTheme(animate);
}
darkMq?.addEventListener?.("change", () => paintTheme(true));
