---
name: staff-hours-per-store
description: EBox staff work hours — no network-wide staff schedule; a person follows their store's hours unless given their own per store
metadata:
  type: project
---

Since 2026-12-04 EBox has no network-wide staff schedule (`network.staffHours`) and no «Без обмежень» option. A staff member works by the hours of each store/warehouse they work in; if different, the owner sets their own schedule per store in «Працівники» → «Що бачить і може» → «Робочий час» (`staffAccess[id].hoursAt[placeId]`).

**Why:** the owner called the network-wide «Як у точок / Окремий графік» switch pointless: «всегда как у сети если в настройках у пользователя вручную не указать… настраивается на каждом магазине отдельно».

**How to apply:** don't reintroduce a common staff schedule; any hours UI for people is per store. Network hours are labelled «Робочий час мережі».
