import { ArrowDown, ArrowRight, FileArchive, FileSpreadsheet, Folder, Image as ImageIcon } from 'lucide-react'

import { cn } from '@/lib/utils'

/**
 * Як скласти архів .zip з таблицею й фото — наочно, у вікні шаблону (власник 2026-12-09: «в шаблон именно визуально нужно
 * показать как должен состоять архив чтобы он с фотками был чтобы они загрузились а в примеру четко указать имена файлов и пути»;
 * з варіантів вибрав «Б»: рядок таблиці зі стовпцем «Фото» ↔ ті самі файли в папці архіву).
 * archive — lib/products-excel productsTemplate().archive:
 *   { zip, table, folder, sample: { code, name, photos }, files: [{ name, row, note }], rules: [текст] } — точні імена й шляхи,
 *   як їх шукає завантаження (таблиця — будь-де в архіві; фото — за шляхом у стовпці «Фото» або за назвою файлу = штрихкод / артикул).
 */
export function TemplateArchive({ archive }) {
  if (!archive) return null
  const [first] = archive.files
  const sample = archive.sample
  return (
    <section aria-label="Таблиця з фото — архів .zip" className="flex flex-col gap-3">
      <h3 className="text-base font-semibold">Таблиця з фото — архів .zip</h3>
      <div className="grid grid-cols-1 items-center gap-3 lg:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]">
        <div className="flex min-w-0 flex-col gap-3">
          <span className="flex items-center gap-2 text-sm font-medium">
            <FileSpreadsheet aria-hidden="true" className="size-4 text-gs-900" />
            {archive.table}
          </span>
          {/* таблиця «Чиста»: без рамки, лінія під шапкою, по центру */}
          <div className="overflow-x-auto">
            <table className="w-full border-separate border-spacing-0 text-sm">
              <thead>
                <tr>
                  {/* на телефоні «Назва» прихована — щоб шляхи до фото було видно повністю, без прокрутки вбік */}
                  {['Штрихкод', 'Назва', 'Фото'].map((h) => (
                    <th key={h} scope="col" className={cn('h-10 border-b border-gs-line px-3 text-center first:ps-0 last:pe-0 font-medium whitespace-nowrap text-muted-foreground', h === 'Назва' && 'max-sm:hidden')}>
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td className="h-10 px-3 ps-0 text-center whitespace-nowrap tabular-nums">{sample.code}</td>
                  <td className="h-10 px-3 text-center whitespace-nowrap max-sm:hidden">{sample.name}</td>
                  <td className="px-3 py-2 pe-0 text-center font-medium text-gs-accent-ink">
                    {/* кожен шлях — з нового рядка, щоб було видно повністю */}
                    {sample.photos.split(/;\s*/).map((path) => (
                      <span key={path} className="block whitespace-nowrap">
                        {path}
                      </span>
                    ))}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
        <span className="flex justify-center text-gs-900" aria-hidden="true">
          <ArrowRight className="size-5 max-lg:hidden" />
          <ArrowDown className="size-5 lg:hidden" />
        </span>
        <div className="min-w-0">
          <ArchiveTree archive={archive} highlight={first.row} />
        </div>
      </div>
      <ul className="flex flex-col gap-3 text-sm text-muted-foreground">
        {archive.rules.map((rule) => (
          <li key={rule} className="flex gap-2">
            <span aria-hidden="true" className="mt-2 size-1.5 shrink-0 rounded-full bg-gs-900" />
            <span>{rule}</span>
          </li>
        ))}
      </ul>
    </section>
  )
}

/** Рядок дерева: значок · назва; depth — відступ (лінії «├ / └» — суцільні). */
function TreeRow({ icon: Icon, name, depth = 0, last = false, accent = false }) {
  return (
    <li className={cn('relative flex h-10 min-w-0 items-center gap-2', depth > 0 && 'ps-7')}>
      {depth > 0 && (
        <span aria-hidden="true" className={cn('absolute top-0 left-3 w-3 border-s border-gs-line', last ? 'h-5' : 'h-10')}>
          <span className="absolute top-5 left-0 w-3 border-t border-gs-line" />
        </span>
      )}
      <Icon aria-hidden="true" className={cn('size-4 shrink-0', accent ? 'text-gs-accent-ink' : 'text-gs-900')} />
      <span className={cn('min-w-0 truncate text-sm font-medium', accent && 'text-gs-accent-ink')}>{name}</span>
    </li>
  )
}

/** Дерево архіву: товари.zip → товари.xlsx, фото/ → файли; фото рядка highlight — тим самим кольором, що й шляхи в таблиці. */
function ArchiveTree({ archive, highlight }) {
  return (
    <ul className="flex min-w-0 flex-col" aria-label={`Що всередині ${archive.zip}`}>
      <TreeRow icon={FileArchive} name={archive.zip} accent />
      <li>
        <ul className="relative flex flex-col">
          <TreeRow icon={FileSpreadsheet} name={archive.table} depth={1} />
          <TreeRow icon={Folder} name={`${archive.folder}/`} depth={1} last />
          <li className="ps-7">
            <ul className="flex flex-col">
              {archive.files.map((f, i) => (
                <TreeRow key={f.name} icon={ImageIcon} name={f.name} depth={1} last={i === archive.files.length - 1} accent={f.row === highlight} />
              ))}
            </ul>
          </li>
        </ul>
      </li>
    </ul>
  )
}
