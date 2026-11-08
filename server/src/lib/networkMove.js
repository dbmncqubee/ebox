// Перенесення окремого магазину в іншу мережу (налаштування магазину → «Основне» → «Мережа магазинів»).
// Каталог, склади, постачальники й клієнти належать мережі — тож разом з магазином переходять і вони:
//   товари — до каталогу мережі: артикул, який придумав EBox (2000…), і код на вагах, якщо вже зайняті в мережі, — отримують вільні;
//   власний артикул (штрихкод виробника), що вже є в мережі, — перешкода: його треба змінити вручну,
//   постачальники з тією ж назвою й клієнти з тим самим телефоном — зливаються (бонуси додаються),
//   стара (прихована) мережа магазину зникає. Налаштування бонусів — як у мережі, куди перейшли.
import { bool } from "../db.js";
import { nextPlu, skuFor } from "./productForm.js";

const isAuto = (p) => p.sku === skuFor(p.number);
const clashing = async (trx, srcId, dstId) => {
  const dst = new Set((await trx("products").where({ network_id: dstId }).select("sku")).map((r) => r.sku));
  return (await trx("products").where({ network_id: srcId }).orderBy("number").select("id", "sku", "number")).filter((p) => dst.has(p.sku));
};
// Що завадить переходу: власні артикули, які вже є в мережі → [sku…]
export async function skuConflicts(trx, srcId, dstId) {
  return (await clashing(trx, srcId, dstId)).filter((p) => !isAuto(p)).map((p) => p.sku);
}

// → {plu_changed, sku_changed} ; викликати в транзакції, після перевірки skuConflicts
export async function moveNetwork(trx, srcId, dstId) {
  // товари: номери — після номерів мережі; артикул EBox і код ваг, що зайняті, — наступні вільні
  const autoClash = (await clashing(trx, srcId, dstId)).filter(isAuto);
  for (const p of autoClash) await trx("products").where({ id: p.id }).update({ sku: `~${p.id}` });
  const max = Number((await trx("products").where({ network_id: dstId }).max({ m: "number" }).first())?.m || 0);
  const dstPlu = new Set((await trx("products").where({ network_id: dstId }).whereNotNull("plu").select("plu")).map((r) => Number(r.plu)));
  const clash = (await trx("products").where({ network_id: srcId }).whereNotNull("plu").select("id", "plu")).filter((r) => dstPlu.has(Number(r.plu)));
  if (clash.length) await trx("products").whereIn("id", clash.map((r) => r.id)).update({ plu: null });
  await trx("products").where({ network_id: srcId }).update({ network_id: dstId, number: trx.raw("?? + ?", ["number", max]) });
  for (const r of clash) await trx("products").where({ id: r.id }).update({ plu: await nextPlu(trx, dstId) });
  if (autoClash.length) {
    const taken = new Set((await trx("products").where({ network_id: dstId }).select("sku")).map((r) => r.sku));
    for (const p of await trx("products").whereIn("id", autoClash.map((x) => x.id)).select("id", "number")) {
      let n = Number(p.number);
      while (taken.has(skuFor(n))) n++;
      taken.add(skuFor(n));
      await trx("products").where({ id: p.id }).update({ sku: skuFor(n) });
    }
  }

  await trx("warehouses").where({ network_id: srcId }).update({ network_id: dstId });
  await trx("stock_documents").where({ network_id: srcId }).update({ network_id: dstId });
  await trx("stock_drafts").where({ network_id: srcId }).update({ network_id: dstId });

  // постачальники: однакова назва — один постачальник
  const dstSup = new Map((await trx("suppliers").where({ network_id: dstId })).map((s) => [s.name.toLowerCase(), s.id]));
  for (const s of await trx("suppliers").where({ network_id: srcId })) {
    const same = dstSup.get(s.name.toLowerCase());
    if (!same) continue;
    await trx("product_supplier_links").where({ supplier_id: s.id }).update({ supplier_id: same });
    await trx("stock_documents").where({ supplier_id: s.id }).update({ supplier_id: same });
    await trx("suppliers").where({ id: s.id }).del();
  }
  await trx("suppliers").where({ network_id: srcId }).update({ network_id: dstId });
  await trx("product_supplier_links").where({ network_id: srcId }).update({ network_id: dstId });

  // клієнти: той самий телефон — одна картка, бонуси разом
  const dstCus = new Map((await trx("customers").where({ network_id: dstId }).select("id", "phone", "bonus_balance")).map((c) => [c.phone, c]));
  for (const c of await trx("customers").where({ network_id: srcId }).select("id", "phone", "bonus_balance")) {
    const same = dstCus.get(c.phone);
    if (!same) continue;
    await trx("receipts").where({ customer_id: c.id }).update({ customer_id: same.id });
    await trx("bonus_entries").where({ customer_id: c.id }).update({ customer_id: same.id });
    const sum = (Number(same.bonus_balance) + Number(c.bonus_balance)).toFixed(2);
    await trx("customers").where({ id: same.id }).update({ bonus_balance: sum });
    same.bonus_balance = sum;
    await trx("customers").where({ id: c.id }).del();
  }
  await trx("customers").where({ network_id: srcId }).update({ network_id: dstId });

  await trx("stores").where({ network_id: srcId }).update({ network_id: dstId });
  const dst = await trx("networks").where({ id: dstId }).first();
  if (!bool(dst.named)) await trx("networks").where({ id: dstId }).update({ named: true });
  await trx("networks").where({ id: srcId }).del();
  return { plu_changed: clash.length, sku_changed: autoClash.length };
}
