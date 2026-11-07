// Чек (і службовий документ ПРРО) у вікні: стрічка 58 / 80 мм (за шаблоном магазину) і друк.
// Друк — як налаштовано на цьому комп'ютері («Налаштування» → «Друк»): вікно друку або одразу на принтер.
import { useEffect, useRef, useState } from "react";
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
  useEffect(() => {
    if (!url) return;
    api.get(url).then((d) => {
      if (!d.ok) { onClose(); return; }
      setHtml(d.html);
      const box = document.createElement("div");
      box.innerHTML = d.html;
      const r = box.querySelector(".rcpt");
      setTitle(r?.dataset.title || t("receipt.title").replace("{number}", r?.dataset.number || ""));
      setTimeout(() => btn.current?.focus(), 50);
      if (autoPrint) getPrintPrefs().then((p) => { if (p.autoReceipt) print(d.html); });
    });
  }, [url]); // eslint-disable-line
  const print = async (src = html) => {
    const number = /data-number="([^"]*)"/.exec(src)?.[1] || "";
    api.post(`/api/stores/${storeId}/log`, { action: "receipt.print", params: { number } });
    const r = await printReceipt(src);
    if (!r.ok) toast(t("print.failed", { reason: r.error || "" }), "error");
    btn.current?.focus();
  };
  return (
    <Modal open={!!url && !!html} onClose={() => { onClose(); setHtml(""); }} id="receipt-modal" title={title}
      footer={<button ref={btn} type="button" className="btn btn--primary" onClick={() => print()}><span className="ms">print</span>{t("receipt.print")}</button>}>
      <div className="receipt-stage" onKeyDown={(e) => { if (e.key === "Enter" && !e.target.closest("button")) { e.preventDefault(); print(); } }}>
        <div className="receipt-paper" dangerouslySetInnerHTML={{ __html: html }} />
      </div>
    </Modal>
  );
}
