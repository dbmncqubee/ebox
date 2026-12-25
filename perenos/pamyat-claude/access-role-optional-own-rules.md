---
name: access-role-optional-own-rules
description: "Staff access (2026-12-20, live) — role per point optional, own rules on top, separate rule for almost every action; «Графік» rule; server sends only what rules allow"
metadata:
  node_type: memory
  type: project
  originSessionId: d18e9f99-3249-4f79-aeb4-92f4164f96c6
  modified: 2026-12-20T10:01:27.242Z
---

Owner 2026-12-20 chose variant Б-1 with an optional role: «роль и правила или только правила … роль не обязательная», then «почти каждое [действие] включать и отключать». Live on ebox.org.ua 2026-12-20.

- «Працівники» → person → point (role select, first option «Без ролі — лише свої правила») → section with switches; own differences shown blue «своє», «Як у ролі» resets. No «Доступ» dialog anymore.
- Role is stored per point; changing a role changes everyone with it, their own rules stay; a deleted role leaves people their rules.
- Separate rules added: price change/repricing, Excel export, others' refunds, cash in/out, X-report, deferred carts, delete customers, supplier return. Old records upgraded (RULES_REV 3) so nobody lost anything.
- Phone: panel path small font one line like site breadcrumbs.
- Same day (live, owner «Да, делай» → «Выкладывай»): network rule «Графік» — edits others' schedules/shift templates, answers day-off and swap requests like the owner (not own, not owner's schedule). purchasePrice only by its own rule (RULES_REV 4 gave it to existing receipt/writeoff/inventory/transfer people); «Облік»-only viewers get others' shifts without money; customer list not sent for refund-only; supplier cards only for receipt/supplierReturn/«Постачальники».

**Why:** owner wants fine-grained control without creating a role for each tweak.
**How to apply:** new actions get their own rule in src/lib/rules.js (+ SPLIT migration if carved from an existing rule) and a server check. Related: [[network-access-rule]].
