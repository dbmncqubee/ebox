// Чиї фото показати варіанту без своїх: ті самі значення властивостей, від яких залежить фото (той самий колір).
// Жодна властивість не впливає на фото — фото спільне на всю модель.
const same = (a, b) => String(a ?? "").toLocaleLowerCase("uk") === String(b ?? "").toLocaleLowerCase("uk");

// options — властивості моделі; list — [{product_id, vals}] усіх її варіантів → id сусідів за порядком
export function donorIds(productId, options, list) {
  const mine = list.find((m) => m.product_id === productId);
  if (!mine) return [];
  const axes = options.map((o, i) => (o.photos ? i : -1)).filter((i) => i >= 0);
  return list.filter((m) => m.product_id !== productId && axes.every((i) => same(m.vals[i], mine.vals[i]))).map((m) => m.product_id);
}
