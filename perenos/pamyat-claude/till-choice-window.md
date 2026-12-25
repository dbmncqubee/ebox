---
name: till-choice-window
description: "Stores are chosen in the network menu; the till is changed from the shift button on «Каса» (full page on PC, bottom sheet on phone), 2026-12-16"
metadata:
  node_type: memory
  type: feedback
  originSessionId: 1598608a-4478-4daf-8570-19d2c4307c62
  modified: 2026-12-16T07:00:30.800Z
---

Owner's word on stores, 2026-12-16: «выбор магазина верни как был в сетях сперва сеть а там магазины! а для выбора кассы только кассы без подписи точки».

- Store: network menu on PC, «Ще» → «Моє робоче місце» on the phone. Goods and Облік then open on that store («в товарх и приходах будет сразу наш магазин выбранный»).
- Till: changed from the shift button on the «Каса» page, not by clicking «Каса» in the menu (he picked this 2026-12-16: «для смены касы нужна именно кнопка … а не при нажатие на кнопку кассы»). More than one till and shift closed: dropdown «Відкрити зміну» / «Змінити касу»; shift open: «Змінити касу» in its menu. PC = full page like at the start of work («не в окне а как полноценное окно»), no «Скасувати» there («какой смысл?»), phone = bottom sheet («красивое окно с низу»). Only tills of the current store, nothing with one till. Exception, live 2026-12-16 (d9d456f): when the till cannot sell (e.g. not connected to ДПС), «Змінити касу» is always in the centre of the cart; if the store has one till or none works, the list also has tills of his other stores, named «Центр · Каса 1» («нужна просто кнопка смена кассы ибо выйти нельзя с этой кассы»). Start of work and after closing a shift still ask.
- Чеки and Облік: do not add any new store picker there («не добавляй выбор»).
- Terminal button holds only the terminal and the connection check.
- A cashier may return any receipt of the network by its number, even one not in their history.

**Why:** he tried tills nested under stores (mockup and local build) and rejected it once he saw that stores had left the network menu.
**How to apply:** do not merge the store and till choices again. Related: [[no-hidden-buttons]], [[mockups-pc-and-mobile]].
