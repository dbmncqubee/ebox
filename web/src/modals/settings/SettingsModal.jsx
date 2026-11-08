/* global __BUILD__ */  // час збірки — підставляє Vite (vite.config.js → define)
// Налаштування — одне вікно на все (як у Discord): ліворуч картка користувача, пошук і розділи, праворуч вміст розділу.
// Відкрити: openModal("settings") або openModal("settings", { section: "billing", sub: "stores" }) —
// sub прокручує одразу до блоку <Section sub="stores">.
// Розділи: обліковий запис, пароль і пристрої, ключ КЕП, підписка — для того, хто увійшов;
// тема — завжди; система й «Про програму» — лише в програмі для ПК.
import { useEffect, useRef, useState } from "react";
import { useSite } from "../../lib/site.js";
import { api } from "../../lib/api.js";
import { t } from "../../lib/i18n.js";
import { desk, deskOS, isDesktop } from "../../lib/desktop.js";
import { applyTheme, useApp } from "../../app/state.jsx";
import { Avatar, Brand, Modal, PrefGroup, PrefRow, PrefSwitch, Segmented, Select, SideNav, Spinner, revealSub } from "../../ui/index.js";
import { SETTINGS_HITS, toHits } from "./search.js";
import { beep, setSoundOn, soundOn, unlockSound } from "../../lib/beep.js";
import { canDirect, getPrintPrefs, lastReceiptWidth, listPrinters, printDoc, printReceipt, setPrintPrefs, setShareOn, shareOn } from "../../lib/print.js";
import { labelsPageHtml, labelData, SAMPLE_PRODUCT } from "../../lib/label.js";
import { defaultLabel, esc, receiptCss, defaultReceipt } from "@shared/print.js";
import { KepPane, useProfile } from "./AccountSettings.jsx";
import { AccountPane } from "./AccountPane.jsx";
import { SecurityPane } from "./SecurityPane.jsx";
import { BillingPane } from "./BillingPane.jsx";

// [ключ, іконка, назва, група, слова для пошуку, для кого: user — увійшли | desk — програма | app — увійшли або програма]
// На сайті без входу лишається лише «Тема» — вікно тоді без бічних вкладок.
const SECTIONS = [
  ["account", "person", "settings.profile", "settings.group_user", ["settings.account", "avatar.title", "profile.personal", "profile.login", "auth.email"], "user"],
  ["security", "shield_lock", "settings.security", "settings.group_user", ["profile.password", "sessions.title", "sessions.end"], "user"],
  ["kep", "key", "profile.tab_kep", "settings.group_user", ["profile.kep_title"], "user"],
  ["billing", "credit_card", "settings.billing", "settings.group_user", ["bill.current", "bill.method", "bill.plans", "bill.history", "bill.add_card"], "user"],
  ["theme", "palette", "settings.look", "settings.group_app", ["settings.theme", "settings.auto", "settings.light", "settings.dark"]],
  ["sound", "volume_up", "settings.sound", "settings.group_app", ["sound.title", "sound.scan", "sound.scan_hint"]],
  ["print", "print", "settings.print", "settings.group_app", ["dp.receipt", "dp.label", "dp.printer", "dp.mode_direct", "dp.auto_receipt"], "app"],
  ["system", "computer", "settings.system", "settings.group_app",
    ["desk.start_title", "desk.autostart", "desk.start_hidden", "desk.close_title", "desk.close_ask", "desk.close_tray", "desk.close_quit"], "desk"],
  ["about", "info", "settings.about", "settings.group_app", ["settings.about_updates", "desk.app_title", "desk.auto_update", "desk.upd_check"], "desk"],
];

