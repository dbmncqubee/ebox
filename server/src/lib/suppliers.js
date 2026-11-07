// Постачальники: довідник мережі (suppliers) і постачальник товару (product_supplier_links, один на товар, не обов'язково).
import { db } from "../db.js";

export const supplierName = (s) => String(s || "").replace(/\s+/g, " ").trim().slice(0, 120);

export async function listSuppliers(networkId, trx = db) {
  return trx("suppliers").where({ network_id: networkId }).orderBy("name");
}
export async function supplierById(networkId, id, trx = db) {
  const n = Number(id);
  if (!Number.isInteger(n) || n <= 0) return null;
  return (await trx("suppliers").where({ network_id: networkId, id: n }).first()) || null;
}

// Призначити постачальника товару (null — прибрати)
export async function setProductSupplier(trx, networkId, productId, supplierId) {
  await trx("product_supplier_links").where({ product_id: productId }).del();
  if (supplierId) await trx("product_supplier_links").insert({ network_id: networkId, product_id: productId, supplier_id: supplierId });
}
