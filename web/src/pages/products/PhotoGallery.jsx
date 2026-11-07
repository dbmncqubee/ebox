import { useEffect, useRef, useState } from "react";
import { api } from "../../lib/api.js";
import { t } from "../../lib/i18n.js";
import { useApp } from "../../app/state.jsx";
import { Empty, Modal, Spinner } from "../../ui/index.js";

// Ті самі обмеження, що на сервері (server/src/lib/photos.js, upload.array у products.js)
const MAX_PHOTOS = 30;
const MAX_SIZE = 10 * 1024 * 1024;
const fits = (f) => /\.(jpe?g|png|webp|gif)$/i.test(f.name) && f.size <= MAX_SIZE;

// Повноекранна галерея фото товару: edit — додати / видалити, інакше — лише перегляд
// queue — новий товар, якого ще немає на сервері: фото лише в пам'яті браузера [{ id, url, file }], відправляє їх вікно товару після створення
export function PhotoGallery({ open, onClose, storeId, productId, name, edit, onChanged, queue, onQueue }) {
  const { toast } = useApp();
  const [saved, setSaved] = useState([]);
  const photos = queue || saved;
  const [idx, setIdx] = useState(0);
  const [busy, setBusy] = useState(false);
  const thumbs = useRef(null);
  const url = `/api/stores/${storeId}/products/${productId}/photos`;
  const load = async () => { const d = await api.get(url); setSaved(d.ok ? d.photos : []); return d.ok ? d.photos : []; };
  useEffect(() => { if (open) { setSaved([]); setIdx(0); if (!queue) load(); } }, [open, productId]); // eslint-disable-line
  useEffect(() => { thumbs.current?.querySelector(".gallery__thumb.is-active")?.scrollIntoView({ block: "nearest", inline: "center" }); }, [idx, photos]);
  const go = (i) => { if (photos.length) setIdx(((i % photos.length) + photos.length) % photos.length); };
  const upload = async (files) => {
    if (!files.length || busy) return;
    if (queue) {
      const good = files.filter(fits).slice(0, MAX_PHOTOS - queue.length);
      if (good.length < files.length) toast(t("photo.skipped"), "error");
      if (!good.length) return;
      onQueue([...queue, ...good.map((file) => { const u = URL.createObjectURL(file); return { id: u, url: u, file }; })]);
      setIdx(queue.length + good.length - 1);
      return;
    }
    setBusy(true);
    const fd = new FormData();
    for (const f of files) fd.append("photos", f);
    const d = await api.post(url, fd);
    if (d.ok) { const list = await load(); setIdx(Math.max(0, list.length - 1)); onChanged?.(); }
    setBusy(false);
  };
  const remove = async () => {
    const p = photos[idx];
    if (!p || busy) return;
    if (queue) {
      URL.revokeObjectURL(p.url);
      onQueue(queue.filter((x) => x !== p));
      setIdx((i) => Math.min(i, Math.max(0, queue.length - 2)));
      return;
    }
    setBusy(true);
    const d = await api.del(`${url}/${p.id}`);
    if (d.ok) { const list = await load(); setIdx((i) => Math.min(i, Math.max(0, list.length - 1))); onChanged?.(); }
    setBusy(false);
  };
  const cur = Math.min(idx, Math.max(0, photos.length - 1));
  return (
    <Modal open={open} onClose={onClose} id="photo-gallery-modal" className="modal--gallery" panelClass="gallery-panel" selfScroll
      header={(
        <header className="modal__header">
          <div>
            <h2 className="modal__title" id="photo-gallery-modal-title">{t("photo.title")}</h2>
            <p className="modal__sub">{name || ""}</p>
          </div>
          <button type="button" className="icon-btn" data-modal-close aria-label={t("btn.close")} title={t("btn.close")} onClick={onClose}><span className="ms">close</span></button>
        </header>
      )}>
      <div className="gallery" onKeyDown={(e) => { if (e.key === "ArrowLeft") { e.preventDefault(); go(cur - 1); } if (e.key === "ArrowRight") { e.preventDefault(); go(cur + 1); } }} tabIndex={-1}>
        <div className="gallery__viewport">
          <div className="gallery__slides">
            {photos.map((p, i) => <div key={p.id} className={`gallery__slide${i === cur ? " is-active" : ""}`}><img src={p.url} alt="" loading="lazy" /></div>)}
          </div>
          <Empty icon="photo_library" title={t("photo.no_photos")} hidden={photos.length > 0} />
          <div className="gallery__counter" hidden={!photos.length}>{cur + 1} / {photos.length}</div>
          <button type="button" className="gallery__nav gallery__nav--prev" hidden={photos.length <= 1} title={t("btn.prev")} aria-label={t("btn.prev")} onClick={() => go(cur - 1)}><span className="ms">chevron_left</span></button>
          <button type="button" className="gallery__nav gallery__nav--next" hidden={photos.length <= 1} title={t("btn.next")} aria-label={t("btn.next")} onClick={() => go(cur + 1)}><span className="ms">chevron_right</span></button>
        </div>
        <div className="gallery__thumbs" ref={thumbs}>
          {photos.map((p, i) => (
            <button key={p.id} type="button" className={`gallery__thumb${i === cur ? " is-active" : ""}`} aria-label={`${t("photo.view")} ${i + 1}`} title={`${t("photo.view")} ${i + 1}`} onClick={() => go(i)}><img src={p.url} alt="" loading="lazy" /></button>
          ))}
        </div>
      </div>
      {edit && (
        <footer className="modal__footer gallery-panel__footer">
          <label className={`btn${busy ? " is-disabled" : ""}`} title={t("photo.add")}>
            <span className="ms">add_photo_alternate</span><span>{t("photo.add")}</span>
            <input type="file" multiple accept="image/jpeg,image/png,image/webp,image/gif" className="sr-only"
              onChange={(e) => { const files = [...e.target.files]; e.target.value = ""; upload(files); }} />
          </label>
          <span className="gallery-panel__uploading" hidden={!busy}><Spinner sm />{t("photo.uploading")}</span>
          <button type="button" className="btn btn--danger" aria-label={t("photo.delete")} disabled={!photos.length || busy} onClick={remove}><span className="ms">delete</span>{t("photo.delete")}</button>
        </footer>
      )}
    </Modal>
  );
}
