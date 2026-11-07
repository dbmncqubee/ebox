// Дані головної сторінки й вікна «Інформація» (тарифи, юридична інформація, програма для ПК) — один запит на сеанс.
import { useEffect, useState } from "react";
import { api } from "./api.js";

let cached = null, pending = null;
export function useSite() {
  const [site, setSite] = useState(cached);
  useEffect(() => {
    if (cached) return;
    pending = pending || api.get("/api/site").then((d) => { if (d.ok) cached = d; else pending = null; return d; });
    pending.then((d) => d.ok && setSite(d));
  }, []);
  return site;
}
