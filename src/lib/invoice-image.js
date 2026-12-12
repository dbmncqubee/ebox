/**
 * Підготовка фото накладної до розпізнавання (прихід з фото, lib/invoice-ocr.js) — без бібліотек, лише масиви пікселів,
 * тож те саме працює і в телефоні, і в перевірці scripts/invoice-selftest.mjs (node):
 *   1) сірий (0–255) і потрібний розмір: текст таблиці має бути не дрібним (ширина ~2000 px);
 *   2) нахил: фото рідко рівне — шукаємо кут (±8°), за якого рядки тексту й лінії таблиці найрівніші, і вирівнюємо;
 *   3) чорно-біле з місцевим порогом (тінь від руки, нерівне світло — не біда);
 *   4) без ліній таблиці: довгі горизонтальні й вертикальні смуги стираємо — розпізнавач інакше склеює клітинки.
 * Картинка: { width, height, data: Uint8ClampedArray } — data сірого — по байту на піксель.
 */

/** RGBA (ImageData) → сірий. */
export function toGray({ width, height, data }) {
  const out = new Uint8ClampedArray(width * height)
  for (let i = 0, j = 0; j < out.length; i += 4, j += 1) out[j] = (data[i] * 299 + data[i + 1] * 587 + data[i + 2] * 114) / 1000
  return { width, height, data: out }
}

/** Масштаб сірого (білінійно). */
export function scaleGray(img, width) {
  const k = img.width / width
  const height = Math.max(1, Math.round(img.height / k))
  const out = new Uint8ClampedArray(width * height)
  const { data, width: w, height: h } = img
  for (let y = 0; y < height; y += 1) {
    const sy = Math.min(h - 1, Math.max(0, (y + 0.5) * k - 0.5))
    const y0 = Math.floor(sy)
    const y1 = Math.min(h - 1, y0 + 1)
    const fy = sy - y0
    for (let x = 0; x < width; x += 1) {
      const sx = Math.min(w - 1, Math.max(0, (x + 0.5) * k - 0.5))
      const x0 = Math.floor(sx)
      const x1 = Math.min(w - 1, x0 + 1)
      const fx = sx - x0
      const top = data[y0 * w + x0] * (1 - fx) + data[y0 * w + x1] * fx
      const bottom = data[y1 * w + x0] * (1 - fx) + data[y1 * w + x1] * fx
      out[y * width + x] = top * (1 - fy) + bottom * fy
    }
  }
  return { width, height, data: out }
}

/**
 * Місцевий поріг (Bradley): піксель темний, якщо темніший за середнє навколо (вікно ~1/40 ширини) на t.
 * → Uint8Array: 1 — чорне (текст, лінії), 0 — тло.
 */
export function binarize(img, { t = 0.15, window = 0 } = {}) {
  const { width: w, height: h, data } = img
  const s = Math.max(8, window || Math.round(w / 40)) >> 1
  // інтеграл по рядках: Uint32 вистачає (5 Мп × 255 < 2³²)
  const sum = new Uint32Array((w + 1) * (h + 1))
  for (let y = 1; y <= h; y += 1) {
    let row = 0
    for (let x = 1; x <= w; x += 1) {
      row += data[(y - 1) * w + x - 1]
      sum[y * (w + 1) + x] = sum[(y - 1) * (w + 1) + x] + row
    }
  }
  const out = new Uint8Array(w * h)
  for (let y = 0; y < h; y += 1) {
    const ya = Math.max(0, y - s)
    const yb = Math.min(h, y + s + 1)
    for (let x = 0; x < w; x += 1) {
      const xa = Math.max(0, x - s)
      const xb = Math.min(w, x + s + 1)
      const area = (yb - ya) * (xb - xa)
      const total = sum[yb * (w + 1) + xb] - sum[ya * (w + 1) + xb] - sum[yb * (w + 1) + xa] + sum[ya * (w + 1) + xa]
      out[y * w + x] = data[y * w + x] * area < total * (1 - t) ? 1 : 0
    }
  }
  return out
}

/**
 * Кут нахилу (у радіанах; додатний — текст «піднімається» праворуч… тобто поворот за годинниковою), за якого проєкція
 * чорних пікселів на вертикаль найконтрастніша: рядки тексту й лінії таблиці лягають в одні рядки гістограми.
 */
