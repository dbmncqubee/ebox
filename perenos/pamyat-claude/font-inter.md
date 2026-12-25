---
name: font-inter
description: EBox uses Inter everywhere (like Resend) — app, site, Windows shell pages, emails; the 12px radius part is replaced by round-controls-wish
metadata:
  type: project
---

(Radius part replaced 2026-12-16: everything is 20px round now, see [[round-controls-wish]].)

Owner 2026-12-09 first asked for JetBrains Mono, then the same night switched to Inter: «такой шрифт везде использовать как тут» (Resend dashboard). Replaces Jost (2026-12-03). Same message: panels/cards/windows must have the same corner radius as buttons — all 12px (`--radius-xl/2xl/card/window` in src/index.css).

**Why:** owner's taste; it is the product's typeface now, like the palette ([[keep-color-themes]]).
**How to apply:** never swap the font or enlarge container radii on your own; print templates (receipts, A4, labels) keep their own fonts. Emails load Inter from ebox.org.ua/fonts, but Gmail ignores web fonts and shows a system fallback.
