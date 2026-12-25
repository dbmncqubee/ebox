---
name: no-hidden-buttons
description: Owner rejects hiding page actions in a «⋯» menu — toolbar buttons stay visible (2026-12-12)
metadata:
  node_type: memory
  type: feedback
  originSessionId: ada149a4-dc2c-4200-92a6-6078f54c0192
  modified: 2026-12-11T22:11:54.305Z
---

Owner 2026-12-12, after seeing «⋯» on Облік, Товари, Покупці and the cart header: «мне не нравится что кнопки скрыты в кнопку ... сделай без них». Reverted; all actions stay visible buttons. Matches his 2026-11-17 decision «документи — кнопками на виду, а не меню» in stock-page.

**Why:** he wants every action visible at a glance, not one click deeper.
**How to apply:** new documents (Переоцінка, Повернення постачальнику) get their own visible buttons in the Облік toolbar; don't propose «⋯» overflow for page toolbars or the cart. The settings-page «⋯» for rare destructive actions (винести, видалити) from CLAUDE.md rule 5 is a separate, existing rule. Related: [[buttons-no-rest-background]].

Later same day: a labeled dropdown («Новий документ ▾», «Дії ▾») was also tried on Облік, Каса, Товари — owner: «Оставь как было». Keep toolbars exactly as they are; new documents get their own visible buttons.

**Exception, his own idea 2026-12-16:** on «Облік» all document types go under ONE labelled accent button «Створити документ ⌄» right of search (phone: «+»): «1 кнопку создать документ с правой стороны от поля поиска … выпадающий список со всеми функциями вместо того чтобы так все было». This overrides the 2026-11-17 / 12-12 «buttons visible» decision for Облік only; Каса, Товари, Покупці stay with visible buttons.
