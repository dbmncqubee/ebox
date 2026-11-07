// Шаблони друку магазину (етикетки й чек) з сервера — спільні для всіх вікон; після збереження оновлюються скрізь.
import { useCallback, useEffect, useRef, useState } from "react";
import { defaultLabel, defaultWeightLabel } from "@shared/print.js";
import { api } from "./api.js";
import { rememberReceiptWidth } from "./print.js";
import { t } from "./i18n.js";
import { useApp } from "../app/state.jsx";

const cache = new Map();
const EVENT = "ebox:print-templates";

export function usePrintTemplates(storeId, enabled = true) {
  const [data, setData] = useState(() => cache.get(storeId) || null);
  const load = useCallback(async () => {
    const d = await api.get(`/api/stores/${storeId}/print`);
    if (d.ok) { cache.set(storeId, d); setData(d); rememberReceiptWidth(d.receipt?.width); }
    return d;
  }, [storeId]);
  useEffect(() => {
    if (!enabled || !storeId) return undefined;
    if (!cache.has(storeId)) load(); else setData(cache.get(storeId));
    const on = (e) => { if (e.detail === storeId) load(); };
    window.addEventListener(EVENT, on);
    return () => window.removeEventListener(EVENT, on);
  }, [storeId, enabled, load]);
  return [data, load];
}
export const templatesChanged = (storeId) => { cache.delete(storeId); window.dispatchEvent(new CustomEvent(EVENT, { detail: storeId })); };

// Конструктор етикетки / чека: dirty — є незбережені зміни; save(шлях, тіло) → відповідь або null;
// tryClose — закрити, а з незбереженими змінами — спершу спитати
export function useDesignerSave(storeId, onClose) {
  const { toast, confirm, closeConfirm, withBusy } = useApp();
  const dirty = useRef(false);
  const save = async (path, body) => {
    const d = await withBusy(() => api.post(`/api/stores/${storeId}/print/${path}`, body));
    if (!d.ok) { toast(d.error, "error"); return null; }
    dirty.current = false;
    toast(d.message, "success");
    templatesChanged(storeId);
    return d;
  };
  const tryClose = useCallback(() => {
    if (!dirty.current) { onClose(); return; }
    confirm({ title: t("lbd.unsaved"), text: t("lbd.unsaved_text"), okLabel: t("lbd.discard"), icon: "close", onOk() { closeConfirm(); onClose(); } });
  }, [onClose, confirm, closeConfirm]);
  return { dirty, save, tryClose };
}

// Шаблони етикеток для вибору: збережені (спільні для мережі) і стандартний цінник (id: null) — він основний, якщо магазин
// не обрав іншого (шаблон, створений в іншому магазині мережі, тут лише у виборі, а не основний)
const LABEL_STD = () => ({ id: null, is_default: true, own: true, ...defaultLabel(58, 40, "Стандартний цінник") });
export const labelChoices = (d) => {
  const l = d?.labels || [];
  return l.some((x) => x.is_default) ? l : [LABEL_STD(), ...l];
};
export const defaultChoice = (d) => { const l = labelChoices(d); return l.find((x) => x.is_default) || l[0]; };

// Вагові етикетки (окремі шаблони, як конструктор етикеток на вагах): збережені, а якщо їх немає — стандартна вагова (id: null)
const WEIGHT_STD = { id: null, is_default: true, own: true, weighed: true, ...defaultWeightLabel(58, 40, "Вагова етикетка") };
export const weightLabels = (d) => {
  const w = (d?.weight_labels || []).map((l) => ({ ...l, weighed: true }));
  return w.some((x) => x.is_default) ? w : [WEIGHT_STD, ...w];
};
// для вагового товару: спершу вагові етикетки (основна — першою), потім звичайні цінники (ціна за кг)
export function weightChoices(d) {
  const w = weightLabels(d);
  return [...w.filter((l) => l.is_default), ...w.filter((l) => !l.is_default), ...labelChoices(d)];
}
