---
name: terminal-only-fiscal
description: Card amount goes to the bank terminal only for fiscal receipts; non-fiscal card payment is a placeholder (confirmed again 2026-12-10)
metadata:
  node_type: memory
  type: feedback
  originSessionId: ada149a4-dc2c-4200-92a6-6078f54c0192
  modified: 2026-12-10T11:14:44.045Z
---

The amount is sent to the bank terminal (PC or phone via the cash PC) only when the receipt is fiscal. A non-fiscal receipt paid «Карткою» is a placeholder with no terminal request (owner 2026-12-05: «оплата на терминал только когда чек фискальный! если нет то как заглушка»). Asked again on 2026-12-10, after «запрос не уходит» from the phone, the owner answered «Нет, как сейчас».

**Why:** the owner chose it twice; non-fiscal sales are tests or stand-ins.

**How to apply:** when the terminal "gets no request", first check whether the receipt is fiscal. «Фіскалізувати чек» is stored per device (localStorage `ebox.fiscalize`), and the kasa may have its terminal unbound. Don't propose sending non-fiscal amounts to the terminal again.
