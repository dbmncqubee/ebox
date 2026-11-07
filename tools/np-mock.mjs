// Вигадана Нова пошта (лише методи, які використовує EBox): для тестів і знімків «Допомоги».
//   node np-mock.mjs  → API http://127.0.0.1:5098/v2.0/json/ і друк http://127.0.0.1:5098, ключ DEMO_NP_KEY
//   сервер EBox: NP_API_URL=http://127.0.0.1:5098/v2.0/json/ NP_PRINT_URL=http://127.0.0.1:5098 npm start
// Міста, відділення, люди й номери — вигадані (формат як у справжньої НП).
import http from "node:http";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

export const DEMO_NP_KEY = "0123456789abcdef0123456789abcdef";
const uuid = () => crypto.randomUUID();
const STATUS = {
  1: "Відправник самостійно створив цю накладну, але ще не надав до відправки", 2: "Видалено", 3: "Номер не знайдено",
  4: "Відправлення у місті Лозова", 5: "Відправлення прямує до міста одержувача", 7: "Прибув на відділення",
  9: "Відправлення отримано", 103: "Відмова одержувача",
};
const CITIES = [["Київ", "Київська"], ["Львів", "Львівська"], ["Одеса", "Одеська"], ["Дніпро", "Дніпропетровська"], ["Лозова", "Харківська"], ["Харків", "Харківська"]]
  .map(([name, area]) => ({ ref: uuid(), name, area }));
const STREETS = ["вул. Шевченка, 12", "просп. Перемоги, 5", "вул. Садова, 3", "вул. Центральна, 41", "вул. Лесі Українки, 7"];
const WAREHOUSES = CITIES.flatMap((c) => [
  ...[1, 2, 3, 5, 7, 12, 41].map((n, i) => ({ Ref: uuid(), Number: String(n), CityRef: c.ref, CityDescription: c.name,
    Description: `Відділення №${n} (до 30 кг на одне місце): ${STREETS[i % STREETS.length]}`, CategoryOfWarehouse: "Branch" })),
  { Ref: uuid(), Number: "3105", CityRef: c.ref, CityDescription: c.name, Description: `Поштомат "Нова Пошта" №3105: ${STREETS[2]} (у супермаркеті)`, CategoryOfWarehouse: "Postomat" },
]);
// Мінімальний справжній PDF з однією сторінкою 100×100 мм і номером ТТН
function pdfOf(text) {
  const content = `BT /F1 18 Tf 20 200 Td (TTN ${text.replace(/[()\\]/g, "")}) Tj ET`;
  const objs = ["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 283 283] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"];
  let out = "%PDF-1.4\n";
  const offs = objs.map((o, i) => { const at = out.length; out += `${i + 1} 0 obj\n${o}\nendobj\n`; return at; });
  const x = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offs.map((o) => String(o).padStart(10, "0") + " 00000 n \n").join("")}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${x}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}

