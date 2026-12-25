---
name: product-scope-stock-and-selling
description: "EBox scope is inventory accounting + selling only; no ДПС form filing, no accountant reports/exports"
metadata:
  node_type: memory
  type: project
  originSessionId: ada149a4-dc2c-4200-92a6-6078f54c0192
  modified: 2026-12-06T20:29:44.862Z
---

EBox's essence: let the user keep stock records (товари, облік, залишки) and sell (каса, чеки). Owner 2026-12-06 rejected and ordered removed from code and docs everywhere: filing ДПС forms from EBox (1-ПРРО, 5-ПРРО, 20-ОПП), accountant reports (книга доходів ФОП, декларації, ліміт ФОП, export to M.E.Doc / BAS). Earlier also removed: «Звіти», «Фінанси», «Зарплата», bank statements.

**Why:** «у нас суть другая дать пользователю вести учет товара + торговать а не создавать и все сразу».

**How to apply:** never propose or build these features (even in competitor plans, see [[goal-beat-competitors]]). Reading cashiers/registers from ДПС and fiscal receipts stays — that serves selling. Importing 1С/BAS column names for product migration is fine (it's import, not accounting export).
