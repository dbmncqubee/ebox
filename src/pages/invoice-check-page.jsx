/**
 * «Прихід з накладної» — перевірка рядків перед «Додати в прихід» (власник 2026-12-12, варіант A «Список з фільтрами»):
 * зведення (постачальник, № і дата, звірка суми) → «пігулки» «Усі · Перевірити · Нові · Знайдено» → рядки → рядок.
 *   Телефон: список і підсторінка рядка (?row=N) зі шляхом угорі; головна дія — смугою внизу.
 *   ПК: як чернетка в «Обліку» — таблиця ліворуч, панель праворуч завжди відкрита: без вибраного рядка — зведення й головна
 *   дія, вибрано рядок — його перевірка (‹ — назад до зведення). Одна панель замість підсторінки: таблиця лишається перед
 *   очима, рядок за рядком — без переходів туди-назад.
 * Нічого не створюється, доки людина не натисне «Додати в прихід» (lib/invoice-import applyInvoice).
 */
import { useMemo, useState } from 'react'
import { Navigate, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { Check, ChevronRight, CircleHelp, PackagePlus, RotateCcw, ScanText } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { FieldRow, FormBox } from '@/components/list-box'
import { NotFound } from '@/components/not-found'
import { Pill, PillRow } from '@/components/pill'
import { SettingsHeader } from '@/components/networks/settings-header'
import { SidePanel, StoreLayout } from '@/components/store/side-panel'
import { SupplierField } from '@/components/store/supplier-field'
import { TABLE_FRAME } from '@/components/table-frame'
import {
  DocSummary,
  firstReason,
  LineItem,
  lineTitle,
  NumberDialog,
  ProductPickDialog,
  qtyText,
  RowBody,
  STATUS,
  StatusText,
  ThinkingLogo,
  useRowDraft,
} from '@/components/stock/invoice-parts'
import { invoicePath } from '@/components/stock/invoice-entry'
import { useInvoice } from '@/hooks/use-invoice'
import { useWideScreen } from '@/hooks/use-media-query'
import { useNetwork } from '@/hooks/use-networks'
import { useNetworkProducts } from '@/hooks/use-products'
import { useStockDocs } from '@/hooks/use-stock-docs'
import { useSuppliers } from '@/hooks/use-suppliers'
import { formatUah } from '@/lib/currencies'
import { applyInvoice, countLines, dropInvoice, newFieldsOf, patchInvoice, retryPhotoImport, viewLines } from '@/lib/invoice-import'
import { matchSupplier, reconcile } from '@/lib/invoice-match'
import { can } from '@/lib/networks'
import { showNotice } from '@/lib/notices'
import { plural } from '@/lib/plural'
import { getProductById } from '@/lib/products'
import { locationStockPath } from '@/lib/routes'
import { editorOf, ruleFor } from '@/lib/stock-docs'

const POSITIONS = ['позиція', 'позиції', 'позицій']

export function InvoiceCheckPage({ kind = 'stores' }) {
  const { networkId, itemId, docId } = useParams()
  const network = useNetwork(networkId)
  const store = network?.[kind].find((s) => s.id === itemId)
  const docs = useStockDocs()
  const rec = useInvoice(docId)
  const doc = docs.find((d) => d.id === docId)
  if (!network || !store) return <NotFound title={kind === 'stores' ? 'Магазин не знайдено' : 'Склад не знайдено'} />
  if (!doc || doc.storeId !== store.id || doc.type !== 'receipt') return <NotFound title="Документ не знайдено" />
  const docPath = locationStockPath(network.id, kind, store.id, doc.id)
  // змінювати прихід тут не можна (проведений, немає правила) — назад до документа, він сам вирішить, що показати
  if (editorOf(doc) !== store.id || !can(network, store.id, ruleFor(doc))) return <Navigate to={docPath} replace />
  if (rec === undefined) return null
  if (!rec) return <Navigate to={docPath} replace />
  const crumbs = [
    { label: 'Облік', to: locationStockPath(network.id, kind, store.id) },
    { label: 'Прихід', to: docPath },
  ]
  if (rec.status === 'reading') return <ReadingScreen rec={rec} crumbs={crumbs} docPath={docPath} />
  if (rec.status === 'error') return <ErrorScreen rec={rec} crumbs={crumbs} docPath={docPath} />
  return <Review rec={rec} network={network} store={store} kind={kind} doc={doc} docs={docs} crumbs={crumbs} docPath={docPath} />
}

/* ───────────── читання ───────────── */

/** Боксік думає; можна піти — прочитане чекатиме в цьому приході. */
function ReadingScreen({ rec, crumbs, docPath }) {
  const navigate = useNavigate()
  const { page = 0, pages = 1, rows = 0 } = rec.progress ?? {}
  return (
    <div className="flex min-h-[calc(100dvh-8.5rem)] w-full flex-col gap-6">
      <SourceHeader rec={rec} crumbs={crumbs} />
      <div className="flex flex-1 flex-col items-center justify-center gap-3 text-center">
        <ThinkingLogo className="size-16 motion-safe:animate-pulse" />
        <h2 className="text-xl leading-tight font-semibold tracking-tight">Читаю накладну…</h2>
        <p role="status" className="text-sm text-muted-foreground tabular-nums">
          {page === 0 ? 'Готую розпізнавач' : `Сторінка ${page} з ${pages}`}
          {rows > 0 ? ` · знайдено ${plural(rows, ['рядок', 'рядки', 'рядків'])}` : ''}
        </p>
        <p className="max-w-xs pt-3 text-sm text-muted-foreground">
          {page === 0 ? 'Уперше — довше: завантажую розпізнавач. ' : ''}Можна закрити — прочитане чекатиме в цьому приході.
        </p>
        <Button
          type="button"
          variant="secondary"
          onClick={async () => {
            await dropInvoice(rec.docId)
            navigate(docPath)
          }}
        >
          Скасувати
        </Button>
      </div>
    </div>
  )
}

/** Шапка екранів читання й помилки — той самий шлях, що й на перевірці («Облік › Прихід › З фото»). */
function SourceHeader({ rec, crumbs }) {
  const photo = rec.source === 'photo'
  return <SettingsHeader title={photo ? 'Прихід з фото' : 'Прихід з файлу'} crumbs={[...crumbs, { label: photo ? 'З фото' : 'З файлу' }]} />
}

function ErrorScreen({ rec, crumbs, docPath }) {
  const navigate = useNavigate()
  const cancel = async () => {
    await dropInvoice(rec.docId)
    navigate(docPath)
  }
  // прочитати ще раз — з тих самих картинок (фото чи сторінки PDF-скану)
  const retry = rec.sourceCount > 0 && ['interrupted', 'failed', 'offline'].includes(rec.error)
  const photo = rec.source === 'photo'
  const text = {
    interrupted: ['Читання перервалось', photo ? 'Прочитати ще раз ті самі фото?' : 'Прочитати файл ще раз?'],
    offline: ['Немає зв’язку', 'Уперше треба завантажити розпізнавач — перевірте інтернет.'],
    failed: ['Не вдалося прочитати', photo ? 'Спробуйте ще раз або зніміть накладну заново.' : 'Спробуйте ще раз або виберіть Excel чи фото накладної.'],
    empty: ['Таблицю знайдено, рядків — ні', photo ? 'Зніміть сторінку ближче, щоб усі рядки було добре видно.' : 'Скан нечіткий — спробуйте фото накладної.'],
    notable: [
      'Не знайшов таблицю з товарами',
      photo ? 'Зніміть сторінку рівно, цілу й без відблисків: потрібні стовпці «Товар» і «Кількість» чи «Ціна».' : 'Потрібні стовпці «Товар» і «Кількість» чи «Ціна». Спробуйте фото накладної.',
    ],
  }[rec.error] ?? ['Не вдалося прочитати', '']
  return (
    <div className="flex min-h-[calc(100dvh-8.5rem)] w-full flex-col gap-6">
      <SourceHeader rec={rec} crumbs={crumbs} />
      <div className="flex flex-1 flex-col items-center justify-center gap-3 text-center">
        <ScanText aria-hidden="true" className="size-8 text-muted-foreground" />
        <h2 className="text-xl leading-tight font-semibold tracking-tight">{text[0]}</h2>
        {text[1] && <p className="max-w-sm text-sm text-muted-foreground">{text[1]}</p>}
        <div className="flex flex-wrap items-center justify-center gap-3 pt-3">
          <Button type="button" variant="secondary" onClick={cancel}>
            {retry ? 'Скасувати' : 'До приходу'}
          </Button>
          {retry && (
            <Button type="button" onClick={() => retryPhotoImport(rec.docId)}>
              <RotateCcw aria-hidden="true" />
              Прочитати ще раз
            </Button>
          )}
        </div>
      </div>
    </div>
  )
}

/* ───────────── перевірка ───────────── */

function Review({ rec, network, store, kind, doc, docs, crumbs, docPath }) {
  const wide = useWideScreen()
  const navigate = useNavigate()
  const products = useNetworkProducts(network.id)
  const suppliers = useSuppliers()
  const [search, setSearch] = useSearchParams()
  const [supplierOpen, setSupplierOpen] = useState(false)
  const [numberOpen, setNumberOpen] = useState(false)
  const [applying, setApplying] = useState(false)
  const lines = useMemo(() => viewLines(rec, products), [rec, products])
  const live = lines.filter((l) => l.view.status !== 'removed')
  const counts = countLines(lines)
  const recon = reconcile(rec.header?.total ?? null, live.map((l) => ({ sum: l.view.sum })))
  // фільтр, у якому вже нічого немає (останній сумнівний перевірено), — назад до «Усі»: його «пігулку» сховано
  const rawFilter = search.get('f') || 'all'
  const filter = { check: counts.doubt, new: counts.new, ok: counts.ok }[rawFilter] ? rawFilter : 'all'
  const row = Number(search.get('row')) || null
  const selected = live.find((l) => l.n === row) ?? null
  const shown = live.filter((l) => (filter === 'check' ? l.view.status === 'doubt' : filter === 'all' ? true : l.view.status === filter))
  const header = rec.header ?? {}
  const pagePath = invoicePath(network.id, kind, store.id, doc.id)
  const listCrumbs = [...crumbs, { label: rec.source === 'photo' ? 'З фото' : 'З файлу' }]

  // постачальник: уже вибрано в приході → як є; інакше вибраний тут → картка за ЄДРПОУ / назвою → новий з накладної
  const docHasSupplier = Boolean(doc.supplierId || String(doc.supplier ?? '').trim())
  const card = rec.supplier?.id ? suppliers.find((s) => s.id === rec.supplier.id) : rec.supplier ? null : matchSupplier(header, suppliers, network.id)
  const supplier = docHasSupplier
    ? { name: doc.supplier, note: 'Як у приході' }
    : card
      ? { name: card.name, note: header.taxId && String(card.taxId ?? '') === header.taxId ? `Знайдено за ЄДРПОУ ${header.taxId}` : 'Знайдено в постачальниках' }
      : rec.supplier?.name || header.supplier
        ? { name: rec.supplier?.name || header.supplier, note: rec.supplier ? 'Без картки' : 'Новий — створиться картка' }
        : { name: '', note: 'Виберіть постачальника' }
  const source = rec.source === 'photo' ? `Фото: ${plural(rec.pages?.length || rec.sourceCount || 1, ['сторінка', 'сторінки', 'сторінок'])}` : `Файл «${rec.fileName}»`

  const setParams = (next) => {
    const params = new URLSearchParams(search)
    for (const [k, v] of Object.entries(next)) {
      if (v == null || v === 'all') params.delete(k)
      else params.set(k, String(v))
    }
    setSearch(params, { replace: wide })
  }
  const openRow = (n) => setParams({ row: n })
  const closeRow = () => (wide ? setParams({ row: null }) : navigate(-1))
  const firstDoubt = live.find((l) => l.view.status === 'doubt')

  /** Рішення по рядку; далі — наступний під сумнівом (якщо цей був під сумнівом), інакше — до списку. */
  const decide = (line, decision, edits, { stay = false } = {}) => {
    patchInvoice(rec.docId, (r) => ({
      decisions: decision === undefined ? r.decisions : { ...r.decisions, [line.n]: decision },
      edits: edits ? { ...r.edits, [line.n]: edits } : r.edits,
    }))
    if (stay) return
    const next = line.view.status === 'doubt' ? live.find((l) => l.view.status === 'doubt' && l.n !== line.n) : null
    if (next) setParams({ row: next.n })
    else if (wide) setParams({ row: null })
    else navigate(`${pagePath}${filter !== 'all' ? `?f=${filter}` : ''}`, { replace: true })
  }
  const remove = (line) => {
    const before = rec.decisions?.[line.n]
    decide(line, { kind: 'removed' })
    showNotice({
      title: 'Рядок прибрано',
      text: lineTitle(line, getProductById(line.view.productId)),
      action: { label: 'Повернути', onClick: () => patchInvoice(rec.docId, (r) => ({ decisions: { ...r.decisions, [line.n]: before } })) },
    })
  }

  const apply = async () => {
    setApplying(true)
    try {
      const result = await applyInvoice({ rec, doc, network, store, products, suppliers, docs })
      showNotice({
        title: `Додано в прихід · ${plural(result.added, POSITIONS)}`,
        text: [result.created ? `Нових товарів: ${result.created}` : '', ...result.errors].filter(Boolean).join('. '),
        tone: result.errors.length ? 'error' : 'ok',
      })
      navigate(docPath, { replace: true })
    } catch (err) {
      showNotice({ title: 'Не вдалося додати', text: err?.message || 'Спробуйте ще раз.', tone: 'error' })
      setApplying(false)
    }
  }

  const mainAction =
    counts.doubt > 0 ? (
      // поки є сумнівні — додати не можна: кнопка веде до першого
      <Button type="button" size={wide ? 'xl' : undefined} className="w-full justify-between" onClick={() => openRow(firstDoubt.n)}>
        <span className="flex items-center gap-2">
          <CircleHelp aria-hidden="true" />
          Перевірити ще {counts.doubt}
        </span>
        <ChevronRight aria-hidden="true" />
      </Button>
    ) : (
      <Button type="button" size={wide ? 'xl' : undefined} className="w-full justify-between" disabled={applying || counts.all === 0} onClick={apply}>
        <span className="flex items-center gap-2">
          <PackagePlus aria-hidden="true" />
          Додати в прихід
        </span>
        <span className="tabular-nums">{plural(counts.all, POSITIONS)}</span>
      </Button>
    )

  const summary = (
    <DocSummary
      supplier={supplier}
      number={header.number}
      date={header.date}
      source={source}
      recon={recon}
      onSupplier={() => (docHasSupplier ? showNotice({ title: 'Постачальника вже вибрано в приході', text: 'Змінити його можна в самому приході.' }) : setSupplierOpen(true))}
      onNumber={() => setNumberOpen(true)}
    />
  )
  const pills = (
    <PillRow label="Які рядки">
      {[
        { value: 'all', label: `Усі ${counts.all}` },
        ...(counts.doubt ? [{ value: 'check', label: `Перевірити ${counts.doubt}`, tone: 'warning' }] : []),
        ...(counts.new ? [{ value: 'new', label: `Нові ${counts.new}` }] : []),
        ...(counts.ok ? [{ value: 'ok', label: `Знайдено ${counts.ok}` }] : []),
      ].map((p) => (
        <Pill key={p.value} selected={filter === p.value} tone={p.tone} onClick={() => setParams({ f: p.value, row: wide ? row : null })}>
          {p.label}
        </Pill>
      ))}
    </PillRow>
  )
  const dialogs = (
    <>
      <SupplierDialog
        open={supplierOpen}
        onOpenChange={setSupplierOpen}
        network={network}
        value={{ id: card?.id ?? null, name: supplier.name }}
        onSave={(value) => {
          patchInvoice(rec.docId, { supplier: value })
          setSupplierOpen(false)
        }}
      />
      <NumberDialog
        open={numberOpen}
        onOpenChange={setNumberOpen}
        number={header.number ?? ''}
        date={header.date ?? ''}
        onSave={(value) => {
          patchInvoice(rec.docId, (r) => ({ header: { ...(r.header ?? {}), ...value } }))
          setNumberOpen(false)
        }}
      />
    </>
  )
  const rowProps = { rec, network, store, products, total: live.length, decide, remove }

  /* ПК: таблиця ліворуч, панель праворуч */
  if (wide) {
    return (
      <StoreLayout
        hasPanel
        panel={
          selected ? (
            <RowPanel key={`${selected.n}:${rec.decisions?.[selected.n]?.kind ?? ''}`} line={selected} onBack={closeRow} {...rowProps} />
          ) : (
            <SidePanel open closable={false} title="Накладна" footer={mainAction}>
              {summary}
            </SidePanel>
          )
        }
      >
        <SettingsHeader title={rec.source === 'photo' ? 'Прихід з фото' : 'Прихід з файлу'} text={`${store.name} · ${plural(counts.all, ['рядок', 'рядки', 'рядків'])}`} crumbs={listCrumbs} pin={false} />
        {pills}
        <div className={TABLE_FRAME}>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead data-align="start">Товар</TableHead>
                <TableHead>Кількість</TableHead>
                <TableHead>Ціна</TableHead>
                <TableHead>Сума</TableHead>
                <TableHead>Стан</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {shown.map((l) => {
                const product = l.view.productId ? getProductById(l.view.productId) : null
                return (
                  <TableRow
                    key={l.n}
                    data-state={selected?.n === l.n ? 'selected' : undefined}
                    className="cursor-pointer"
                    tabIndex={0}
                    aria-selected={selected?.n === l.n}
                    onClick={() => openRow(l.n)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault()
                        openRow(l.n)
                      }
                    }}
                  >
                    <TableCell data-align="start" className="w-full max-w-0 min-w-40 whitespace-normal">
                      <span className="flex flex-col gap-0.5">
                        <span className="line-clamp-2 font-medium [overflow-wrap:anywhere]">{lineTitle(l, product)}</span>
                        {l.view.status === 'doubt' ? (
                          <span className="line-clamp-2 text-xs text-gs-amber-fg">{firstReason(l)}</span>
                        ) : (
                          product && l.name && product.name !== l.name && <span className="line-clamp-1 text-xs text-muted-foreground [overflow-wrap:anywhere]">У накладній: {l.name}</span>
                        )}
                      </span>
                    </TableCell>
                    <TableCell className="tabular-nums">{qtyText(l.view.qty)}</TableCell>
                    <TableCell className="tabular-nums">{l.view.price == null ? '—' : formatUah(l.view.price)}</TableCell>
                    <TableCell className="font-medium tabular-nums">{l.view.sum == null ? '—' : formatUah(l.view.sum)}</TableCell>
                    <TableCell>
                      <StatusText status={l.view.status} />
                    </TableCell>
                  </TableRow>
                )
              })}
              {shown.length === 0 && (
                <TableRow>
                  <TableCell colSpan={5} className="py-6 text-muted-foreground">
                    Тут порожньо
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </div>
        {dialogs}
      </StoreLayout>
    )
  }

  /* Телефон: підсторінка рядка */
  if (selected) {
    return (
      <RowPage
        key={`${selected.n}:${rec.decisions?.[selected.n]?.kind ?? ''}`}
        line={selected}
        crumbs={[...crumbs, { label: listCrumbs.at(-1).label, to: pagePath }, { label: `Рядок ${selected.n}` }]}
        {...rowProps}
      />
    )
  }

  /* Телефон: список */
  return (
    <div className="flex w-full flex-col gap-6">
      <SettingsHeader title={rec.source === 'photo' ? 'Прихід з фото' : 'Прихід з файлу'} text={`${store.name} · ${plural(counts.all, ['рядок', 'рядки', 'рядків'])}`} crumbs={listCrumbs} />
      {summary}
      <div className="flex flex-col gap-3">
        {pills}
        {shown.length === 0 ? (
          <p className="px-2 py-6 text-center text-sm text-muted-foreground">Тут порожньо</p>
        ) : (
          <ul aria-label="Рядки накладної" className="flex flex-col gap-3">
            {shown.map((l) => (
              <LineItem key={l.n} line={l} product={l.view.productId ? getProductById(l.view.productId) : null} onOpen={() => openRow(l.n)} />
            ))}
          </ul>
        )}
      </div>
      <BottomBar>{mainAction}</BottomBar>
      {dialogs}
    </div>
  )
}

/** Нижня смуга з головною дією (телефон): над вкладками, 12px від країв. */
function BottomBar({ children }) {
  return (
    <>
      <div className="h-12 shrink-0" aria-hidden="true" />
      <div className="fixed inset-x-0 bottom-[calc(5.375rem+env(safe-area-inset-bottom))] z-20 bg-background px-3 py-3">{children}</div>
    </>
  )
}

/* ───────────── рядок ───────────── */

/** Стан рядка: товар, власник «чужого» штрихкоду, чернетка полів, рішення. Спільне для телефона й панелі ПК. */
function useRow({ rec, line, products, network, store, decide, remove }) {
  const [picking, setPicking] = useState(false)
  const product = line.view.productId ? getProductById(line.view.productId) : null
  const codeOwner = line.match.codeOwnerId ? getProductById(line.match.codeOwnerId) : null
  const isNew = line.view.status === 'new' || (line.view.status === 'doubt' && !product)
  const draft = useRowDraft(line, line.view.fields ?? newFieldsOf(line))
  const commit = () => {
    const edits = draft.values()
    if (isNew) decide(line, { kind: 'new', fields: { ...draft.fields, name: draft.fields.name.trim() || line.name } }, edits)
    else decide(line, { kind: 'product', productId: product.id, addCode: true }, edits)
  }
  const mainLabel = isNew ? 'Готово' : line.view.status === 'doubt' ? 'Так, це він' : 'Готово'
  const body = (wide) => (
    <RowBody
      rec={rec}
      line={line}
      product={product}
      codeOwner={codeOwner}
      draft={draft}
      network={network}
      store={store}
      wide={wide}
      onNew={() => decide(line, { kind: 'new', fields: newFieldsOf(line) }, draft.values(), { stay: true })}
      onOther={() => setPicking(true)}
      onRemove={() => remove(line)}
    />
  )
  const picker = () => (
    <ProductPickDialog
      open={picking}
      onOpenChange={setPicking}
      products={products}
      store={store}
      name={line.name}
      onPick={(p) => {
        setPicking(false)
        decide(line, { kind: 'product', productId: p.id, addCode: true }, draft.values())
      }}
    />
  )
  return { product, isNew, draft, commit, mainLabel, body, picker }
}

function RowPage({ line, crumbs, total, ...props }) {
  const row = useRow({ line, ...props })
  const title = lineTitle(line, row.product)
  return (
    <div className="flex w-full flex-col gap-6">
      <SettingsHeader title={title} text={`Рядок ${line.n} з ${total} · ${STATUS[line.view.status].label.toLowerCase()}`} crumbs={crumbs} />
      {row.body(false)}
      <BottomBar>
        <Button type="button" className="w-full" onClick={row.commit} disabled={row.isNew && !row.draft.fields.name.trim() && !line.name}>
          <Check aria-hidden="true" />
          {row.mainLabel}
        </Button>
      </BottomBar>
      {row.picker()}
    </div>
  )
}

function RowPanel({ line, onBack, total, ...props }) {
  const row = useRow({ line, ...props })
  return (
    <SidePanel
      open
      closable={false}
      onBack={onBack}
      backLabel="До зведення"
      title={`Рядок ${line.n} з ${total}`}
      footer={
        <Button type="button" size="xl" className="w-full" onClick={row.commit}>
          <Check aria-hidden="true" />
          {row.mainLabel}
        </Button>
      }
    >
      {row.body(true)}
      {row.picker()}
    </SidePanel>
  )
}

/* ───────────── постачальник ───────────── */

function SupplierDialog({ open, onOpenChange, network, value, onSave }) {
  const [pick, setPick] = useState(value)
  return (
    <Dialog
      open={open}
      onOpenChange={(v) => {
        if (v) setPick(value)
        onOpenChange(v)
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Постачальник</DialogTitle>
        </DialogHeader>
        <FormBox plain>
          <FieldRow id="inv-supplier" label="Постачальник" hint="Запишеться в прихід">
            {(p) => <SupplierField id={p.id} network={network} value={pick} onChange={setPick} />}
          </FieldRow>
        </FormBox>
        <DialogFooter>
          <Button type="button" variant="secondary" onClick={() => onOpenChange(false)}>
            Скасувати
          </Button>
          <Button type="button" disabled={!pick?.name} onClick={() => onSave(pick)}>
            Зберегти
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
