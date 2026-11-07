// Значок майданчика чи служби доставки: файл логотипу з web/public/brands/<kind>.svg (або .png), який власник сайту
// поклав сам (офіційний файл з брендбуку сервісу, за його правилами). Немає файлу — кольоровий значок з літерою, як раніше.
import { useState } from "react";

const FALLBACK = { prom: ["P", ""], rozetka: ["R", "rz-logo"], novaposhta: ["НП", "np-logo"] };
// які файли вже не знайшлися — щоб не просити їх у сервера знову на кожному значку
const missing = new Set();
// спершу .png (так лежать готові значки), потім .svg — якщо власник поклав векторний файл замість png
// замовлення з власного сайту магазину (через API): логотипа-файлу немає, це не бренд, а значок сайту
const sources = (kind) => kind === "site" ? [] : [`/brands/${kind}.png`, `/brands/${kind}.svg`].filter((src) => !missing.has(src));

export function BrandMark({ kind, sm = false, className = "" }) {
  const [list, setList] = useState(() => sources(kind));
  const size = `${sm ? " np-logo--sm" : ""} ${className}`;
  if (list.length) {
    return (
      <span className={`ch-card__logo brand-mark${size}`} aria-hidden="true">
        <img src={list[0]} alt="" onError={() => { missing.add(list[0]); setList(list.slice(1)); }} />
      </span>
    );
  }
  if (kind === "site") return <span className={`ch-card__logo site-logo${size}`} aria-hidden="true"><span className="ms">language</span></span>;
  const [text, cls] = FALLBACK[kind] || ["?", ""];
  return <span className={`ch-card__logo ${cls}${size}`} aria-hidden="true">{text}</span>;
}