export default function SettingsModal() {
  const { modal, closeModal, openModal, user, loadMe, confirm, closeConfirm } = useApp();
  const req = modal.settings;
  const open = !!req;
  const close = () => closeModal("settings");
  const sections = SECTIONS.filter((x) => (x[5] === "user" ? !!user : x[5] === "desk" ? isDesktop : x[5] === "app" ? !!user || isDesktop : true));
  const single = sections.length === 1;
  const [section, setSection] = useState(sections[0][0]);
  const jump = useRef(null);                    // блок, до якого прокрутити, щойно розділ покажеться
  const body = useRef(null);
  const [profile, reloadProfile] = useProfile(open && !!user);

  // відкриття: розділ (і блок у ньому) — із запиту, інакше перший розділ
  useEffect(() => {
    if (!open) return;
    jump.current = req?.sub || null;
    setSection(sections.find((x) => x[0] === req?.section)?.[0] || sections[0][0]);
  }, [open, req]); // eslint-disable-line react-hooks/exhaustive-deps

  // новий розділ — з початку або одразу до потрібного блоку (дані підвантажуються, тож пробуємо ще раз згодом)
  useEffect(() => {
    if (!open) return undefined;
    const toBlock = () => {
      const el = body.current?.closest(".modal__scroll");
      const target = jump.current && el?.querySelector(`[data-sub="${jump.current}"]`);
      el?.scrollTo({ top: target ? target.offsetTop - el.offsetTop - 20 : 0 });
    };
    toBlock();
    const id = setTimeout(() => { if (jump.current) toBlock(); jump.current = null; }, 400);
    return () => clearTimeout(id);
  }, [open, section]);

  const logout = () => confirm({
    title: t("nav.logout_title"), text: t("nav.logout_text"), okLabel: t("nav.logout"), icon: "logout",
    async onOk() {
      closeConfirm();
      await api.post("/api/auth/logout");
      location.href = isDesktop ? "/login" : "/";
    },
  });

  const cur = sections.find((x) => x[0] === section) || sections[0];
  const items = sections.map(([key, icon, label, group, words]) => ({ key, icon, label: t(label), group: t(group), keywords: words.map((w) => t(w)).join(" "),
    hits: toHits(SETTINGS_HITS[key], isDesktop) }));
  const pick = (key, sub) => { setSection(key); revealSub("#settings-modal", sub); };
  const head = user && (
    <button type="button" className="side-user" onClick={() => setSection("account")}>
      <Avatar user={user} className="size-10 text-sm" />
      <span className="side-user__body">
        <span className="side-user__name">{user.full_name}</span>
        <span className="side-user__sub">@{user.username}</span>
      </span>
    </button>
  );
  const foot = user && (
    <button type="button" className="side-nav__item side-nav__item--danger" onClick={logout}>
      <span className="ms">logout</span><span className="side-nav__label">{t("nav.logout")}</span>
    </button>
  );
  const show = (key) => open && section === key;
  return (
    <Modal open={open} onClose={close} id="settings-modal" title={single ? t("nav.settings") : t(cur[2])}
      sub={show("account") && profile ? t("profile.since", { date: profile.since }) : undefined}
      side={single ? undefined : <SideNav label={t("nav.settings")} value={section} onChange={pick} items={items} head={head} foot={foot} />}>
      <div className="modal__body set-body" ref={body}>
        {show("account") && <AccountPane user={user} onChanged={loadMe} />}
        {show("security") && <SecurityPane sessions={profile?.sessions} onChanged={reloadProfile} />}
        {show("kep") && <KepPane kep={profile?.kep} onSaved={reloadProfile} />}
        {show("billing") && <BillingPane />}
        {show("theme") && <ThemePane />}
        {show("sound") && <SoundPane />}
        {show("print") && <PrintPane />}
        {(show("system") || show("about")) && <DesktopPane section={section} openInfo={() => openModal("info", "offer")} />}
      </div>
    </Modal>
  );
}

