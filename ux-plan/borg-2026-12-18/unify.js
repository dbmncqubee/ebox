/*
 * Єдиний стиль макета — ті самі правила, що в програмі (origin/master, 2026-12-18), застосовуються до КОЖНОГО екрана після побудови:
 *  - вікно — лише одна з трьох ширин (448 / 768 / 1024), під назвою немає підзаголовка;
 *  - права панель документа — 384px, назва «Видаткова накладна ВН-12 · чернетка» без плашки й без «⋯";
 *    угорі центральної колонки — рядок «‹ назва · кому · чернетку збережено · 🗑», як у програмі;
 *  - підсумок документа — «Позицій · кількість» і «На суму», головна кнопка без стрілки;
 *  - поле без назви над ним («Оплатити до …») — отримує назву, пояснення — під полем;
 *  - документ на телефоні — шторка майже на весь екран з ручкою і ×.
 */
function unify() {
  const B = document.body
  const phone = B.classList.contains('phone')
  const $$ = (s, r = B) => [...r.querySelectorAll(s)]
  const DOC = /^(Видаткова|Повернення|Замовлення|Прихід)/

  // вікна: лише три ширини
  $$('.dlg').forEach((d) => {
    const w = parseInt(d.style.width, 10) || 448
    d.style.width = (w <= 640 ? 448 : w <= 900 ? 768 : 1024) + 'px'
  })

  // назви документів: стан — словом після назви, без плашки; «⋯» прибрано
  const docs = []
  $$('h2').forEach((h) => {
    const row = h.parentElement
    h.removeAttribute('style')
    if (!DOC.test(h.textContent)) return
    const chip = row.querySelector(':scope > .chip')
    let state = ''
    if (chip && /Чернетка|Резерв/.test(chip.textContent)) {
      state = chip.textContent.trim().toLowerCase()
      chip.remove()
    }
    $$('svg[data-i="ellipsis"]', row).forEach((s) => {
      const b = s.closest('.btn')
      const wrap = b.parentElement
      b.remove()
      if (wrap !== row && !wrap.children.length) wrap.remove()
    })
    if (state) h.insertAdjacentHTML('beforeend', `<span class="muted" style="font-weight:500"> · ${state}</span>`)
    const full = h.firstChild.textContent.trim()
    // у панелі назва коротка, в один рядок (у програмі — «Видаткова · чернетка»); повна — угорі сторінки
    if (h.closest('.panel')) h.firstChild.textContent = full.replace('Видаткова накладна', 'Видаткова').replace(/Замовлення (покупця|постачальнику)/, 'Замовлення')
    docs.push({ h, row, state, full })
  })

  // головні кнопки — без стрілки в кінці
  $$('.btn svg[data-i="arrow-right"]').forEach((s) => s.remove())

  // поле «Оплатити до …» без назви — назва над полем, «через N днів» — під ним
  $$('.field').forEach((f) => {
    const txt = [...f.childNodes].find((n) => n.nodeType === 3 && /Оплатити до /.test(n.textContent))
    if (!txt || f.previousElementSibling?.classList.contains('lbl')) return
    const end = f.querySelector('.end')
    const hint = end ? end.textContent.trim() : ''
    txt.textContent = txt.textContent.replace('Оплатити до ', '')
    if (end) end.innerHTML = I('chevron-down', 14)
    const box = document.createElement('div')
    f.replaceWith(box)
    box.innerHTML = '<span class="lbl">Оплатити до</span>'
    box.appendChild(f)
    if (hint) box.insertAdjacentHTML('beforeend', `<div class="hint">${hint[0].toUpperCase() + hint.slice(1)}</div>`)
  })

  // підсумок документа: «Позицій · кількість» і «На суму»
  $$('.big').forEach((b) => {
    const k = b.querySelector('.k')
    if (!k) return
    const m = k.textContent.match(/^Разом(?:\s*·\s*(\d+)\s*од\.?)?$/)
    if (!m) return
    k.textContent = 'На суму'
    if (m[1]) {
      const box = b.closest('.panel, .psheet, .stick, body')
      const n = $$('.hi', box).filter((x) => x.querySelector('.field.num')).length
      b.insertAdjacentHTML('beforebegin', `<div class="row"><span class="k">Позицій · кількість</span><span class="b num">${n ? n + ' · ' : ''}${m[1]}</span></div>`)
    }
  })

  if (!phone) {
    // ПК: права панель — 384px, як у програмі
    $$('.panel').forEach((p) => {
      p.style.width = ''
      p.style.gap = ''
    })
    // угорі центральної колонки — що за документ і чи збережено
    const panelDoc = docs.find((d) => d.h.closest('.panel'))
    const main = B.querySelector('main.main')
    if (panelDoc && main && main.children.length) {
      const panel = panelDoc.h.closest('.panel')
      const who = panel.querySelector('.field .b')?.textContent.trim() ?? ''
      const title = panelDoc.full
      const saved = panelDoc.state === 'чернетка' ? 'чернетку збережено' : panelDoc.state ? 'збережено' : 'проведено'
      main.insertAdjacentHTML(
        'afterbegin',
        `<div class="bar docbar"><div class="btn icon">${I('chevron-left', 18)}</div><div style="min-width:0"><div class="b" style="font-size:16px;line-height:1.2">${title}</div><div class="muted small" style="margin-top:2px">${[who, saved].filter(Boolean).join(' · ')}</div></div>${panelDoc.state === 'чернетка' ? `<div class="btn icon" style="margin-left:auto">${I('trash-2', 17)}</div>` : ''}</div>`
      )
    }
  } else {
    // телефон: картка покупця — шторка з тим самим відступом угорі, що й усі (48px)
    $$('.sheet').forEach((s) => {
      if (s.style.top) s.style.top = '48px'
    })
    // документ на телефоні — шторка майже на весь екран: ручка, назва, ×
    const pdoc = docs.find((d) => d.h.closest('.pbody') && !d.h.closest('.sheet'))
    if (pdoc && !B.querySelector('.tabbar')) {
      const keep = $$(':scope > .sheet-dim, :scope > .sheet, :scope > .dwrap')
      const ps = document.createElement('div')
      ps.className = 'psheet'
      ;[...B.children].filter((c) => !keep.includes(c)).forEach((c) => ps.appendChild(c))
      ps.insertAdjacentHTML('afterbegin', '<div class="grab" style="margin:8px auto 0"></div>')
      B.prepend(ps)
      B.insertAdjacentHTML('afterbegin', '<div class="pageback"></div>')
      pdoc.row.style.minHeight = '40px'
      if (!pdoc.row.querySelector('svg[data-i="x"]')) pdoc.row.insertAdjacentHTML('beforeend', `<div class="btn icon x" style="margin-left:auto">${I('x', 18)}</div>`)
    }
  }
}
