import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowLeft, Check, Copy } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { apiBaseUrl } from '@/lib/site-api'
import { cn } from '@/lib/utils'

/*
 * Документація API для сайту (#/api) — відкривається без входу: її передають програмісту, що робить інтернет-магазин.
 * Сервер: server/shop-api.js. Тримати в згоді з ним (адреси, поля, коди помилок).
 */

const SECTIONS = [
  ['start', 'Швидкий старт'],
  ['sync', 'Як тримати сайт актуальним'],
  ['auth', 'Ключ, ліміти, помилки'],
  ['endpoints', 'Адреси'],
  ['product', 'Картка товару'],
  ['stock', 'Залишки'],
  ['prices', 'Ціни, фото, групи'],
  ['orders', 'Замовлення'],
  ['customers', 'Покупці сайту'],
  ['novaposhta', 'Нова пошта'],
  ['example', 'Приклад на Node.js'],
]

function CodeBlock({ children, label = 'Скопіювати' }) {
  const [copied, setCopied] = useState(false)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(children)
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch {
      // буфер недоступний — код можна виділити
    }
  }
  return (
    <div className="relative">
      <pre className="overflow-x-auto rounded-lg bg-gs-100 p-3 pr-14 font-mono text-xs leading-relaxed text-gs-1000">{children}</pre>
      <Button type="button" variant="secondary" size="icon" aria-label={label} className="absolute top-2 right-2" onClick={copy}>
        {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
      </Button>
    </div>
  )
}

const C = ({ children }) => <code className="rounded-sm bg-gs-100 px-1 py-0.5 font-mono text-[0.85em] text-gs-1000">{children}</code>

function Section({ id, title, children }) {
  return (
    <section id={`api-${id}`} aria-labelledby={`api-${id}-title`} className="flex scroll-mt-4 flex-col gap-3">
      <h2 id={`api-${id}-title`} className="text-xl font-semibold">
        {title}
      </h2>
      {children}
    </section>
  )
}

const P = ({ children }) => <p className="text-sm leading-relaxed text-gs-900">{children}</p>