export function startNpMock({ port = 0, key = DEMO_NP_KEY } = {}) {
  const state = { docs: [], calls: [], seq: 20450012345000, cities: CITIES, warehouses: WAREHOUSES };
  const sender = { Ref: uuid(), Description: "Ковальчук Олена Петрівна ФОП" };
  const contact = { Ref: uuid(), Description: "Ковальчук Олена Петрівна", Phones: "380671112233" };
  const ok = (data) => ({ success: true, data, errors: [], warnings: [], info: [] });
  const err = (msg, code = "20000900746") => ({ success: false, data: [], errors: [msg], errorCodes: [code], warnings: [], info: [] });
  const REQUIRED = ["PayerType", "PaymentMethod", "DateTime", "CargoType", "Weight", "ServiceType", "SeatsAmount", "Description", "Cost", "CitySender", "Sender",
    "SenderAddress", "ContactSender", "SendersPhone", "CityRecipient", "Recipient", "RecipientAddress", "ContactRecipient", "RecipientsPhone"];
  function handle(b) {
    const p = b.methodProperties || {};
    if (b.modelName !== "TrackingDocument" && b.apiKey !== key) return err("API key expired", "20000200068");
    const m = `${b.modelName}.${b.calledMethod}`;
    switch (m) {
      case "Counterparty.getCounterparties": return ok([sender]);
      case "Counterparty.getCounterpartyContactPersons": return ok([contact]);
      case "Address.searchSettlements": {
        const q = String(p.CityName || "").toLowerCase();
        const list = state.cities.filter((c) => c.name.toLowerCase().startsWith(q));
        return ok([{ TotalCount: list.length, Addresses: list.map((c) => ({ Present: `м. ${c.name}, ${c.area} обл.`, MainDescription: c.name, Area: c.area,
          Ref: uuid(), DeliveryCity: c.ref, Warehouses: state.warehouses.filter((w) => w.CityRef === c.ref).length })) }]);
      }
      case "Address.getWarehouses": {
        let list = state.warehouses.filter((w) => w.CityRef === p.CityRef);
        if (p.WarehouseId) list = list.filter((w) => w.Number === String(p.WarehouseId));
        if (p.FindByString) list = list.filter((w) => w.Description.toLowerCase().includes(String(p.FindByString).toLowerCase()));
        return ok(list);
      }
      case "Counterparty.save":
        if (!/^[А-ЯІЇЄҐа-яіїєґ'’ -]+$/.test(`${p.LastName}${p.FirstName}`) || !p.LastName) return err("Прізвище та ім'я одержувача — лише українськими літерами");
        return ok([{ Ref: uuid(), Description: `${p.LastName} ${p.FirstName}`, ContactPerson: { success: true, data: [{ Ref: uuid() }] } }]);
      case "InternetDocument.save": {
        const miss = REQUIRED.find((k) => !p[k]);
        if (miss) return err(`${miss} is empty`);
        if (!/^380\d{9}$/.test(p.RecipientsPhone)) return err("RecipientsPhone is invalid");
        const doc = { Ref: uuid(), IntDocNumber: String(++state.seq), code: 1, props: p };
        state.docs.push(doc);
        const eta = new Date(Date.now() + 2 * 86400000).toLocaleDateString("uk-UA", { timeZone: "Europe/Kyiv" });
        return ok([{ Ref: doc.Ref, IntDocNumber: doc.IntDocNumber, CostOnSite: p.PayerType === "Sender" ? 75 : 95, EstimatedDeliveryDate: eta, TypeDocument: "InternetDocument" }]);
      }
      case "InternetDocument.delete": {
        const refs = p.DocumentRefs || [];
        state.docs.forEach((d) => { if (refs.includes(d.Ref)) d.code = 2; });
        return ok(refs.map((r) => ({ Ref: r })));
      }
      case "TrackingDocument.getStatusDocuments":
        return ok((p.Documents || []).map(({ DocumentNumber }) => {
          const d = state.docs.find((x) => x.IntDocNumber === String(DocumentNumber));
          const code = d ? d.code : 3;
          return { Number: DocumentNumber, StatusCode: String(code), Status: STATUS[code] || "", ScheduledDeliveryDate: d ? new Date(Date.now() + 86400000).toLocaleDateString("uk-UA") + " 13:00:00" : "", RecipientDateTime: d?.received || "" };
        }));
      default: return err(`Method ${m} is not supported here`);
    }
  }
  const server = http.createServer(async (req, res) => {
    let body = "";
    for await (const c of req) body += c;
    if (req.method === "GET" && req.url.startsWith("/orders/print")) {
      const m = /orders\[\]\/([^/]+)\/type\/pdf\/apiKey\/([^/]+)/.exec(decodeURIComponent(req.url));
      const doc = m && m[2] === key && state.docs.find((d) => d.Ref === m[1]);
      if (!doc) { res.writeHead(404, { "Content-Type": "text/html" }); return res.end("not found"); }
      res.writeHead(200, { "Content-Type": "application/pdf" }); return res.end(pdfOf(doc.IntDocNumber));
    }
    let b = {};
    try { b = JSON.parse(body || "{}"); } catch { /* порожньо */ }
    state.calls.push(b);
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify(handle(b)));
  });
  return new Promise((resolve) => server.listen(port, "127.0.0.1", () => {
    const base = `http://127.0.0.1:${server.address().port}`;
    resolve({ api: `${base}/v2.0/json/`, print: base, state, key, close: () => server.close(),
      // посилка рухається: 4 — у місті відправника, 7 — у відділенні, 9 — отримано, 103 — відмова
      setStatus: (number, code, received) => { const d = state.docs.find((x) => x.IntDocNumber === String(number)); if (d) { d.code = code; if (received) d.received = received; } } });
  }));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const m = await startNpMock({ port: 5098 });
  console.log(`Нова пошта (вигадана): ${m.api}  друк: ${m.print}  ключ: ${DEMO_NP_KEY}`);
}
