/**
 * Ширина смуги прокрутки на цьому пристрої → CSS-змінна --scrollbar на <html> (0px — телефон, планшет і Mac, де смуга поверх
 * вмісту; 10px — Windows з мишкою, index.css ::-webkit-scrollbar). Вікна резервують під смугу місце (scrollbar-gutter) і
 * віднімають його від правого поля: від краю вікна до поля — 12px з обох боків, прокручується вміст чи ні
 * (власник 2026-12-09: «испарвь отступы в таких елементах!»).
 * Міряємо саме те, що резервує вікно (overflow-y: auto + scrollbar-gutter: stable), а не смугу overflow: scroll: Safari на
 * iPhone давав 10px для overflow: scroll, а місця у вікні не резервував — праве поле ставало 2px (вікно сканера, 2026-12-10).
 */
export function measureScrollbar() {
  if (typeof document === 'undefined') return
  const probe = document.createElement('div')
  probe.style.cssText = 'position:absolute;top:-9999px;width:100px;height:100px;overflow-y:auto;scrollbar-gutter:stable;visibility:hidden'
  document.body.appendChild(probe)
  const width = Math.max(0, probe.offsetWidth - probe.clientWidth)
  probe.remove()
  document.documentElement.style.setProperty('--scrollbar', `${width}px`)
}
