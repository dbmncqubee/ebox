---
name: same-everywhere-2026-12-18
description: "Owner's picks for making the design identical everywhere (2026-12-18): 1Б windows as bottom sheets, 2Б pages without title, 3А phone card rows, 4А same choice = same tiles/words"
metadata:
  node_type: memory
  type: project
  originSessionId: f3c70877-c633-4115-aa93-882cc6f4b609
  modified: 2026-12-18T16:18:46.037Z
---

On 2026-12-18 the owner said «каждая страница елементы расположенны по разному что тоже мне очень не нравится». He chose «Б, Б, А, А» from four variant boards, saved in `ux-plan/odnakovo-2026-12-18/`.

1. **Б — windows on the phone are bottom sheets**, with a handle on top and height fitting the content. This covers forms, panels and «Видалити …?» confirmations. On PC windows stay centred, in three widths: narrow, wide, large.
2. **Б — list pages have no visible title.** Top row: store picker, search, then buttons on the right. Filter pills go below. Applies to «Товари», «Покупці», «Працівники», «Чеки», «Облік», «Постачальники» and «Журнал». The section is shown only by the left-menu highlight.
3. **А — phone lists are card rows**, like «Товари»: icon or initials, name, grey second line, main number on the right, no table header.
4. **А — the same choice uses the same control and the same words everywhere.** Choices with an explanation are tiles (ChoiceCards). Short choices without an explanation are pills.

**Why:** the owner wants every page and window to look and behave the same. It does not matter which variant was picked, only that it is used everywhere.

**How to apply:** new pages and windows follow these four rules. Don't reintroduce visible titles on list pages or centred cards on the phone.

On the evening of 2026-12-18 he repeated it, this time about mockups too: «абсолютно весь дизайн сайта должен быть единный … каждый угол … отступы размеры … в панелях или нет». Mockups must therefore copy the real components from origin/master, not invent their own:
- every gap is 12px;
- windows come in three widths with no subtitle;
- the document panel is 384px, titled «Видаткова · чернетка» with no ⋯;
- the top of the centre column is «‹ назва · стан · 🗑»;
- hints use one alert style.

The borg mockups enforce this through `ux-plan/borg-2026-12-18/unify.js`.

Related: [[mockups-pc-and-mobile]], [[layout-card-grid]].