export function estimateSkew(img) {
  // на зменшеній копії (~700 px): швидко і досить точно
  const small = img.width > 760 ? scaleGray(img, 700) : img
  const bin = binarize(small, { t: 0.2 })
  const { width: w, height: h } = small
  const xs = []
  const ys = []
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      if (bin[y * w + x]) {
        xs.push(x - w / 2)
        ys.push(y)
      }
    }
  }
  if (xs.length < 50) return 0
  const score = (deg) => {
    const a = (deg * Math.PI) / 180
    const sin = Math.sin(a)
    const cos = Math.cos(a)
    const bins = new Float64Array(h * 2 + 4)
    for (let i = 0; i < xs.length; i += 1) {
      const v = Math.round(ys[i] * cos - xs[i] * sin + h / 2)
      if (v >= 0 && v < bins.length) bins[v] += 1
    }
    // сума квадратів: що більше пікселів лягло в ті самі рядки, то рівніше
    let total = 0
    for (let i = 0; i < bins.length; i += 1) total += bins[i] * bins[i]
    return total
  }
  let best = 0
  let bestScore = -1
  for (let deg = -8; deg <= 8.001; deg += 0.25) {
    const v = score(deg)
    if (v > bestScore) {
      bestScore = v
      best = deg
    }
  }
  for (let deg = best - 0.25; deg <= best + 0.25; deg += 0.05) {
    const v = score(deg)
    if (v > bestScore) {
      bestScore = v
      best = deg
    }
  }
  return (best * Math.PI) / 180
}

/** Поворот сірого на кут (радіани) навколо центру; кути, що вилізли за край, — білі. */
export function rotateGray(img, angle) {
  if (Math.abs(angle) < 0.0005) return img
  const { width: w, height: h, data } = img
  const out = new Uint8ClampedArray(w * h)
  const cos = Math.cos(angle)
  const sin = Math.sin(angle)
  const cx = w / 2
  const cy = h / 2
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      // звідки взяти піксель (зворотний поворот)
      const dx = x - cx
      const dy = y - cy
      const sx = dx * cos - dy * sin + cx
      const sy = dx * sin + dy * cos + cy
      const x0 = Math.floor(sx)
      const y0 = Math.floor(sy)
      if (x0 < 0 || y0 < 0 || x0 >= w - 1 || y0 >= h - 1) {
        out[y * w + x] = 255
        continue
      }
      const fx = sx - x0
      const fy = sy - y0
      const i = y0 * w + x0
      out[y * w + x] = (data[i] * (1 - fx) + data[i + 1] * fx) * (1 - fy) + (data[i + w] * (1 - fx) + data[i + w + 1] * fx) * fy
    }
  }
  return { width: w, height: h, data: out }
}

/**
 * Стерти лінії таблиці: горизонтальні смуги чорного довші за ~1/12 ширини й вертикальні довші за ~1/40 висоти
 * (найвища літера — у рази коротша). На місці перетину з літерою лишається малий розрив — розпізнавачу не заважає.
 */
export function removeRules(bin, width, height) {
  const out = new Uint8Array(bin)
  const minH = Math.max(40, Math.round(width / 12))
  const minV = Math.max(40, Math.round(height / 60))
  // лінія на шумному фото — з дірками: проміжок до GAP пікселів її не перериває
  const GAP = 0
  const sweep = (count, length, at, min) => {
    for (let a = 0; a < count; a += 1) {
      let start = -1
      let last = -1
      let filled = 0
      for (let b = 0; b <= length; b += 1) {
        const on = b < length && bin[at(a, b)]
        if (on) {
          if (start < 0) {
            start = b
            filled = 0
          }
          last = b
          filled += 1
        } else if (start >= 0 && (b === length || b - last > GAP)) {
          // лінія майже суцільна (≥ 85 %); цифри й літери в один ряд — з частими проміжками, їх не чіпаємо
          if (last - start + 1 >= min && filled >= (last - start + 1) * 0.85) for (let k = start; k <= last; k += 1) out[at(a, k)] = 0
          start = -1
        }
      }
    }
  }
  sweep(height, width, (y, x) => y * width + x, minH)
  sweep(width, height, (x, y) => y * width + x, minV)
  return out
}

/** Скільки пікселів у ширину для розпізнавання: дрібне фото — збільшити, велике — зменшити (швидше й менше пам’яті). */
export const OCR_WIDTH = 2000

/**
 * Уся підготовка: сірий (будь-якого розміру) → { gray: вирівняний сірий (для вирізок рядків), bin: чорно-біле без ліній
 * таблиці (для розпізнавача), angle }. Координати слів з розпізнавача — у системі gray.
 */
export function prepareInvoicePage(gray) {
  const sized = gray.width === OCR_WIDTH ? gray : scaleGray(gray, OCR_WIDTH)
  const angle = estimateSkew(sized)
  const straight = rotateGray(sized, angle)
  const bin = removeRules(binarize(straight), straight.width, straight.height)
  return { gray: straight, bin, angle }
}

/** Чорно-біле (1 — чорне) → сірий для розпізнавача (чорне 0, біле 255). */
export function binToGray(bin, width, height) {
  const out = new Uint8ClampedArray(width * height)
  for (let i = 0; i < out.length; i += 1) out[i] = bin[i] ? 0 : 255
  return { width, height, data: out }
}
