// Вигаданий Rozetka Маркетплейс (лише те, що використовує EBox): для тестів і знімків «Допомоги».
//   node rozetka-mock.mjs  → http://127.0.0.1:5097, логін demo_seller, пароль demo-pass
//   сервер EBox: ROZETKA_API_URL=http://127.0.0.1:5097 npm start
// Покупці, телефони й адреси — вигадані.
import http from "node:http";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

export const DEMO_RZ = { username: "demo_seller", password: "demo-pass" };
const STATUS = {
  1: ["Нове замовлення", 1], 2: ["Комплектується. Дані підтверджені", 1], 3: ["Передано в службу доставки", 1], 4: ["Доставляється", 1],
  6: ["Замовлення виконано", 2], 40: ["Клієнт передумав", 3], 42: ["Немає в наявності", 3], 28: ["Неправильні контактні дані", 3],
  31: ["Скасування. Створено дублююче замовлення", 3], 50: ["Клієнт не оплатив", 3], 20: ["Товар не підходить за характеристиками", 3],
  61: ["Заплановано передачу перевізникові", 1],
};
// «YYYY-MM-DD HH:MM:SS» за Києвом
export const kyivNow = (d = new Date()) => new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Kyiv", year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).format(d).replace("T", " ");

export const demoGoods = () => [
  { rz_item_id: 401001, price_offer_id: "4820000301011", article: "4820000301011", name_ua: "Чай чорний «Цейлон» 100 г", price: 92, stock_quantity: 5, available: 1 },
  { rz_item_id: 401002, price_offer_id: "4820000301028", article: "", name_ua: "Печиво вівсяне 300 г", price: 55, stock_quantity: 5, available: 1 },
  { rz_item_id: 401003, price_offer_id: "RZ-HONEY-05", article: "", name_ua: "Мед гречаний натуральний 500 г", price: 249, stock_quantity: 2, available: 1 },
];

const CUSTOMERS = [["Литвиненко", "Оксана", "380671230001", "Київ", "12"], ["Гнатюк", "Тарас", "380501230002", "Львів", "3105", true], ["Кравець", "Марина", "380931230003", "Одеса", "7"]];

export function makeRzOrder(id, items, { customer = 0, status = 1, minutesAgo = 5, paid = false } = {}) {
  const [last, first, phone, city, place, post] = CUSTOMERS[customer % CUSTOMERS.length];
  const sum = items.reduce((s, it) => s + it.price * it.qty, 0);
  const at = kyivNow(new Date(Date.now() - minutesAgo * 60000));
  return {
    id, created: at, changed: kyivNow(), status, status_group: STATUS[status]?.[1] || 1,
    status_data: { id: status, name_uk: STATUS[status]?.[0] || "", status_group: STATUS[status]?.[1] || 1 },
    amount: sum.toFixed(2), amount_with_discount: sum.toFixed(2), cost: sum.toFixed(2), cost_with_discount: sum.toFixed(2),
    comment: customer === 2 ? "Подзвоніть, будь ласка" : "", user_phone: phone, ttn: "",
    user_title: { first_name: first, last_name: last, second_name: "", full_name: `${last} ${first}` },
    payment_type: paid ? "online" : "cash", payment_type_name: paid ? "Оплата карткою онлайн" : "Готівкою при отриманні", is_payed: paid,
    delivery: { delivery_service_id: 5, delivery_service_name: "Нова Пошта", name_logo: "nova-pochta", delivery_method_id: 1,
      recipient_title: `${last} ${first}`, recipient_first_name: first, recipient_last_name: last, recipient_phone: phone,
      place_number: place, pickup_type: post ? 2 : 0, place_street: "вул. Шевченка", place_house: "12", cost: null,
      city: { id: 1, name_ua: city, city_name: city, title: city }, ref_id: crypto.randomUUID() },
    purchases: items.map((it, i) => ({ id: id * 10 + i, item_id: it.rz_item_id, item_name: it.name_ua, quantity: it.qty, status: 1,
      price: it.price.toFixed(2), price_with_discount: it.price.toFixed(2), cost: (it.price * it.qty).toFixed(2), cost_with_discount: (it.price * it.qty).toFixed(2),
      item: { id: it.rz_item_id, name_ua: it.name_ua, article: it.article, price_offer_id: it.price_offer_id, photo_preview: "" } })),
  };
}

