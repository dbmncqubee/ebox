# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

(The same React interface also runs inside a Windows desktop shell built with Electron. It is still a web design language, not a native one.)

## Users

- **Owner of a small retail business** — a ФОП or a small company in Ukraine with one shop, several shops and warehouses, or a network. They set up products, stores, cash registers (ПРРО), staff and rules, and watch stock and receipts.
- **Seller / cashier** — sells at the register from a PC, laptop or phone, often fast and with a queue. They scan barcodes, take cash or card, print receipts and handle returns.
- **Storekeeper / trusted staff** — receives goods, moves stock between points, counts inventory. Their access is limited by per-store rules.

## Product Purpose

EBox lets a shop keep its inventory and sell: products, stock in every store and warehouse, receipts, transfers and inventory counts, plus a fiscal cash register (ПРРО) working through the ДПС fiscal server.

Success means the owner sets up in minutes and the seller sells without thinking. Stock is always right across all points.

## Positioning

EBox is one program for both the register and the warehouse. Checkbox is a register with almost no stock accounting. 1С/BAS is heavy and dated. TorgSoft is desktop-bound.

EBox is meant to clearly outclass all three («чтобы они даже рядом не стояли») on:
- speed;
- zero setup;
- easy migration from them (Excel import understands their column names);
- the same interface on PC, phone and the Windows app.

## Operating Context

- Ukrainian retail.
- The interface is in Ukrainian.
- The register runs on PC, laptop and phone, plus the Windows app.
- Hardware: barcode scanners, label and receipt printers, A4 documents (invoices, inventory) and card terminals.
- An internet connection is required. «Offline» means only the ДПС offline mode, when the fiscal server does not answer.
- The КЕП key lives only on the EBox server and is never returned to devices.

## Capabilities and Constraints

**In scope:**
- products and groups with photos and labels;
- stock per point; receipts, transfers, write-offs, inventory;
- cash shifts and fiscal receipts (ДПС), returns, e-receipts;
- customers, bonuses, discounts, promotions;
- suppliers and payments to them;
- staff with per-store roles and work hours;
- action journal, archive, Excel import and export of products and customers.

**Out of scope (owner decision, 2026-12-06):**
- filing ДПС forms (1-ПРРО, 5-ПРРО, 20-ОПП);
- accountant reports: income book, declarations, ФОП limit, export to M.E.Doc / BAS;
- finance, payroll, bank statements.

**Fixed product rules:**
- Login sessions never expire; only the user logs out.
- Staff hours follow the store's hours unless the person has their own hours for that store.

## Brand Commitments

- **Name:** EBox. **Domain:** ebox.org.ua.
- **Voice:** plain Ukrainian, short and concrete, no jargon. Owner decisions are quoted in code comments.
- **Palette:** owner-only, never changed unasked. Neutral greys («Індиго») with the «Бриз» accent (2026-12-06):
  - light: #fafafa page with white cards;
  - dark: #09090b page with #131316 cards;
  - accent: a light gradient, sky → blue: #3a8dff → #2457e6 in light, #5aa9ff → #3b6cff in dark (`--gs-accent-grad`), white text on it;
  - app icon: the «pet» (since 2026-12-09) — #4cc3ff → #2b63f0 rounded square with two white eyes, dark pupils and a white smile, the same everywhere (site, favicon, emails, Windows app, tray, installer).
- **Settings layout:** follows the Claude desktop Settings window (rows with label left, control right).

## Evidence on Hand

- The product was tested in a real shop (owner's test register «Форсаж»; its data is private and must not be shown).
- Production was wiped to zero on 2026-12-04. There are no public customers, testimonials, press or metrics yet.
- Do not invent customers, numbers, testimonials or prices.
- The offer and privacy policy are at `#/terms` and `#/privacy`. Seller requisites are still to be filled in by the owner.

## Product Principles

1. **Stock and selling first:** every feature must make keeping stock or selling faster. Anything else is out.
2. **Zero setup:** a shop should be selling within minutes of registering.
3. **One interface everywhere:** PC, phone and the Windows app look and behave the same.
4. **Fewer, calmer controls:** one control height (40px), buttons quiet until hover, rows instead of stacked forms.
5. **Legal and trusted:** fiscal data must match the ДПС protocol exactly.