// Звук сканера: товар не знайдено чи його немає в наявності — низький сигнал, сканер камерою — ще й «знайдено».
// Налаштування цього пристрою (телефон / ПК), не облікового запису: на касі звук потрібен, удома — ні
function SoundPane() {
  const [on, setOn] = useState(soundOn);
  return (
    <PrefGroup sub="scan" title={t("sound.title")} hint={t("sound.hint")}>
      <PrefSwitch icon="volume_up" title={t("sound.scan")} sub={t("sound.scan_hint")} checked={on}
        onChange={(v) => { setOn(v); setSoundOn(v); if (v) { unlockSound(); beep(false); } }} />
      <PrefRow icon="graphic_eq" title={t("sound.test")} sub={t("sound.test_hint")}>
        <span className="flex gap-2">
          <button type="button" className="btn btn--sm" disabled={!on} onClick={() => { unlockSound(); beep(true); }}><span className="ms">check_circle</span>{t("sound.test_ok")}</button>
          <button type="button" className="btn btn--sm" disabled={!on} onClick={() => { unlockSound(); beep(false); }}><span className="ms">error</span>{t("sound.test_fail")}</button>
        </span>
      </PrefRow>
    </PrefGroup>
  );
}

// Вибір у рядку налаштувань — компактний список праворуч
const RowSelect = ({ value, onChange, options, label }) => (
  <div className="combo combo--single"><Select full value={value} onChange={onChange} options={options} ariaLabel={label} /></div>
);

// Вигляд: тема (картки з мініатюрою, як у GNOME «Вигляд») — застосовується одразу й зберігається в обліковому записі
const currentTheme = () => document.documentElement.dataset.themePref || "auto";
const THEMES = [["auto", "brightness_auto"], ["light", "light_mode"], ["dark", "dark_mode"]];
function ThemePane() {
  const [theme, setTheme] = useState(currentTheme);
  const pick = (v) => { setTheme(v); applyTheme(v); api.post("/api/settings", { theme: v }); };
  return (
    <>
      <PrefGroup sub="theme" title={t("settings.theme")} hint={t("settings.theme_hint")} boxed={false}>
        <div className="theme-pick" role="radiogroup" aria-label={t("settings.theme")}>
          {THEMES.map(([v, icon]) => (
            <label key={v} className="theme-pick__item">
              <input type="radio" name="theme" value={v} checked={theme === v} onChange={() => pick(v)} />
              <span className="theme-pick__pic" aria-hidden="true">
                {(v === "dark" ? ["dark"] : v === "light" ? ["light"] : ["light", "dark"]).map((w) => (
                  <span key={w} className={`theme-pick__win theme-pick__win--${w}`}><i /><b /><b /></span>
                ))}
                {/* зелена «кнопка» — окремим шаром поверх обох половин: навскісний розділювач її не перетинає */}
                <em className="theme-pick__accent" />
              </span>
              <span className="theme-pick__name"><span className="ms">{icon}</span>{t("settings." + v)}</span>
            </label>
          ))}
        </div>
      </PrefGroup>
      <PrefGroup sub="build">
        <PrefRow icon="deployed_code" title={t("settings.look_build")}
          sub={t("settings.build", { date: new Date(__BUILD__).toLocaleString("uk-UA", { dateStyle: "short", timeStyle: "short" }) })} />
      </PrefGroup>
    </>
  );
}