/** Таблиця: head — назви стовпців; рядок — стільки ж значень (перші — моноширинним шрифтом, останнє — опис). */
function Fields({ rows, head = ['Поле', 'Тип', 'Що це'] }) {
  const last = head.length - 1
  return (
    <div className="overflow-x-auto">
      <table className={cn('w-full text-left text-sm', head.length > 2 && 'min-w-[36rem]')}>
        <thead>
          <tr className="text-xs text-muted-foreground">
            {head.map((h, i) => (
              <th key={h} className={cn('py-2 font-medium', i < last && 'pr-3')}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-gs-a400">
          {rows.map((row) => (
            <tr key={row[0]} className="align-top">
              {row.map((cell, i) =>
                i < last ? (
                  <td key={i} className={cn('py-2 pr-3 font-mono text-xs whitespace-nowrap', i === 0 ? 'text-gs-1000' : 'text-muted-foreground')}>
                    {cell}
                  </td>
                ) : (
                  <td key={i} className="py-2 text-gs-900">
                    {cell}
                  </td>
                )
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function Endpoint({ path, children }) {
  return (
    <div className="flex flex-col gap-2 rounded-xl bg-gs-bg p-3 shadow-gs-border">
      <p className="font-mono text-sm">
        <span className="mr-2 rounded-sm bg-gs-100 px-1.5 py-0.5 text-xs font-semibold">GET</span>
        {path}
      </p>
      {children}
    </div>
  )
}

export function ApiDocsPage() {
  const base = apiBaseUrl()
  useEffect(() => {
    document.title = 'API для сайту — EBox'
    window.scrollTo(0, 0)
  }, [])
  const go = (id) => document.getElementById(`api-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })

  const simpleExample = `{
  "id": "6f1c…",
  "type": "simple",
  "name": "ГОЛОВКА ЦИЛІНДРА НА МОПЕД ACTIVE/ALPHA/DELTA 110cc TATA",
  "sku": "TT-12045",
  "barcode": "4820000123456",
  "unit": { "code": "pcs", "name": "шт" },
  "group": { "id": "g1", "name": "Двигун", "path": "Мопеди / Двигун" },
  "price": { "amount": 1450, "currency": "UAH" },
  "stock": {
    "status": "in_stock",
    "quantity": 7,
    "places": [
      { "id": "s1", "status": "in_stock", "quantity": 5 },
      { "id": "w1", "status": "low_stock", "quantity": 2 }
    ]
  },
  "specs": [
    { "group": "Розміри", "name": "Діаметр поршня", "value": "52,4 мм" },
    { "group": "Сумісність", "name": "Об’єм двигуна", "value": "110 cc" }
  ],
  "photos": ["${base.replace('/api/v1', '')}/api/photos/9b1e…"]
}`

  const variantsExample = `{
  "id": "vg-41d2…",
  "type": "variants",
  "name": "Шолом Virtue MD-905",
  "unit": { "code": "pcs", "name": "шт" },
  "group": { "id": "g7", "name": "Шоломи", "path": "Екіпірування / Шоломи" },
  "price": { "from": 1800, "to": 2100, "currency": "UAH" },
  "stock": { "status": "low_stock", "places": [ … ] },
  "specs": [ { "group": null, "name": "Бренд", "value": "Virtue" } ],
  "photos": [ "…" ],
  "options": [
    { "name": "Колір", "values": ["Чорний", "Синій"] },
    { "name": "Розмір", "values": ["S", "M", "L"] }
  ],
  "variants": [
    {
      "id": "c2a9…",
      "name": "Шолом Virtue MD-905 (Синій M)",
      "sku": "MD905-BL-M",
      "barcode": "2000000012345",
      "options": [ { "name": "Колір", "value": "Синій" }, { "name": "Розмір", "value": "M" } ],
      "price": { "amount": 1800, "currency": "UAH" },
      "stock": { "status": "in_stock", "places": [ … ] },
      "photos": [ "…" ]
    }
  ]
}`

  const nodeExample = `// Node.js 18+ — без бібліотек. Ключ — лише на сервері сайту (змінна середовища), не в браузері.
const BASE = '${base}'
const KEY = process.env.EBOX_API_KEY

const products = new Map() // id картки → картка (ваша копія; можна тримати в базі сайту)
let cursor = null

async function get(path) {
  const res = await fetch(BASE + path, { headers: { Authorization: \`Bearer \${KEY}\` } })
  const body = await res.json()
  if (!res.ok) throw new Error(\`\${res.status} \${body.error?.code}: \${body.error?.message}\`)
  return body
}

// 1. Увесь каталог
async function loadCatalog() {
  const data = await get('/catalog')
  products.clear()
  for (const p of data.products) products.set(p.id, p)
  cursor = data.cursor
  console.log('Каталог:', products.size, 'товарів')
}

// 2. Застосувати зміни
async function apply(changes) {
  if (changes.resync) return loadCatalog() // змінились налаштування, групи чи точки — беремо все заново
  for (const p of changes.products) products.set(p.id, p)
  for (const id of changes.removed) products.delete(id)
  cursor = changes.cursor
}

// 3. Слухати зміни наживо (Server-Sent Events); обірвалось — підключаємось знову з останнього курсора
async function listen() {
  for (;;) {
    try {
      const res = await fetch(\`\${BASE}/stream?since=\${encodeURIComponent(cursor)}\`, { headers: { Authorization: \`Bearer \${KEY}\` } })
      if (!res.ok) throw new Error('stream ' + res.status)
      const decoder = new TextDecoder()
      let buffer = ''
      for await (const chunk of res.body) {
        buffer += decoder.decode(chunk, { stream: true })
        let end
        while ((end = buffer.indexOf('\\n\\n')) >= 0) {
          const block = buffer.slice(0, end)
          buffer = buffer.slice(end + 2)
          const event = /^event: (.+)$/m.exec(block)?.[1]
          const data = /^data: (.+)$/m.exec(block)?.[1]
          if (event === 'changes' && data) await apply(JSON.parse(data))
        }
      }
    } catch (err) {
      console.error('Потік обірвався:', err.message)
    }
    await new Promise((r) => setTimeout(r, 3000))
    // поки не було зв’язку — забрати пропущене
    await apply(await get(\`/changes?since=\${encodeURIComponent(cursor)}\`)).catch(() => loadCatalog())
  }
}

await loadCatalog()
listen()`

  return (
    <div className="min-h-dvh bg-background text-foreground">
      <div className="mx-auto flex max-w-5xl gap-10 px-4 py-6 sm:px-6 lg:py-10">
        <nav aria-label="Розділи документації" className="sticky top-10 hidden h-fit w-52 shrink-0 flex-col gap-1 lg:flex">
          <Button asChild variant="secondary" size="sm" className="mb-3 self-start">
            <Link to="/">
              <ArrowLeft aria-hidden="true" />
              EBox
            </Link>
          </Button>
          {SECTIONS.map(([id, label]) => (
            <button key={id} type="button" onClick={() => go(id)} className="flex h-9 items-center rounded-md px-2 text-left text-sm text-gs-900 outline-none hover:bg-gs-a100 hover:text-gs-1000 focus-visible:outline-2 focus-visible:outline-gs-blue">
              {label}
            </button>
          ))}
        </nav>

        <main className="flex min-w-0 flex-1 flex-col gap-10">
          <header className="flex flex-col gap-3">
            <Button asChild variant="secondary" size="sm" className="self-start lg:hidden">
              <Link to="/">
                <ArrowLeft aria-hidden="true" />
                EBox
              </Link>
            </Button>
            <h1 className="text-3xl font-semibold">API для сайту</h1>
            <P>
              Інтернет-магазин бере з EBox товари мережі: групи, ціни, характеристики, товари з варіантами, фото й залишки. Змінили щось у
              програмі — сайт дізнається про це за долю секунди. Сайт також надсилає замовлення — вони з’являються в EBox на сторінці
              «Замовлення», а стан замовлення сайт бачить одразу. Змінити товари через API не можна.
            </P>
            <div className="flex flex-wrap gap-2">
              {SECTIONS.map(([id, label]) => (
                <button key={id} type="button" onClick={() => go(id)} className={cn('inline-flex h-8 items-center rounded-full bg-gs-bg px-3 text-sm shadow-gs-border outline-none hover:bg-gs-100 focus-visible:outline-2 focus-visible:outline-gs-blue lg:hidden')}>
                  {label}
                </button>
              ))}
            </div>
          </header>

          <Section id="start" title="Швидкий старт">
            <ol className="flex list-decimal flex-col gap-2 pl-5 text-sm leading-relaxed text-gs-900">
              <li>
                У програмі EBox: ліва панель → <b>Сайт і API</b> → увімкніть <b>API працює</b> і виберіть, як показувати залишок.
              </li>
              <li>
                Там же — <b>Створити ключ</b>. Ключ один на всю мережу (на окремий магазин мережі ключа немає); у мережі з одним магазином чи
                складом — це ключ саме його.
              </li>
              <li>Перший запит — увесь каталог:</li>
            </ol>
            <CodeBlock>{`curl -H "Authorization: Bearer ebx_ВАШ_КЛЮЧ" --compressed ${base}/catalog`}</CodeBlock>
            <P>
              Адреса API: <C>{base}</C>. Відповіді — JSON у UTF-8, стиснені gzip, якщо клієнт про це просить (<C>Accept-Encoding: gzip</C>).
            </P>
          </Section>

          <Section id="sync" title="Як тримати сайт актуальним">
            <P>Найшвидший і найнадійніший спосіб — сайт тримає свою копію каталогу й отримує лише зміни:</P>
            <ol className="flex list-decimal flex-col gap-2 pl-5 text-sm leading-relaxed text-gs-900">
              <li>
                Під час запуску — <C>GET /catalog</C>: усі товари й <C>cursor</C> (позначка «до якого місця ви все знаєте»).
              </li>
              <li>
                Далі — <C>GET /stream?since=cursor</C>: відкрите з’єднання (Server-Sent Events). Щойно в EBox змінили товар, ціну, фото чи
                продали товар — приходить подія <C>changes</C> з картками, що змінились, і новим курсором.
              </li>
              <li>
                З’єднання обірвалось — <C>GET /changes?since=cursor</C> забирає пропущене, і знову <C>/stream</C>. Без потоку можна просто
                питати <C>/changes</C> кожні 5–10 секунд.
              </li>
              <li>
                Прийшло <C>{'{ "resync": true }'}</C> — змінились налаштування API, точки, групи чи валюти: візьміть <C>/catalog</C> заново.
              </li>
            </ol>
            <P>
              Ціни у валюті (напр., у доларах) сайт отримує вже в гривнях за курсом мережі. Курс НБУ змінюється щодня без змін у товарах — тож
              раз на добу (вночі) варто брати <C>/catalog</C> повністю.
            </P>
          </Section>

          <Section id="auth" title="Ключ, ліміти, помилки">
            <P>
              Ключ — у заголовку <C>Authorization: Bearer ebx_…</C> (або <C>X-Api-Key: ebx_…</C>). Тримайте його лише на сервері сайту: у
              коді сторінки в браузері його побачить будь-хто. Видалили ключ у програмі — він перестає працювати одразу (відкриті потоки
              закриваються).
            </P>
            <P>Ліміт — 120 запитів за хвилину на ключ і до 5 відкритих потоків. Копія каталогу + потік — це кілька запитів на годину.</P>
            <P>Помилка — HTTP-код і тіло:</P>
            <CodeBlock>{`{ "error": { "code": "UNAUTHORIZED", "message": "Ключ недійсний або видалений" } }`}</CodeBlock>
            <Fields
              head={['HTTP', 'code', 'Коли']}
              rows={[
                ['400', 'BAD_REQUEST', 'Немає потрібного параметра (напр. since).'],
                ['401', 'UNAUTHORIZED', 'Немає ключа, ключ хибний або видалений.'],
                ['403', 'API_DISABLED', 'У програмі вимкнено «API працює».'],
                ['404', 'NOT_FOUND', 'Немає такої адреси, товару чи групи.'],
                ['403', 'ORDERS_DISABLED', 'У програмі вимкнено «Приймати замовлення з сайту».'],
                ['400', 'VARIANT_REQUIRED', 'У замовленні id картки з варіантами — потрібен id варіанту.'],
                ['409', 'NO_PRICE', 'У товару немає ціни — його не замовити.'],
                ['409', 'BONUS_NOT_ENOUGH', 'Бонусів менше, ніж хочуть списати (available — скільки можна).'],
                ['409', 'BONUS_OFF', 'Бонусна програма мережі вимкнена.'],
                ['405', 'METHOD', 'Інший метод: GET, а для нового замовлення — POST /orders.'],
                ['429', 'RATE_LIMIT', 'Забагато запитів чи потоків — зачекайте хвилину.'],
                ['500', 'SERVER', 'Помилка на сервері EBox — повторіть пізніше.'],
              ]}
            />
          </Section>

          <Section id="endpoints" title="Адреси">
            <Endpoint path="/catalog">
              <P>
                Усе одразу: <C>network</C>, <C>groups</C>, <C>products</C> (картки) і <C>cursor</C>.
              </P>
            </Endpoint>
            <Endpoint path="/network">
              <P>Мережа: назва, точки, з яких рахується залишок, налаштування API.</P>
              <CodeBlock>{`{
  "network": {
    "id": "…", "name": "Форсаж", "currency": "UAH",
    "places": [
      { "id": "s1", "type": "store", "name": "Центр", "address": "вул. Соборна, 12" },
      { "id": "w1", "type": "warehouse", "name": "Склад", "address": null }
    ],
    "settings": { "stock": "exact", "onlyInStock": false, "novaposhta": true }
  },
  "cursor": "18342.k3j9x2"
}`}</CodeBlock>
            </Endpoint>
            <Endpoint path="/groups">
              <P>
                Групи товарів деревом: <C>id</C>, <C>name</C>, <C>parentId</C> (верхній рівень — <C>null</C>), <C>path</C> — «Мопеди / Двигун».
              </P>
            </Endpoint>
            <Endpoint path="/products?group=<id>">
              <P>Картки товарів; з group — лише цієї групи разом з підгрупами.</P>
            </Endpoint>
            <Endpoint path="/products/<id>">
              <P>
                Одна картка: <C>{'{ "product": { … } }'}</C>. Можна передати id картки або id варіанту — прийде вся картка з варіантами.
              </P>
            </Endpoint>
            <Endpoint path="/changes?since=<cursor>">
              <P>Що змінилось після курсора:</P>
              <CodeBlock>{`{ "products": [ …змінені й нові картки… ], "removed": ["id картки", …], "orders": [ …ваші замовлення з новим станом… ], "cursor": "18350.k3j9x2" }`}</CodeBlock>
              <P>
                Картку з <C>removed</C> приберіть з сайту (видалили в EBox або її більше не показуємо). Невідомі id просто пропускайте. Замість
                змін може прийти <C>{'{ "resync": true, "cursor": … }'}</C>.
              </P>
            </Endpoint>
            <Endpoint path="/stream?since=<cursor>">
              <P>
                Потік <C>text/event-stream</C>. Події: <C>ready</C> (підключено, поточний курсор), <C>changes</C> (як відповідь /changes),{' '}
                <C>ping</C> (кожні 25 с — з’єднання живе). Без since потік починається з «зараз».
              </P>
              <CodeBlock>{`event: changes
data: {"products":[{"id":"6f1c…","type":"simple",…}],"removed":[],"cursor":"18351.k3j9x2"}`}</CodeBlock>
            </Endpoint>
          </Section>

          <Section id="product" title="Картка товару">
            <P>
              Картка — те, що на сайті є однією сторінкою товару. Звичайний товар — <C>{'"type": "simple"'}</C>. Товар з варіантами (колір,
              розмір…) — <C>{'"type": "variants"'}</C>: одна картка, а всередині <C>variants</C> — кожен варіант зі своїм артикулом, ціною,
              залишком і фото. У кошик кладуть варіант (його <C>id</C>).
            </P>
            <Fields
              rows={[
                ['id', 'string', 'Id картки: товару, а для варіантів — спільний id товару з варіантами.'],
                ['type', 'string', '"simple" або "variants".'],
                ['name', 'string', 'Назва (у варіантів — без характеристик).'],
                ['sku', 'string | null', 'Артикул (simple; у variants — у кожного варіанту).'],
                ['barcode', 'string | null', 'Штрихкод (simple; у variants — у кожного варіанту).'],
                ['unit', 'object', '{ code: "pcs" | "kg" | "g" | "l" | "ml" | "m" | "m2" | "pack", name: "шт" }.'],
                ['group', 'object | null', '{ id, name, path } — група товару.'],
                ['price', 'object | null', 'simple: { amount, currency: "UAH", original? }; variants: { from, to, currency }. null — ціни немає.'],
                ['stock', 'object', 'Залишок — див. «Залишки».'],
                ['specs', 'array', 'Характеристики: [{ group, name, value }] — group: розділ («Розміри») або null. За абеткою: спершу без розділу, далі розділи, у них назви.'],
                ['photos', 'string[]', 'Адреси фото, перше — головне.'],
                ['options', 'array', 'variants: характеристики варіантів [{ name: "Розмір", values: ["S","M","L"] }] у заданому порядку.'],
                ['variants', 'array', 'variants: [{ id, name, sku, barcode, options: [{ name, value }], price, stock, photos }].'],
              ]}
            />
            <P>Звичайний товар:</P>
            <CodeBlock>{simpleExample}</CodeBlock>
            <P>Товар з варіантами:</P>
            <CodeBlock>{variantsExample}</CodeBlock>
          </Section>

          <Section id="stock" title="Залишки">
            <P>
              Як показувати залишок, вирішує власник у програмі («Сайт і API» → «Залишки на сайті»):
            </P>
            <Fields
              head={['settings.stock', 'Що в stock']}
              rows={[
                ['"exact"', 'Точна кількість: є quantity (і в кожної точки теж).'],
                ['"status"', 'Лише стан: quantity немає зовсім — сайт не знає, скільки саме.'],
              ]}
            />
            <P>Стан є завжди:</P>
            <Fields
              head={['stock.status', 'Що показати']}
              rows={[
                ['in_stock', 'Є в наявності.'],
                ['low_stock', 'Закінчується: залишок менший за «Мінімальний залишок» товару (задають у програмі в картці товару, для кожної точки). Не задано — товар буває лише in_stock чи out_of_stock.'],
                ['out_of_stock', 'Немає в наявності.'],
              ]}
            />
            <P>
              <C>stock.places</C> — залишок у кожній точці з <C>/network</C> (напр. «є в магазині на Соборній» для самовивозу). Загальний —
              сума точок, з яких власник дозволив рахувати. Якщо ввімкнено «Лише те, що є в наявності», картки й варіанти без залишку не
              приходять, а коли товар закінчився — його id приходить у <C>removed</C>.
            </P>
          </Section>

          <Section id="prices" title="Ціни, фото, групи">
            <P>
              <b>Ціни</b> — завжди в гривнях (<C>currency: "UAH"</C>). Якщо в програмі ціна в іншій валюті, вона вже переведена за курсом і
              заокругленням мережі, а <C>original</C> показує, як у картці: <C>{'{ "amount": 30, "currency": "USD" }'}</C>. Ціна закупівлі через
              API не віддається ніколи.
            </P>
            <P>
              <b>Фото</b> — постійні адреси: якщо фото замінили, адреса інша. Їх можна кешувати назавжди (сервер віддає{' '}
              <C>Cache-Control: immutable</C>) або скопіювати до себе.
            </P>
            <P>
              <b>Групи</b> — дерево довільної глибини. У картці <C>group.path</C> — готовий шлях для «хлібних крихт».
            </P>
          </Section>

          <Section id="orders" title="Замовлення">
            <P>
              Працює, коли в програмі ввімкнено «Сайт і API» → <b>Приймати замовлення з сайту</b>. Замовлення з’являється в EBox на сторінці
              «Замовлення»: його приймають, продають на касі звичайним чеком (фіскальним, з бонусами) або скасовують. Поки замовлення відкрите,
              товар зарезервовано: у <C>stock</C> сайт бачить залишок мінус резерв.
            </P>
            <Endpoint path="/orders  (POST)">
              <P>
                Тіло — JSON. У <C>lines</C> — <C>id</C> звичайного товару або <b>варіанту</b> (<C>variants[].id</C>), не картки з варіантами.
                Ціни сайт не передає: беремо з EBox на цю мить. <C>externalId</C> — ваш номер замовлення: повтор запиту з тим самим externalId не
                створить друге замовлення (відповідь — те саме, з <C>{'"repeated": true'}</C>).
              </P>
              <CodeBlock>{`curl -X POST ${base}/orders \\
  -H "Authorization: Bearer ebx_ВАШ_КЛЮЧ" -H "Content-Type: application/json" \\
  -d '{
    "externalId": "site-1042",
    "customer": { "name": "Анна Коваль", "phone": "+380671234567" },
    "lines": [ { "id": "6f1c…", "qty": 1 }, { "id": "c2a9…", "qty": 2 } ],
    "delivery": { "method": "Нова пошта", "city": "Київ", "branch": "Відділення №5" },
    "payment": "cod",
    "comment": "Подзвоніть перед відправкою"
  }'`}</CodeBlock>
              <Fields
                rows={[
                  ['customer.name', 'string', 'Ім’я покупця (обовʼязково).'],
                  ['customer.phone', 'string', 'Український номер у будь-якому записі: +380…, 380…, 067… (обовʼязково).'],
                  ['lines', 'array', '[{ id, qty }] — до 200 позицій, qty більше нуля.'],
                  ['delivery', 'string | object', 'Доставка: текст або об’єкт — значення з’єднаються через кому.'],
                  ['payment', 'string', '"cod" — при отриманні, "card" — карткою онлайн, "prepaid" — передоплата на рахунок.'],
                  ['comment', 'string', 'Коментар покупця, до 1000 символів.'],
                  ['externalId', 'string', 'Ваш номер замовлення (від повторів).'],
                  ['bonusSpend', 'number', 'Скільки бонусів покупець списує (1 бонус = 1 ₴). Не більше вільних (bonus.available) і суми замовлення.'],
                  ['addressId', 'string', 'Збережена адреса покупця (customer.addresses[].id) замість delivery.'],
                ]}
              />
              <P>Відповідь 201:</P>
              <CodeBlock>{`{
  "order": {
    "id": "o4f2…", "number": 17, "externalId": "site-1042",
    "status": "new", "statusText": "Нове", "total": 3150,
    "lines": [ { "id": "6f1c…", "name": "…", "qty": 1, "price": 1450 } ],
    "store": { "id": "s1", "name": "Центр", "address": "вул. Соборна, 12" },
    "receipt": null, "ttn": null, "cancelReason": null,
    "createdAt": "2026-11-26T18:40:00.000Z", "updatedAt": "2026-11-26T18:40:00.000Z"
  },
  "shortage": [ { "id": "c2a9…", "available": 1 } ]
}`}</CodeBlock>
              <P>
                <C>shortage</C> — позиції, яких у магазині менше, ніж замовили (замовлення все одно прийнято — магазин вирішить). Магазин, що
                виконує, вибирає EBox: той, де можна зібрати найбільше (або заданий власником).
              </P>
            </Endpoint>
            <P>
              <C>ttn</C> — накладна Нової пошти <C>{'{ "number": "20450000000001", "estimate": "28.11.2026" }'}</C>, коли EBox її створив (власник увімкнув
              «Створювати ТТН автоматично» — накладна з’являється, щойно замовлення прийняли); відстеження —{' '}
              <C>https://novaposhta.ua/tracking/?cargo_number=…</C>.
            </P>
            <Endpoint path="/orders/<id>">
              <P>
                Стан замовлення: <C>{'{ "order": { … } }'}</C> — як у відповіді вище. Видно лише замовлення, надіслані цим ключем.
              </P>
            </Endpoint>
            <Fields
              head={['status', 'Що це']}
              rows={[
                ['new', 'Нове — ще не дивились.'],
                ['accepted', 'Прийняте — магазин збирає.'],
                ['done', 'Продане — пробито чек (receipt.number, receipt.total).'],
                ['cancelled', 'Скасоване — cancelReason каже чому. Резерв знято.'],
              ]}
            />
            <P>
              Змінився стан — у <C>/changes</C> і в події <C>changes</C> потоку приходить <C>orders</C>: список ваших замовлень з новим станом
              (як у відповіді вище). Разом із ним — картки товарів, у яких змінився вільний залишок.
            </P>
          </Section>

          <Section id="customers" title="Покупці сайту">
            <P>
              У сайту немає своєї бази покупців: ім’я, пошта, бонуси, улюблені й покупки — у «Покупцях» EBox (той самий покупець, що й на касі,
              за номером телефону). Номер перевіряє <b>сайт</b> (код на телефон) і далі діє від імені цього номера. Телефон — лише в тілі
              POST-запиту, ніколи в адресі.
            </P>
            <Endpoint path="/customer  (POST)">
              <P>
                <C>{'{ "phone": "+380501112233" }'}</C> → покупець або <C>null</C>, якщо такого ще немає:
              </P>
              <CodeBlock>{`{
  "customer": {
    "id": "…", "phone": "0501112233", "firstName": "Олена", "lastName": "Сидоренко",
    "email": "olena@example.com",
    "bonus": { "balance": 100, "available": 30 },
    "favorites": ["vg-41d2…", "6f1c…"],
    "addresses": [ { "id": "a1f…", "method": "novaposhta", "city": "Київ", "point": "№ 5", "text": "Нова пошта, Київ, № 5" } ],
    "defaultAddressId": "a1f…",
    "createdAt": "2026-11-26T19:10:00.000Z"
  }
}`}</CodeBlock>
              <P>
                <C>bonus</C> — <C>null</C>, коли бонусна програма вимкнена. <C>available</C> — залишок мінус бонуси, які вже тримають відкриті
                замовлення з сайту.
              </P>
            </Endpoint>
            <Endpoint path="/customer/save  (POST)">
              <P>
                <C>{'{ "phone", "firstName"?, "lastName"?, "email"? }'}</C> — профіль: змінює передані поля; покупця немає — створює (тоді
                потрібне <C>firstName</C>). Порожній <C>email</C> — прибрати пошту. Відповідь — <C>{'{ "customer": … }'}</C>.
              </P>
            </Endpoint>
            <Endpoint path="/customer/history  (POST)">
              <P>
                <C>{'{ "phone" }'}</C> → <C>orders</C> (замовлення з сайту на цей номер, як у /orders) і <C>purchases</C> — чеки в магазинах:{' '}
                <C>{'{ id, type: "sale" | "return", number, at, total, store, bonus: { accrued, spent }, lines: [{ id, name, qty, price, discount }] }'}</C>.
                До 100 останніх кожного.
              </P>
            </Endpoint>
            <Endpoint path="/customer/favorites  (POST)">
              <P>
                <C>{'{ "phone", "add"?: [id], "remove"?: [id] }'}</C> → <C>{'{ "favorites": [...] }'}</C>. id — картки товару (як у /catalog).
                Без add і remove — просто список. Покупця немає — 404 (спершу <C>/customer/save</C>).
              </P>
            </Endpoint>
            <Endpoint path="/customer/addresses  (POST)">
              <P>
                Адреси доставки в профілі (до 10). <C>{'{ "phone", "add"?: {…}, "update"?: { "id", … }, "remove"?: [id], "default"?: id }'}</C> →{' '}
                <C>{'{ "addresses": [...], "defaultAddressId" }'}</C>. Перша адреса стає основною сама. На оформленні сайт показує
                адреси покупця й передає вибрану як <C>addressId</C> у POST /orders.
              </P>
              <Fields
                rows={[
                  ['method', 'string', '"novaposhta" | "ukrposhta" | "courier" | "pickup".'],
                  ['city', 'string', 'Місто (крім самовивозу).'],
                  ['point', 'string', 'Відділення чи поштомат — для пошти: «№ 5».'],
                  ['street, house, apartment', 'string', 'Для кур’єра: вулиця й будинок обовʼязкові.'],
                  ['recipient', 'string', 'Отримувач, якщо не сам покупець.'],
                  ['recipientPhone', 'string', 'Телефон отримувача (будь-який запис: +380…, 067…; у відповіді — «0671234567»). Порожньо — телефон покупця.'],
                  ['note', 'string', 'Примітка до адреси.'],
                  ['cityRef, pointRef', 'string', 'Ref міста й відділення з /novaposhta/… (для накладної) — передавайте, якщо адресу вибрали з довідника.'],
                  ['text', 'string', 'Готовий текст адреси (у відповіді): «Нова пошта, Київ, № 5».'],
                ]}
              />
            </Endpoint>
            <P>
              <b>Бонуси в замовленні.</b> <C>bonusSpend</C> у POST /orders резервує бонуси (їх не видно в available). Списує їх чек на касі,
              коли замовлення продають (поле «Списати бонуси» вже заповнене); скасували — бонуси знову вільні. Нараховує бонуси теж чек — за
              програмою мережі, від суми, сплаченої грошима.
            </P>
          </Section>

          <Section id="novaposhta" title="Нова пошта">
            <P>
              Міста й відділення (поштомати) Нової пошти — через API EBox: сайт підказує покупцю, і адреса в профілі та замовленні точна.
              Ключ Нової пошти власник підключає в EBox («Сайт і API» → «Нова пошта»), сайт його не бачить. Довідник кешується на 6 годин.
              Чи підключено — <C>network.settings.novaposhta</C> (/network, /catalog): <C>false</C> — пропонуйте лише самовивіз. Підключили чи
              відключили ключ — у /changes і потоці приходить <C>resync</C>.
            </P>
            <Endpoint path="/novaposhta/cities?q=Київ">
              <P>
                Від 2 символів → <C>{'{ "cities": [{ "ref", "name": "Київ", "area": "Київська", "type": "місто" }] }'}</C> (до 20).
              </P>
            </Endpoint>
            <Endpoint path="/novaposhta/warehouses?city=<ref>&q=5&type=postomat">
              <P>
                Відділення міста: <C>q</C> — номер (точно) або текст (назва, вулиця); <C>type</C> — <C>branch</C> | <C>postomat</C> |{' '}
                <C>store</C> (без нього — усі) →{' '}
                <C>{'{ "warehouses": [{ "ref", "number": "5", "name": "Відділення №5 …", "address": "Київ, …", "type": "branch", "maxWeight": 1100 }] }'}</C>{' '}
                (до 100).
              </P>
            </Endpoint>
            <P>
              Вибрали — збережіть адресу: <C>{'{ "method": "novaposhta", "city": name, "cityRef": ref, "point": warehouse.name, "pointRef": warehouse.ref }'}</C> у{' '}
              <C>/customer/addresses</C>, на оформленні — <C>addressId</C>.
            </P>
          </Section>

          <Section id="example" title="Приклад на Node.js">
            <P>Повна синхронізація: каталог, потік змін, відновлення після обриву.</P>
            <CodeBlock>{nodeExample}</CodeBlock>
          </Section>

          <footer className="pb-10 text-xs text-muted-foreground">EBox API v1 · питання — власнику мережі в EBox</footer>
        </main>
      </div>
    </div>
  )
}
