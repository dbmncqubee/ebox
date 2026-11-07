// Вигаданий Prom (лише те, що використовує EBox): для знімків «Допомоги» і щоб спробувати обмін без справжнього кабінету.
//   node prom-mock.mjs            → http://127.0.0.1:5099/api/v1, токен demo-token
//   сервер EBox: PROM_API_URL=http://127.0.0.1:5099/api/v1 npm start
// Покупці, телефони й адреси — вигадані.
import http from "node:http";
import { fileURLToPath } from "node:url";

export const DEMO_TOKEN = "demo-token";
const ts = (d = new Date()) => d.toISOString().slice(0, 19);

export const demoProducts = () => [
  { id: 1500101, external_id: "", sku: "4820000301011", name: "Чай чорний «Цейлон» 100 г", price: 89, presence: "available", quantity_in_stock: 10, status: "on_display" },
  { id: 1500102, external_id: "", sku: "4820000301028", name: "Печиво вівсяне 300 г", price: 52, presence: "available", quantity_in_stock: 10, status: "on_display" },
  { id: 1500103, external_id: "", sku: "4820000301035", name: "Мед гречаний 0,5 кг", price: 245, presence: "available", quantity_in_stock: 3, status: "on_display" },
  { id: 1500104, external_id: "", sku: "MED-LIPA-05", name: "Мед липовий 0,5 кг (Prom)", price: 260, presence: "available", quantity_in_stock: 4, status: "on_display" },
  { id: 1500105, external_id: "", sku: "", name: "Подарунковий набір «Медовий»", price: 690, presence: "order", quantity_in_stock: null, status: "on_display" },
];

const CUSTOMERS = [
  ["Олена", "Мирошниченко", "+380671234501", "Київ, Відділення №12 (до 30 кг)"],
  ["Андрій", "Ткаченко", "+380501234502", "Львів, Поштомат №3105"],
  ["Ірина", "Савчук", "+380931234503", "Одеса, Відділення №7"],
  ["Максим", "Бондар", "+380661234504", "Дніпро, Відділення №41"],
];

export function makeOrder(id, items, { customer = 0, status = "pending", minutesAgo = 5, ttn = null, payment = "cod" } = {}) {
  const [first, last, phone, addr] = CUSTOMERS[customer % CUSTOMERS.length];
  const created = new Date(Date.now() - minutesAgo * 60000);
  const sum = items.reduce((s, it) => s + it.price * it.qty, 0);
  return {
    id, date_created: created.toISOString(), modified: ts(), status, status_name: { pending: "Нове", received: "Прийняте", delivered: "Виконане", canceled: "Скасоване" }[status] || status,
    client_first_name: first, client_last_name: last, client_second_name: "", phone, email: "", client_notes: customer === 1 ? "Будь ласка, зателефонуйте перед відправленням" : "",
    delivery_option: { id: 1, name: "Нова Пошта" }, delivery_address: addr,
    delivery_provider_data: { provider: "nova_poshta", type: "W2W", declaration_number: ttn, unified_status: null },
    payment_option: payment === "card" ? { id: 3, name: "Пром-оплата" } : { id: 2, name: "Оплата при отриманні" },
    payment_data: payment === "card" ? { type: "evopay", status: "paid" } : null,
    price: String(sum), full_price: String(sum), delivery_cost: 0, source: "portal",
    products: items.map((it) => ({ id: it.id, external_id: "", sku: it.sku || "", name: it.name, quantity: it.qty, price: String(it.price),
      total_price: String(it.price * it.qty), measure_unit: "шт." })),
  };
}