export function startRozetkaMock({ port = 0, creds = DEMO_RZ, goods = demoGoods(), orders = [] } = {}) {
  const state = { goods, orders, calls: [], tokens: new Set(), logins: 0 };
  const ok = (content) => ({ success: true, content });
  const fail = (message, code = 1005) => ({ success: false, errors: { message, code, details: null } });
  const set = (id, patch) => Object.assign(state.orders.find((o) => o.id === id), patch, { changed: kyivNow() });
  const setStatus = (o, code, extra = {}) => Object.assign(o, { status: code, status_group: STATUS[code]?.[1] || 1,
    status_data: { id: code, name_uk: STATUS[code]?.[0] || String(code), status_group: STATUS[code]?.[1] || 1 }, changed: kyivNow(), ...extra });
  const server = http.createServer(async (req, res) => {
    let body = "";
    for await (const c of req) body += c;
    const url = new URL(req.url, "http://x");
    const json = body ? JSON.parse(body) : null;
    const send = (code, data) => { res.writeHead(code, { "Content-Type": "application/json" }); res.end(JSON.stringify(data)); };
    state.calls.push({ method: req.method, path: url.pathname, query: Object.fromEntries(url.searchParams), body: json });
    if (req.method === "POST" && url.pathname === "/sites") {
      if (json?.username !== creds.username || Buffer.from(String(json?.password || ""), "base64").toString() !== creds.password) return send(200, fail("Неправильний логін або пароль", 1004));
      const token = crypto.randomBytes(16).toString("hex");
      state.tokens.add(token); state.logins++;
      return send(200, ok({ id: 1, access_token: token, market: { id: 77, title: "Чайна лавка на Rozetka" }, seller: { fio: "Ковальчук Олена" } }));
    }
    const token = String(req.headers.authorization || "").replace(/^Bearer /, "");
    if (!state.tokens.has(token)) return send(401, fail("Некоректний токен входу", 1018));
    if (req.method === "GET" && url.pathname === "/orders/search") {
      const from = url.searchParams.get("changed_from") || "";
      const page = Number(url.searchParams.get("page") || 1), per = 20;
      const list = state.orders.filter((o) => o.changed.slice(0, 10) >= from).sort((a, b) => (a.changed < b.changed ? 1 : -1));
      return send(200, ok({ orders: list.slice((page - 1) * per, page * per), _meta: { totalCount: list.length, pageCount: Math.max(1, Math.ceil(list.length / per)), currentPage: page, perPage: per } }));
    }
    const m = /^\/orders\/(\d+)$/.exec(url.pathname);
    if (req.method === "PUT" && m) {
      const o = state.orders.find((x) => x.id === Number(m[1]));
      if (!o) return send(200, fail("Сутність не знайдено", 1019));
      if ([3, 61].includes(json.status) && !json.ttn) return send(200, fail("ТТН обов'язкова для цього статусу", 1001));
      setStatus(o, json.status, { ...(json.ttn ? { ttn: json.ttn } : {}), ...(json.seller_comment ? { current_seller_comment: json.seller_comment } : {}) });
      return send(200, ok(o));
    }
    if (req.method === "GET" && url.pathname === "/goods/all") {
      const page = Number(url.searchParams.get("page") || 1), per = Number(url.searchParams.get("pageSize") || 20);
      return send(200, ok({ count: state.goods.length, items: state.goods.slice((page - 1) * per, page * per),
        _meta: { totalCount: state.goods.length, pageCount: Math.max(1, Math.ceil(state.goods.length / per)), currentPage: page, perPage: per } }));
    }
    if (req.method === "PUT" && url.pathname === "/items/mass-update") {
      const errors = {};
      for (const it of json.items || []) {
        const g = state.goods.find((x) => x.rz_item_id === it.item_rz_id);
        if (!g) { errors[it.item_rz_id] = { reason: [{ id: 1, value: ["Товар не знайдено"] }] }; continue; }
        if (it.price !== undefined && !Number.isInteger(it.price)) { errors[it.item_rz_id] = { reason: [{ id: 2, value: ["Ціна — ціле число"] }] }; continue; }
        Object.assign(g, it.price !== undefined ? { price: it.price } : {}, it.stock_quantity !== undefined ? { stock_quantity: it.stock_quantity, available: it.stock_quantity > 0 ? 1 : 0 } : {});
      }
      return send(200, Object.keys(errors).length ? { success: false, errors } : ok(null));
    }
    send(404, fail("Not found", 1019));
  });
  return new Promise((resolve) => server.listen(port, "127.0.0.1", () => resolve({
    url: `http://127.0.0.1:${server.address().port}`, state, set, setStatus: (id, code) => setStatus(state.orders.find((o) => o.id === id), code),
    addOrder: (o) => state.orders.push(o), expireTokens: () => state.tokens.clear(), close: () => server.close(),
  })));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const G = demoGoods();
  const m = await startRozetkaMock({ port: 5097, goods: G, orders: [
    makeRzOrder(900001, [{ ...G[0], qty: 1 }, { ...G[2], qty: 1 }], { customer: 0, minutesAgo: 7 }),
    makeRzOrder(900002, [{ ...G[1], qty: 2 }], { customer: 1, minutesAgo: 25, paid: true }),
  ] });
  console.log(`Rozetka (вигадана): ${m.url}  логін ${DEMO_RZ.username} / ${DEMO_RZ.password}`);
}
