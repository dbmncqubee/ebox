---
name: keep-color-themes
description: EBox palette — neutral greys «Індиго» + «Бриз» gradient accent (sky → blue) since 2026-12-06; icon = «pet» face since 2026-12-09; only the owner changes palettes
metadata:
  node_type: memory
  type: feedback
  originSessionId: ada149a4-dc2c-4200-92a6-6078f54c0192
  modified: 2026-12-06T21:13:19.063Z
---

Don't change EBox's colours (the `--gs-*` light and dark palettes in src/index.css, the app icon) on your own; mockups use the current colours unless the owner asks for palette options.

**Current palette:**
- Greys «Індиго» (2026-12-04): light #fafafa + white cards, dark #09090b + #131316.
- Accent «Бриз» (2026-12-06), a light gradient instead of a flat colour:
  - #3a8dff → #2457e6 in light, #5aa9ff → #3b6cff in dark (`--gs-accent-grad`);
  - used on the accent button, selected nav item and pill, badges, switches and checkboxes.
- Icon: the «pet» since 2026-12-09 (owner: «оставь обязательно этого чувачка, будет как питомец программы»; chose variant A «як у відео» over enlarged-face B/C) — #4cc3ff → #2b63f0 square, two white eyes with dark #0b1a3a pupils, white smile. Same everywhere: site, favicon, emails (mail-icon.png), Windows exe, taskbar, tray, installer and splash. Before: a white «E».

**History:**
- cream/lime (2026-12-03);
- indigo #4f5bd5 / #8189ff (2026-12-04);
- «Бриз», chosen on 2026-12-06 from 4 gradient options («Бриз», «Лагуна», «Корал», «Фуксія»). The owner's words: «иконка программы и акцентный цвет… легкий градиент а не монотонный цвет… везде абсолютно».
- 2026-12-02: «цветовые темы не меняй!» after an unasked palette shift.

**Why:** palette changes are the owner's call. They reject unasked colour shifts but do order full restyles.

**How to apply:**
- A redesign changes layout, type, rows and buttons only, unless the owner explicitly asks for new colours.
- An icon change needs a new Windows release: [[desktop-release-only-shell]].

Related: [[mockups-pc-and-mobile]], [[tables-card-look]].