// Файл товарів (YML) → товари: так само, як імпорт за посиланням у Prom (id товару у файлі → external_id)
const unent = (s) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
// CDATA — як є, решта — з розкодованими &amp; &lt; …
const unxml = (s) => String(s ?? "").split(/(<!\[CDATA\[[\s\S]*?\]\]>)/).map((part) => (part.startsWith("<![CDATA[") ? part.slice(9, -3) : unent(part))).join("");
const tag = (xml, name) => { const m = new RegExp(`<${name}>([\\s\\S]*?)</${name}>`).exec(xml); return m ? unxml(m[1]) : null; };
export function parseFeed(xml) {
  const out = [];
  const cats = new Map([...String(xml).matchAll(/<category id="([^"]+)"[^>]*>([\s\S]*?)<\/category>/g)].map((m) => [m[1], unxml(m[2])]));
  for (const m of String(xml).matchAll(/<offer id="([^"]+)" available="([^"]*)"[^>]*>([\s\S]*?)<\/offer>/g)) {
    const body = m[3];
    const cid = tag(body, "categoryId");
    out.push({ id: unxml(m[1]), cat: cid || "", group: cats.get(cid) || "", available: m[2] === "true", name: tag(body, "name"), price: tag(body, "price"), oldprice: tag(body, "oldprice"),
      sku: tag(body, "vendorCode") || "", quantity: tag(body, "quantity_in_stock"), description: tag(body, "description") || "",
      pictures: [...body.matchAll(/<picture>([\s\S]*?)<\/picture>/g)].map((x) => unxml(x[1])) });
  }
  return out;
}
// Групи з файлу: група впізнається за номером із файлу (зовнішній ідентифікатор, _ext) або за номером Prom;
// не впізнав — Prom створює нову групу з назвою й місцем (parentId) із файлу
function fileGroups(state, xml) {
  const map = new Map();
  const root = state.groups.find((g) => g.root)?.id ?? null;
  for (const m of String(xml).matchAll(/<category id="([^"]+)"(?: parentId="([^"]+)")?[^>]*>([\s\S]*?)<\/category>/g)) {
    const [, ext, parentExt, name] = m;
    // свою групу (з номером Prom) Prom теж упізнає — як у файлі, який вивантажив сам; кореневу — ні.
    // state.strictExt — песимістичний варіант: лише за номером із файлу (тоді для групи з кабінету буде копія)
    let g = state.groups.find((x) => x._ext === ext) || (state.strictExt ? null : state.groups.find((x) => !x.root && String(x.id) === ext));
    if (!g && state.noNewGroups) continue;                      // песимістичний варіант: нових груп Prom не створює
    if (!g) {
      g = { id: Math.max(600, ...state.groups.map((x) => x.id)) + 1, name: unxml(name), parent_group_id: (parentExt && map.get(parentExt)?.id) || root, _ext: ext };
      state.groups.push(g);
    }
    map.set(ext, g);
  }
  return map;
}
// rewrite: [публічна адреса, локальна] — EBox віддає посилання з PUBLIC_URL, а вигаданий Prom бере файл і фото локально
async function runImport(state, url, rewrite, updated = null) {
  const local = (u) => (rewrite ? String(u).replace(rewrite[0], rewrite[1]) : u);
  const res = await fetch(local(url));
  if (!res.ok) return { status: "FATAL", errors: [`Файл недоступний: HTTP ${res.status}`] };
  const xml = await res.text();
  const offers = parseFeed(xml);
  // як справжній Prom: файл без товарів не імпортується (і групи з нього не створюються)
  if (!offers.length) return { status: "FAIL", total: 0, errors: [] };
  const groups = fileGroups(state, xml);
  for (const o of offers) { const g = groups.get(o.cat); o.groupRef = g ? { id: g.id, name: g.name } : null; }
  // state.later — як справжній Prom: імпорт «готово», а нові товари з'являються пізніше (state.flush())
  if (state.later) { state.pending = offers; state.pendingFields = updated; return { status: "SUCCESS", total: offers.length, created: 0, updated: 0, not_changed: 0, with_errors_count: 0, errors: [] }; }
  return applyOffers(state, offers, local, updated);
}
function applyOffers(state, offers, local = (u) => u, updated = null) {
  let created = 0, changed = 0;
  for (const o of offers) {
    const fields = { name: o.name, sku: o.sku, price: o.price === null ? null : Number(o.price), presence: o.available ? "available" : "not_available",
      quantity_in_stock: o.quantity === null ? null : Number(o.quantity), main_image: local(o.pictures[0] || ""), images: o.pictures.map(local), description: o.description,
      date_modified: new Date().toISOString(), status: "on_display", group: o.groupRef || undefined };
    // Prom зіставляє товар за id з файлу; state.noExternalId — як справжній Prom може й не показувати цей id в API
    const old = state.products.find((p) => p._fileId === o.id || p.external_id === o.id);
    if (old) {
      // state.keepGroups — як у кабінеті Prom без «Група» в «Оновлювати тільки»: наявний товар лишається у своїй групі
      if (state.keepGroups) delete fields.group;
      // state.quietImport — товар, оновлений імпортом, не потрапляє в список «змінені після» (last_modified_from)
      if (state.quietImport) delete fields.date_modified;
      Object.assign(old, fields, old.status === "deleted" ? { status: "on_display" } : {}); changed++; continue;
    }
    const id = Math.max(1600000, ...state.products.map((p) => p.id)) + 1;
    state.products.push({ id, _fileId: o.id, external_id: state.noExternalId ? "" : o.id, ...fields, ...(state.quietImport ? { date_modified: "2000-01-01T00:00:00Z" } : {}) });
    created++;
  }
  return { status: "SUCCESS", total: offers.length, created, updated: changed, not_changed: 0, with_errors_count: 0, errors: [] };
}

