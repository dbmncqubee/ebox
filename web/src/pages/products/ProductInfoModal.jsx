import { useState } from "react";
import { Modal } from "../../ui/index.js";

// Опис і характеристики товару — кнопкою «і» в таблиці
export function ProductInfoModal({ row, onClose }) {
  const [last, setLast] = useState(null);
  if (row && row !== last) setLast(row);
  const r = row || last || {};
  return (
    <Modal open={!!row} onClose={onClose} id="product-info-modal" title={r.name} sub={r.code ? `${r.sku} · ${r.code}` : r.sku}>
      <div className="modal__body">
        {r.description && <p className="product-info__text">{r.description}</p>}
        {/* характеристики — таблицею, як на Prom */}
        {r.params?.length > 0 && (
          <dl className="product-params">
            {r.params.flatMap(([n, v, s], i) => [
              ...(s && s !== r.params[i - 1]?.[2] ? [<div key={`s${i}`} className="product-params__head">{s}</div>] : []),
              <div key={i}><dt>{n}</dt><dd>{v}</dd></div>,
            ])}
          </dl>
        )}
      </div>
    </Modal>
  );
}