// Принтер без драйвера (desktop/src/printer-drivers.js) — лише за кнопками: «Перевірити» показує підключені принтери без драйвера
// (і щоразу, як відкрили цей розділ), «Встановити драйвер» шукає й ставить його (Windows, каталог Microsoft, сайт виробника). Сама програма
// нічого не ставить. onReady — драйвер є, оновити список принтерів.
// Панель «Встановлені драйвери» — історія того, що встановлювала сама програма (config.json цього ПК): завжди розгорнута;
// нічого не встановлювали (або стара програма без історії) — панелі немає
const drvDate = (iso) => new Date(iso).toLocaleString("uk-UA", { dateStyle: "short", timeStyle: "short" });
const DRV_HIST_ICON = { done: "check_circle", not_found: "search_off", error: "error" };
const PD_BUSY = ["prepare", "installed", "download", "scan", "catalog", "ms_search", "ms_download", "ms_install", "wu_search", "wu_download", "wu_install", "queue"];
function PrinterDriversGroup({ onReady }) {
  const pd = desk.printerDrivers;
  const [st, setSt] = useState({ devices: [], job: null });
  const [scanning, setScanning] = useState(false);
  useEffect(() => {
    pd.state().then((s) => s && setSt(s));
    pd.scan().then((s) => s && setSt(s)).catch(() => {});     // відкрили розділ — перевіряємо принтери (без встановлення)
    return pd.onState((s) => { setSt(s); if (s.job?.step === "done") onReady(); });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const job = st.job;
  const busy = job && PD_BUSY.includes(job.step);
  const scan = async () => { setScanning(true); try { const s = await pd.scan(); if (s) setSt(s); } finally { setScanning(false); } };
  // «Встановити всі» (кілька принтерів без драйвера): програма ставить по одному, решта чекає в черзі — тут позначаємо, хто чекає
  const [waiting, setWaiting] = useState([]);
  useEffect(() => { if (job?.id) setWaiting((w) => w.filter((id) => id !== job.id && st.devices.some((d) => d.id === id))); }, [job?.id, st.devices]);
  const installAll = () => {
    const ids = st.devices.map((d) => d.id);
    setWaiting(busy ? ids.filter((id) => id !== job.id) : ids.slice(1));
    for (const id of ids) pd.install(id);
  };
  const install = (id) => { if (busy) setWaiting((w) => (w.includes(id) ? w : [...w, id])); pd.install(id); };
  const stepText = (j) => t(`dp.drv_step_${j.step}`, { name: j.printer || j.name, driver: j.driver || "", reason: j.message || "" });
  // хід останнього встановлення — біля свого принтера; принтер уже з драйвером (зник зі списку) — окремим рядком
  // «Готово» окремим рядком не показуємо — встановлений драйвер видно в панелі «Встановлені драйвери»
  const jobRow = job && job.step !== "done" && !st.devices.some((d) => d.id === job.id);
  // історія встановлень: з програми й одразу після кожного нового встановлення
  const [history, setHistory] = useState([]);
  const [histOpen, setHistOpen] = useState(false);     // історія згорнута; клік по заголовку — розгорнути / згорнути
  useEffect(() => {
    if (!pd.history) return undefined;
    pd.history().then((h) => setHistory(Array.isArray(h) ? h : [])).catch(() => {});
    return pd.onHistory?.((h) => setHistory(Array.isArray(h) ? h : []));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const histSub = (h) => [drvDate(h.at),
    h.step === "done" ? [h.printer && t("dp.drv_used_by", { list: h.printer }), h.method && t(`dp.drv_how_${h.method}`)].filter(Boolean).join(" · ")
      : h.step === "not_found" ? t("dp.drv_hist_not_found", { name: h.device }) : t("dp.drv_hist_error", { reason: h.message || "" }),
  ].filter(Boolean).join(" · ");
  return (
    <PrefGroup sub="drivers" title={t("dp.drv_title")} hint={t("dp.drv_hint")}>
      {/* «Перевірити» — завжди; під ним — принтери без драйвера, хід встановлення і встановлені драйвери */}
      <PrefRow icon={st.devices.length ? "manage_search" : "task_alt"} title={st.devices.length ? t("dp.drv_check") : t("dp.drv_none")}>
        <span className="flex flex-wrap justify-end gap-2">
          <button type="button" className="btn btn--sm" disabled={scanning || busy} onClick={scan}>
            {scanning ? <Spinner sm /> : <span className="ms">refresh</span>}{t("dp.drv_scan")}
          </button>
          {/* кілька принтерів без драйвера — одна кнопка на всіх */}
          {st.devices.length > 1 && (
            <button type="button" className="btn btn--sm btn--primary" disabled={busy || waiting.length > 0} onClick={installAll}>
              <span className="ms">download</span>{t("dp.drv_install_all", { n: st.devices.length })}
            </button>
          )}
        </span>
      </PrefRow>
      {st.devices.map((d) => {
        const mine = job?.id === d.id;
        const queued = !mine && waiting.includes(d.id);
        return (
          <PrefRow key={d.id} icon="print_disabled" tone={mine && job.step === "error" ? "danger" : undefined} title={d.name}
            sub={mine ? stepText(job) : queued ? t("dp.drv_queued") : t("dp.drv_missing")}>
            {(mine && busy) || queued ? <Spinner sm /> : (
              <span className="flex gap-2">
                {mine && job.step === "not_found" && (
                  <button type="button" className="btn btn--sm" onClick={() => pd.web(d.name)}><span className="ms">travel_explore</span>{t("dp.drv_web")}</button>
                )}
                <button type="button" className="btn btn--sm btn--primary" disabled={busy} onClick={() => install(d.id)}>
                  <span className="ms">download</span>{t("dp.drv_install")}
                </button>
              </span>
            )}
          </PrefRow>
        );
      })}
      {jobRow && (
        <PrefRow icon={job.step === "done" ? "check_circle" : busy ? "hourglass_top" : "info"} title={job.printer || job.name} sub={stepText(job)}>
          {busy ? <Spinner sm /> : undefined}
        </PrefRow>
      )}
      {history.length > 0 && (
        <PrefRow icon="inventory_2" title={t("dp.drv_list", { n: history.filter((h) => h.step === "done").length })} sub={t("dp.drv_list_hint")}
          className={histOpen ? "is-open" : ""} aria-expanded={histOpen} onClick={() => setHistOpen((v) => !v)} />
      )}
      {histOpen && history.map((h, i) => (
        <PrefRow key={`${h.at}-${i}`} icon={DRV_HIST_ICON[h.step] || "info"} tone={h.step === "error" ? "danger" : undefined}
          className="drv-list__item" title={h.step === "done" ? h.driver || h.printer || h.device : h.device} sub={histSub(h)} />
      ))}
    </PrefGroup>
  );
}

// Друк на цьому пристрої: для чеків і етикеток — вікно друку або одразу на принтер (програма для ПК)
const KINDS = [["receipt", "receipt_long"], ["label", "label"]];
function PrintPane() {
  const { toast } = useApp();
  const [p, setP] = useState(null);
  const [printers, setPrinters] = useState([]);
  const [share, setShare] = useState(shareOn);
  useEffect(() => { getPrintPrefs().then(setP); listPrinters().then(setPrinters); }, []);
  // етикетка догори дриґом — перевернути на 180° (цей пристрій)
  if (!p) return null;
  const set = async (patch) => setP(await setPrintPrefs(patch));
  const test = async (kind) => {
    let r;
    if (kind === "receipt") {
      const tpl = { ...defaultReceipt(), width: lastReceiptWidth() };
      r = await printReceipt(`<div class="rcpt" data-width="${tpl.width}"><style>${receiptCss(tpl)}</style><div class="rcpt__brand rcpt__c">EBox</div>`
        + `<div class="rcpt__c">${esc(t("dp.test"))}</div><div class="rcpt__hr"></div><div class="rcpt__c">${esc(new Date().toLocaleString("uk-UA"))}</div></div>`);
    } else {
      r = await printDoc("label", labelsPageHtml(defaultLabel(58, 40), labelData(SAMPLE_PRODUCT, "EBox"), 1), { width: 58, height: 40 });
    }
    toast(r.ok ? t("dp.test_done") : t("print.failed", { reason: r.error || "" }), r.ok ? "success" : "error");
  };
  const printerOptions = [{ value: "", label: t("dp.printer_default") }, ...printers.map((x) => ({ value: x.name, label: x.label + (x.isDefault ? " ★" : "") }))];
  const auto = (
    <PrefGroup sub="auto" title={t("dp.auto_title")}>
      <PrefSwitch icon="bolt" title={t("dp.auto_receipt")} sub={canDirect ? undefined : t("dp.auto_receipt_web")} checked={p.autoReceipt} onChange={(v) => set({ autoReceipt: v })} />
    </PrefGroup>
  );
  const templates = (
    <PrefGroup sub="templates">
      <PrefRow icon="design_services" title={t("dp.templates_title")} sub={t("dp.templates_hint")} />
    </PrefGroup>
  );
  // сайт у браузері (або стара програма): принтер обирається у вікні друку браузера — тут лише автодрук і пробний друк
  if (!canDirect) return (
    <>
      <p className="note"><span className="ms">info</span><span>{isDesktop ? t("dp.old_app") : t("dp.web_hint")}</span></p>
      {auto}
      <PrefGroup sub="test" title={t("dp.test")} hint={t("dp.test_hint")}>
      {KINDS.map(([k, icon]) => (
          <PrefRow key={k} icon={icon} title={t("dp." + k)}>
            <button type="button" className="btn btn--sm" onClick={() => test(k)}><span className="ms">print</span>{t("dp.test")}</button>
          </PrefRow>
        ))}
      </PrefGroup>
      {templates}
    </>
  );
  return (
    <>
      {desk?.printerDrivers && <PrinterDriversGroup onReady={() => listPrinters().then(setPrinters)} />}
      {KINDS.map(([k, icon]) => (
        <PrefGroup key={k} sub={k} title={t("dp." + k)}>
          <PrefRow icon={icon} title={t("dp.mode")} sub={t(p[k].mode === "direct" ? "dp.direct_hint" : "dp.dialog_hint")} stack>
            <Segmented name={`dp-${k}`} ariaLabel={t("dp." + k)} value={p[k].mode} onChange={(v) => set({ [k]: { ...p[k], mode: v } })}
              options={[{ value: "dialog", icon: "open_in_new", label: t("dp.mode_dialog") }, { value: "direct", icon: "bolt", label: t("dp.mode_direct") }]} />
          </PrefRow>
          {p[k].mode === "direct" && (
            <PrefRow icon="print" title={t("dp.printer")}>
              <RowSelect label={t("dp.printer")} value={p[k].printer} onChange={(v) => set({ [k]: { ...p[k], printer: v } })} options={printerOptions} />
            </PrefRow>
          )}
          <PrefRow icon="science" title={t("dp.test")} sub={t("dp.test_hint")}>
            <button type="button" className="btn btn--sm" onClick={() => test(k)}><span className="ms">print</span>{t("dp.test")}</button>
          </PrefRow>
        </PrefGroup>
      ))}
      {auto}
      {/* друк з телефонів і ноутбуків на принтерах цього ПК */}
      <PrefGroup sub="share" title={t("rp.share_title")} hint={t("rp.share_hint")}>
        <PrefSwitch icon="print_connect" title={t("rp.share")} checked={share} onChange={(v) => { setShare(v); setShareOn(v); }}
          sub={!KINDS.some(([k]) => p[k].mode === "direct" && p[k].printer) ? t("rp.share_none") : t("rp.share_list", {
            list: KINDS.filter(([k]) => p[k].mode === "direct" && p[k].printer).map(([k]) => `${t("dp." + k)}: ${p[k].printer}`).join(" · ") })} />
      </PrefGroup>
      {templates}
    </>
  );
}

// Стан оновлення: idle | checking | none | available | downloading | ready | installing | error
const mb = (b) => ((b || 0) / 1048576).toLocaleString("uk-UA", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const UPD_TEXT = {
  checking: () => t("desk.upd_checking"), none: () => t("desk.upd_none"), available: (u) => t("desk.upd_available", { v: u.version }),
  downloading: (u) => t("desk.upd_downloading", { v: u.version, p: Math.floor(u.percent || 0), done: mb(u.transferred), total: mb(u.total) }),
  ready: (u) => t("desk.upd_ready", { v: u.version }), installing: () => t("desk.upd_installing"), error: (u) => t("desk.upd_error", { reason: u.error || "" }),
};

// Програма для ПК: «Система» (запуск, хрестик вікна) або «Про програму» (версія, оновлення, посилання)
function DesktopPane({ section, openInfo }) {
  const site = useSite();
  const [s, setS] = useState(null);
  const [upd, setUpd] = useState(null);
  useEffect(() => {
    desk.settings.get().then(setS);
    desk.update.status?.().then((u) => u && setUpd(u));
    return desk.update.onStatus(setUpd);
  }, []);
  if (!s) return null;
  const set = async (patch) => setS(await desk.settings.set(patch));

  if (section === "system") return (
    <>
      <PrefGroup sub="start" title={t("desk.start_title")}>
        <PrefSwitch icon="rocket_launch" title={t("desk.autostart")} sub={t("desk.autostart_hint")} checked={s.autostart} onChange={(v) => set({ autostart: v })} />
        <PrefSwitch icon="visibility_off" title={t("desk.start_hidden")} sub={t("desk.start_hidden_hint")} checked={s.startHidden} disabled={!s.autostart}
          onChange={(v) => set({ startHidden: v })} />
      </PrefGroup>
      <PrefGroup sub="close" title={t("desk.close_title")}>
        <PrefRow icon="close" title={t("desk.close_choice")} sub={t("desk.close_hint")} stack>
          <Segmented name="close-action" ariaLabel={t("desk.close_title")} value={s.closeAction} onChange={(v) => set({ closeAction: v })} options={[
            { value: "ask", icon: "help", label: t("desk.close_ask") },
            { value: "tray", icon: "minimize", label: t("desk.close_tray") },
            { value: "quit", icon: "power_settings_new", label: t("desk.close_quit") },
          ]} />
        </PrefRow>
      </PrefGroup>
    </>
  );

  // кнопка під версією: перевірити → завантажити (якщо автооновлення вимкнено) → показати хід → оновити й перезапустити
  const st = upd?.state;
  const fresh = st === "ready" || st === "available";
  const download = () => (desk.update.download ? desk.update.download() : desk.update.check());
  const action = st === "ready" ? { icon: "restart_alt", label: t("desk.upd_install"), primary: true, run: () => desk.update.install() }
    : st === "available" ? { icon: "download", label: t("desk.upd_get"), primary: true, run: download }
    : st === "downloading" ? { icon: "download", label: t("desk.upd_show"), run: download }
    : { icon: "refresh", label: t("desk.upd_check"), run: () => desk.update.check() };
  const web = site?.legal?.site || location.host;
  const mail = site?.support_email;
  return (
    <>
      <section className="about" data-sub="version">
        <Brand />
        <p className="about__version">{t("settings.about_version", { v: desk.version, os: deskOS })}</p>
        <p className={`about__status${fresh ? " is-new" : ""}`}>
          <span className="ms">{fresh ? "new_releases" : st === "error" ? "error" : "verified"}</span>
          {UPD_TEXT[st]?.(upd) || t("desk.upd_hint")}
        </p>
        <button type="button" className={`btn${action.primary ? " btn--primary" : ""}`} disabled={st === "checking" || st === "installing"} onClick={action.run}>
          <span className="ms">{action.icon}</span>{action.label}
        </button>
      </section>
      <PrefGroup sub="updates" title={t("settings.about_updates")}>
        <PrefSwitch icon="system_update" title={t("desk.auto_update")} sub={t("desk.auto_update_hint")} checked={s.autoUpdate} onChange={(v) => set({ autoUpdate: v })} />
      </PrefGroup>
      <PrefGroup sub="links" title={t("settings.links")}>
        <a className="pref-row" href={`https://${web}`} target="_blank" rel="noreferrer">
          <span className="pref-row__icon"><span className="ms">language</span></span>
          <span className="pref-row__body"><span className="pref-row__title">{t("settings.about_site")}</span><span className="pref-row__sub">{web}</span></span>
          <span className="ms pref-row__chev">open_in_new</span>
        </a>
        {mail && (
          <a className="pref-row" href={`mailto:${mail}`}>
            <span className="pref-row__icon"><span className="ms">mail</span></span>
            <span className="pref-row__body"><span className="pref-row__title">{t("settings.about_support")}</span><span className="pref-row__sub">{mail}</span></span>
            <span className="ms pref-row__chev">open_in_new</span>
          </a>
        )}
        <PrefRow icon="contract" title={t("settings.about_docs")} onClick={openInfo} />
      </PrefGroup>
      <p className="about__copy">© {site?.year || new Date().getFullYear()} EBox</p>
    </>
  );
}
