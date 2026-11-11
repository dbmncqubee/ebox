// Чек (і службовий документ ПРРО) у вікні: стрічка 58 / 80 мм (за шаблоном магазину) і друк.
// Друк — як налаштовано на цьому комп'ютері («Налаштування» → «Друк»): вікно друку або одразу на принтер.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { api } from "../../lib/api.js";
import { t } from "../../lib/i18n.js";
import { useApp } from "../../app/state.jsx";
import { Modal } from "../../ui/index.js";
import { getPrintPrefs, printReceipt } from "../../lib/print.js";

// url — адреса API, що віддає {html}; null — вікно закрите. autoPrint — щойно продали: друкувати одразу, якщо так налаштовано
export function ReceiptModal({ url, storeId, onClose, autoPrint = false }) {
  const { toast } = useApp();
  const [html, setHtml] = useState("");
  const [title, setTitle] = useState("");
  const btn = useRef(null);
  // превʼю — на всю ширину вікна, але не ширше: стрічку масштабуємо під екран (телефон), гортається лише вгору-вниз
  const stage = useRef(null), paper = useRef(null);
  useLayoutEffect(() => {
    const s = stage.current, p = paper.current;
    if (!s || !p || !html) return undefined;
    const fit = () => {
      const cs = getComputedStyle(s);
      const avail = s.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
      p.style.zoom = "1";
      const w = p.getBoundingClientRect().width;
      p.style.zoom = String(w > 0 ? Math.min(1.3, Math.floor((avail / w) * 100) / 100) : 1.3);
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(s);
    return () => ro.disconnect();
  }, [html]);
  useEffect(() => {
    if (!url) return;
    api.get(url).then((d) => {
      if (!d.ok) { onClose(); return; }
      setHtml(d.html);
      const box = document.createElement("div");
      box.innerHTML = d.html;
      const r = box.querySelector(".rcpt");
      const ttl = r?.dataset.title || t("receipt.title", { number: r?.dataset.number || "" });
      setTitle(ttl);
      setTimeout(() => btn.current?.focus(), 50);
      // назва — одразу з чека (стан title тут ще старий)
      if (autoPrint) getPrintPrefs().then((p) => { if (p.autoReceipt) print(d.html, ttl); });
    });
  }, [url]); // eslint-disable-line
  const print = async (src = html, ttl = title) => {
    const number = /data-number="([^"]*)"/.exec(src)?.[1] || "";
    api.post(`/api/stores/${storeId}/log`, { action: "receipt.print", params: { number } });
    const r = await printReceipt(src, ttl);
    // надіслали на друк — вікно чека закривається само; помилка чи скасований вибір принтера — лишаємось
    if (!r.ok) { toast(t("print.failed", { reason: r.error || "" }), "error"); btn.current?.focus(); return; }
    if (r.cancelled) { btn.current?.focus(); return; }
    onClose(); setHtml("");
  };
  return (
    <Modal open={!!url && !!html} onClose={() => { onClose(); setHtml(""); }} id="receipt-modal" title={title}
      footer={<button ref={btn} type="button" className="btn btn--primary" onClick={() => print()}><span className="ms">print</span>{t("receipt.print")}</button>}>
      <div className="receipt-stage" ref={stage} onKeyDown={(e) => { if (e.key === "Enter" && !e.target.closest("button")) { e.preventDefault(); print(); } }}>
        <div className="receipt-paper" ref={paper} dangerouslySetInnerHTML={{ __html: html }} />
      </div>
    </Modal>
  );
}
