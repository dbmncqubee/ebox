---
name: whats-new-feed
description: "«Що нового» — one shared update feed (variant A page), add an entry to src/lib/whats-new.js with every user-visible deploy"
metadata:
  node_type: memory
  type: project
  originSessionId: f857e8e1-1e96-47f8-a1e1-bfad4733252c
  modified: 2026-12-12T01:08:34.070Z
---

Owner 2026-12-12 chose variant A for update descriptions: one page «Що нового» (/#/whats-new) for site, phone and Windows app; each entry tagged «Усюди» / «Програма для Windows» / «Сайт» / «Телефон» — a feature shipped everywhere is described once. Page is full width (StoreLayout), each day a card, 12px everywhere, no lines. Entry point (owner 2026-12-12, variant C, replaced the profile-menu item he disliked): a row «Що нового в EBox» ALWAYS first in «Сповіщення», even when there are other notifications; ONE row, never duplicated; while unseen it just lights a blue dot (no «Нове» tag; same dot on the bell, and on phone on the «Сповіщення» row and the «Ще» tab) until the page is opened on that device (localStorage), then the row stays without blue. «Нове» tag only on day cards inside the page. Phone has NO separate «Що нового» row in «Ще» (owner 2026-12-12: «на телефоне удали новое все также в уведомлениях») — only via «Сповіщення», same as PC.

**Why:** owner asked for update notes for Windows, site and phone with shared vs separate features; rejected popup (B) and settings-tab+strip (C).

**How to apply:** with each deploy that people would notice, add an entry at the top of WHATS_NEW in src/lib/whats-new.js (unique stable id, short human text, no tech fixes). Windows-only entries for installer releases. Related: [[desktop-release-only-shell]], [[new-features-variant-a]].
