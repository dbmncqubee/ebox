---
name: counterparties-variant-a
description: Контрагенти = variant A (one field to add, one «Баланс», card rows → panel sub-pages); sale doc is «Відвантаження» on screen, «Видаткова накладна» on paper (2026-12-20)
metadata:
  type: project
---

Owner 2026-12-20: «сделай А и отгрузка» (from mockups А «Одне поле» / Б «Умови кнопками» / В «Сам із документів», and names «Продаж оптом» / «Відвантаження» / «Продаж покупцю»).

- Add counterparty = one field «ЄДРПОУ, РНОКПП або назва»; also addable from the buyer field of a sale document.
- List: one «Баланс» column («нам …» green / «ми …» red), roles «Постачальник / Покупець» derived from documents.
- Card: rows «Ціни · У борг · Контакти · Реквізити», each opens a sub-page inside the panel with a path «Фірма › Розділ».
- The sale document is called «Відвантаження» everywhere on screen; the printout stays «Видаткова накладна» (numbers ВН-…).

ЄДР auto-fill is NOT done: the open dataset on data.gov.ua is closed (Access denied), Opendatabot needs a paid key — the owner's decision.

**Why:** the old 13-field window was inconvenient («не совсем удобно это все делать и настраивать»), and «Видаткова накладна» is an accountant's word.

**How to apply:** don't bring back the big add window or two debt columns; new texts say «відвантаження», not «накладна», except on the printout. Related: [[new-features-variant-a]], [[summary-pages-breadcrumbs]].