export function startPromMock({ port = 0, token = DEMO_TOKEN, products = demoProducts(), orders = [], rewrite = null,
  groups = [{ id: 500, name: "Коренева група", root: true }, { id: 501, name: "Чай і кава", parent_group_id: 500 },
    { id: 502, name: "Мед і солодощі", parent_group_id: 500 }, { id: 503, name: "Подарункові набори", parent_group_id: 500 }] } = {}) {
  const state = { products, orders, calls: [], imports: [], groups };
  state.flush = () => { const o = state.pending || []; state.pending = null; return applyOffers(state, o, (u) => (rewrite ? String(u).replace(rewrite[0], rewrite[1]) : u), state.pendingFields); };
  const page = (list, q) => {
    let out = [...list].sort((a, b) => b.id - a.id);
    if (q.get("last_id")) out = out.filter((x) => x.id <= Number(q.get("last_id")));
    return out.slice(0, Number(q.get("limit") || 100));
  };
  const set = (id, patch) => Object.assign(state.orders.find((o) => o.id === id), patch, { modified: ts() });
  const server = http.createServer(async (req, res) => {
    let body = "";
    for await (const c of req) body += c;
    const url = new URL(req.url, "http://x");
    const send = (code, data) => { res.writeHead(code, { "Content-Type": "application/json" }); res.end(JSON.stringify(data)); };
    if (req.headers.authorization !== `Bearer ${token}`) return send(401, { error: "Unauthorized" });
    const json = body ? JSON.parse(body) : null;
    state.calls.push({ method: req.method, path: url.pathname, body: json });
    const p = url.pathname.replace(/^\/api\/v1/, "");
    if (p === "/order_status_options/list") return send(200, { order_status_options: [{ id: 1, name: "pending", title: "Нове", type: "default" }] });
    if (p === "/products/list") {
      // фільтр «змінені після» — лише коли так увімкнено (state.honorModified), інакше — усі товари
      const from = state.honorModified ? url.searchParams.get("last_modified_from") || "" : "";
      return send(200, { products: page(state.products.filter((x) => !from || String(x.date_modified || "") >= from), url.searchParams) });
    }
    if (p === "/orders/list") {
      const from = url.searchParams.get("last_modified_from") || "";
      return send(200, { orders: page(state.orders.filter((o) => o.modified >= from), url.searchParams) });
    }
    if (p === "/orders/set_status") {
      for (const id of json.ids) set(id, { status: json.status, status_name: { received: "Прийняте", delivered: "Виконане", canceled: "Скасоване" }[json.status] || json.status });
      return send(200, { processed_ids: json.ids });
    }
    if (p === "/delivery/save_declaration_id") {
      const o = state.orders.find((x) => x.id === json.order_id);
      if (!o) return send(404, { status: "error", message: "Замовлення не знайдено" });
      o.delivery_provider_data.declaration_number = json.declaration_id;
      return send(200, { status: "success" });
    }
    if (p === "/groups/list") return send(200, { groups: state.groups.map(({ id, name, parent_group_id }) => ({ id, name, parent_group_id: parent_group_id ?? null })) });
    const one = /^\/products\/(\d+)$/.exec(p);
    if (one && req.method === "GET") {
      const it = state.products.find((x) => x.id === Number(one[1]));
      return it ? send(200, { product: it }) : send(404, { error: "Not found" });
    }
    if (p === "/products/import_url") {
      // state.busy — скільки разів відмовити, як справжній Prom, поки виконується попередній імпорт
      if (state.busy > 0) { state.busy--; return send(400, { error: { message: "Наразі діє обмеження на запуск одночасних імпортів. Запуск можливий після завершення або скасування попереднього імпорту." } }); }
      const id = state.imports.length + 1;
      state.importBodies = [...(state.importBodies || []), json];
      state.imports.push({ id, url: json.url, result: await runImport(state, json.url, rewrite) });
      return send(200, { id });
    }
    const im = /^\/products\/import\/status\/(\d+)$/.exec(p);
    if (im) {
      const it = state.imports.find((x) => x.id === Number(im[1]));
      return it ? send(200, it.result) : send(404, { error: "Not found" });
    }
    if (p === "/products/edit") {
      for (const it of json) {
        const pr = state.products.find((x) => x.id === it.id) || {};
        Object.assign(pr, it);
      }
      return send(200, { processed_ids: json.map((x) => x.id) });
    }
    send(404, { error: "Not found" });
  });
  return new Promise((resolve) => server.listen(port, "127.0.0.1", () => resolve({
    url: `http://127.0.0.1:${server.address().port}/api/v1`, state, set,
    addOrder: (o) => state.orders.push(o), close: () => server.close(),
  })));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const P = demoProducts();
  const m = await startPromMock({ port: 5099, products: P, orders: [
    makeOrder(70001, [{ ...P[0], qty: 2 }, { ...P[1], qty: 1 }], { customer: 0, minutesAgo: 3 }),
    makeOrder(70002, [{ ...P[2], qty: 1 }], { customer: 1, minutesAgo: 40, payment: "card" }),
  ] });
  console.log(`Prom (вигаданий): ${m.url}  токен: ${DEMO_TOKEN}`);
}
