---
name: store-own-products
description: "«Товари» of a chosen store/warehouse, and the till, list only that store's goods; whole catalogue only in «Уся мережа» (2026-12-16)"
metadata:
  type: project
---

Since 2026-12-16 (534d9fb) «Товари» with a concrete store chosen shows only goods of that store: added or imported there, with stock now or before, or with a minimum set. The whole catalogue is only in «Уся мережа».

**Why:** owner: «когда мы выбираем конкретный магазин или сеть нужно отображать товар именно выбора а не всегда весь».

**How to apply:** new lists tied to a chosen store must follow the same rule. Goods added earlier with zero quantity have no known store; the owner assigns them with «Додати сюди». There is no way yet to remove goods from a store. The till follows the same rule since a77b961 (live 2026-12-16): it lists and sells only its store's goods and says where another store's goods are; owner: «от выбранной кассы зависит отображение товара в выбранной кассе и продажа». In a network with exactly one store, goods without a store count as its own. Related: [[product-variants-b]].

2026-12-16, same direction for «Чеки» and «Облік»: owner: «в чеках и учёте удали выбор магазина, только тот, в котором мы сейчас находимся». No store picker there once a workplace is chosen; a warehouse's «Облік» opens from its page in «Магазини й склади»; links (notifications, reports) may open another point with a «До «…»» way back. «Товари» keeps its picker (he did not ask to remove it).
