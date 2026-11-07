// Фото у списках — зменшені копії (сервер: /media/thumbs); оригінал лишається для галереї. Копії немає (каса без зв'язку) — показуємо оригінал
export const photoProps = (url) => ({
  src: url ? url.replace("/media/images/", "/media/thumbs/") : url,
  onError: (e) => { const img = e.currentTarget; if (!img.dataset.full) { img.dataset.full = "1"; img.src = url; } },
});
