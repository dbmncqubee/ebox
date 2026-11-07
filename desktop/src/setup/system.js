// Windows: PowerShell, права адміністратора, реєстр («Програми й компоненти»), ярлики, закриття запущеної програми.
// На інших системах (розробка) усе, що чіпає Windows, тихо пропускається.
import { shell } from "electron";
import { spawn, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const IS_WIN = process.platform === "win32";
const APP_ID = "ua.org.ebox.desktop";
export const PRODUCT = "EBox";
export const EXE = "EBox.exe";
export const SITE = "https://ebox.org.ua";
const UNINSTALL = "HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall";
const UNINSTALL_ROOTS = [UNINSTALL, "HKLM:\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall",
  "HKCU:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall"];

export const defaultDir = () => path.join(process.env["ProgramFiles(x86)"] || process.env.ProgramFiles || "C:\\Program Files (x86)", PRODUCT);
export const startMenuLink = () => path.join(process.env.ProgramData || "C:\\ProgramData", "Microsoft", "Windows", "Start Menu", "Programs", `${PRODUCT}.lnk`);
export const desktopLink = () => path.join(process.env.PUBLIC || "C:\\Users\\Public", "Desktop", `${PRODUCT}.lnk`);

// рядок для PowerShell у одинарних лапках
export const q = (s) => `'${String(s).replace(/'/g, "''")}'`;

// Скрипт PowerShell — через тимчасовий файл (UTF-8 з BOM, щоб шляхи кирилицею не зіпсувались)
function ps(script, { timeout = 60000 } = {}) {
  if (!IS_WIN) return Promise.resolve("");
  const file = path.join(os.tmpdir(), `ebox-${process.pid}-${crypto.randomBytes(4).toString("hex")}.ps1`);
  fs.writeFileSync(file, "\ufeff$ErrorActionPreference = 'Stop'\n[Console]::OutputEncoding = [Text.Encoding]::UTF8\n" + script + "\nexit 0\n", "utf8");
  return new Promise((resolve, reject) => {
    const p = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", file], { windowsHide: true });
    let out = "", err = "";
    p.stdout.on("data", (d) => { out += d; });
    p.stderr.on("data", (d) => { err += d; });
    const t = setTimeout(() => p.kill(), timeout);
    p.on("error", (e) => { clearTimeout(t); fs.rm(file, { force: true }, () => {}); reject(e); });
    p.on("close", (code) => {
      clearTimeout(t);
      fs.rm(file, { force: true }, () => {});
      if (code === 0) resolve(out.trim());
      else reject(new Error((err.trim().split("\n")[0] || `PowerShell: код ${code}`).slice(0, 300)));
    });
  });
}

// процес запущено з правами адміністратора (net session працює лише так)
export function isAdmin() {
  if (!IS_WIN) return true;
  try { return spawnSync("net", ["session"], { windowsHide: true, stdio: "ignore" }).status === 0; } catch { return false; }
}

// Запустити програму з правами адміністратора (Windows спитає дозвіл). false — людина відмовила.
export async function runElevated(exe, args = []) {
  const list = args.length ? ` -ArgumentList ${args.map((a) => q(/\s/.test(a) ? `"${a}"` : a)).join(",")}` : "";
  try { await ps(`Start-Process -FilePath ${q(exe)}${list} -Verb RunAs`); return true; } catch { return false; }
}

// Запустити програму від імені звичайного користувача (не адміністратора): через Провідник Windows
export function launchAsUser(exe) {
  if (!IS_WIN) return;
  spawn("explorer.exe", [exe], { detached: true, stdio: "ignore", windowsHide: true }).unref();
}

// GUID, під яким програму реєстрував старий інсталятор (electron-builder NSIS, версії до 1.0.9)
export function oldGuid(appId = APP_ID) {
  // як у builder-util-runtime: простір імен хешується рядком
  const h = crypto.createHash("sha1").update("50e065bc-3134-11e6-9bab-38c9862bdaf3").update(appId).digest();
  h[6] = (h[6] & 0x0f) | 0x50; h[8] = (h[8] & 0x3f) | 0x80;
  const x = h.subarray(0, 16).toString("hex");
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}`;
}

// Що вже встановлено: { dir, version } або null — і наш запис, і запис старого інсталятора NSIS
export async function findInstalled(guid = oldGuid()) {
  if (!IS_WIN) return null;
  try {
    const out = await ps(`
$r = $null
foreach ($root in @(${UNINSTALL_ROOTS.map(q).join(",")})) {
  if (-not (Test-Path $root)) { continue }
  foreach ($k in Get-ChildItem $root) {
    if ($k.GetValue('DisplayName') -ne ${q(PRODUCT)}) { continue }
    $dir = $k.GetValue('InstallLocation')
    if (-not $dir) { $u = [string]$k.GetValue('UninstallString'); if ($u -match '^"?(.+?)\\\\[^\\\\]+\\.exe') { $dir = $Matches[1] } }
    if ($dir) { $r = @{ dir = $dir.TrimEnd('\\'); version = [string]$k.GetValue('DisplayVersion'); key = $k.PSChildName }; if ($k.PSChildName -eq ${q(PRODUCT)}) { break } }
  }
  if ($r -and $r.key -eq ${q(PRODUCT)}) { break }
}
if (-not $r) { foreach ($k in @(${q(`HKLM:\\SOFTWARE\\${guid}`)}, ${q(`HKCU:\\SOFTWARE\\${guid}`)})) { if (Test-Path $k) { $d = (Get-ItemProperty $k).InstallLocation; if ($d) { $r = @{ dir = $d.TrimEnd('\\'); version = '' }; break } } } }
if ($r -and (Test-Path (Join-Path $r.dir ${q(EXE)}))) { $r | ConvertTo-Json -Compress }`);
    return out ? JSON.parse(out) : null;
  } catch { return null; }
}

// Запис у «Програми й компоненти» + прибирання записів старого інсталятора
export function register({ dir, version, sizeKb, guid = oldGuid() }) {
  const exe = path.join(dir, EXE);
  const str = {
    DisplayName: PRODUCT, DisplayVersion: version, Publisher: PRODUCT, DisplayIcon: `"${exe}",0`, InstallLocation: dir,
    UninstallString: `"${exe}" --ebox-uninstall`, URLInfoAbout: SITE, HelpLink: SITE, Comments: "Облік магазину з банківськими терміналами",
  };
  return ps(`
$k = ${q(`${UNINSTALL}\\${PRODUCT}`)}
New-Item -Path $k -Force | Out-Null
${Object.entries(str).map(([n, v]) => `New-ItemProperty -Path $k -Name ${q(n)} -Value ${q(v)} -PropertyType String -Force | Out-Null`).join("\n")}
New-ItemProperty -Path $k -Name 'EstimatedSize' -Value ${Math.round(sizeKb) | 0} -PropertyType DWord -Force | Out-Null
New-ItemProperty -Path $k -Name 'NoModify' -Value 1 -PropertyType DWord -Force | Out-Null
New-ItemProperty -Path $k -Name 'NoRepair' -Value 1 -PropertyType DWord -Force | Out-Null
${cleanupOld(guid)}`);
}

// записи старого інсталятора NSIS (до 1.0.9): GUID-ключі з назвою EBox
function cleanupOld(guid) {
  return `
$ErrorActionPreference = 'SilentlyContinue'
foreach ($root in @(${UNINSTALL_ROOTS.map(q).join(",")})) {
  if (Test-Path $root) { Get-ChildItem $root | Where-Object { $_.PSChildName -ne ${q(PRODUCT)} -and $_.GetValue('DisplayName') -eq ${q(PRODUCT)} } | Remove-Item -Recurse -Force }
}
foreach ($k in @(${q(`HKLM:\\SOFTWARE\\${guid}`)}, ${q(`HKCU:\\SOFTWARE\\${guid}`)}, ${q(`HKLM:\\SOFTWARE\\WOW6432Node\\${guid}`)})) { if (Test-Path $k) { Remove-Item $k -Recurse -Force } }`;
}

// Видалення: наш запис, старі записи, автозапуск
export function unregister(guid = oldGuid()) {
  const run = "HKCU:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Run";
  const approved = "HKCU:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\Run";
  return ps(`
$ErrorActionPreference = 'SilentlyContinue'
Remove-Item ${q(`${UNINSTALL}\\${PRODUCT}`)} -Recurse -Force
foreach ($n in @(${q(APP_ID)}, 'electron.app.EBox', ${q(PRODUCT)})) { Remove-ItemProperty -Path ${q(run)} -Name $n -Force; Remove-ItemProperty -Path ${q(approved)} -Name $n -Force }
${cleanupOld(guid)}`);
}

// Ярлик: true — створено / оновлено
// icon — окремий файл значка цієї версії (versionIcon); немає — значок з exe
export function shortcut(lnk, exe, dir, icon = null) {
  if (!IS_WIN) return false;
  try {
    fs.mkdirSync(path.dirname(lnk), { recursive: true });
    return shell.writeShortcutLink(lnk, fs.existsSync(lnk) ? "replace" : "create", {
      target: exe, cwd: dir, description: "EBox — облік магазину", icon: icon || exe, iconIndex: 0, appUserModelId: APP_ID,
    });
  } catch { return false; }
}

// Значок для ярликів — окремим файлом з версією в назві (ebox-1.0.18.ico). «Пуск» у Windows 11 кешує плитку за шляхом
// до значка й не помічає нового значка в тому самому exe; новий шлях — нова плитка. Значки старих версій — геть.
export function versionIcon(dir, version, src) {
  if (!IS_WIN || !dir || !src) return null;
  try {
    const name = `ebox-${version}.ico`;
    for (const f of fs.readdirSync(dir)) if (/^ebox-[\d.]+\.ico$/i.test(f) && f !== name) fs.rmSync(path.join(dir, f), { force: true });
    const dst = path.join(dir, name);
    fs.writeFileSync(dst, fs.readFileSync(src));         // readFileSync — і з app.asar
    return dst;
  } catch { return null; }
}

// Інші копії EBox на цьому ПК (стара установка в Program Files (x86) чи в профілі користувача), не та, куди щойно встановили:
// після зміни папки установки вони лишались — зі старою версією й старим значком. Закриваємо й видаляємо їх разом з ярликами на них.
export async function removeStaleCopies(dir) {
  if (!IS_WIN || !dir) return [];
  const same = (a, b) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();
  const candidates = [defaultDir(), path.join(process.env.ProgramFiles || "C:\\Program Files", PRODUCT),
    path.join(process.env.LOCALAPPDATA || "", "Programs", PRODUCT), path.join(process.env.LOCALAPPDATA || "", "Programs", "ebox-desktop")];
  const removed = [];
  for (const d of [...new Set(candidates)]) {
    if (!d || same(d, dir) || !fs.existsSync(path.join(d, EXE))) continue;
    await closeRunning(d, 5);
    try { fs.rmSync(d, { recursive: true, force: true, maxRetries: 3 }); removed.push(d); }
    catch { removeAfterExit(d); removed.push(d); }
  }
  // ярлики (свій «Пуск», робочий стіл), що вели в ці папки
  const links = [path.join(process.env.APPDATA || "", "Microsoft", "Windows", "Start Menu", "Programs", `${PRODUCT}.lnk`),
    path.join(process.env.USERPROFILE || "", "Desktop", `${PRODUCT}.lnk`)];
  for (const lnk of links) {
    try {
      if (!fs.existsSync(lnk)) continue;
      const target = shell.readShortcutLink(lnk).target || "";
      if (removed.some((d) => target.toLowerCase().startsWith(d.toLowerCase() + "\\"))) fs.rmSync(lnk, { force: true });
    } catch { /* ярлик не читається — лишаємо */ }
  }
  return removed;
}

// Нова іконка після оновлення: Windows тримає старі значки в кеші (панель задач, ярлики), доки його не оновити.
// Закріплений на панелі задач ярлик EBox переписуємо (з новою іконкою з exe), потім — ie4uinit -show і SHChangeNotify
export function refreshIcons(exe, dir, icon = null) {
  if (!IS_WIN) return Promise.resolve();
  const pinned = path.join(process.env.APPDATA || "", "Microsoft", "Internet Explorer", "Quick Launch", "User Pinned", "TaskBar");
  try {
    for (const f of fs.existsSync(pinned) ? fs.readdirSync(pinned) : []) {
      if (!f.toLowerCase().endsWith(".lnk")) continue;
      const lnk = path.join(pinned, f);
      let target = "";
      try { target = shell.readShortcutLink(lnk).target || ""; } catch { continue; }
      if (path.basename(target).toLowerCase() === EXE.toLowerCase()) shortcut(lnk, exe, dir, icon);
    }
  } catch { /* закріплених ярликів немає — не страшно */ }
  return ps(`
$ErrorActionPreference = 'SilentlyContinue'
Start-Process -FilePath "$env:SystemRoot\\System32\\ie4uinit.exe" -ArgumentList '-show' -WindowStyle Hidden -Wait
Add-Type -Namespace W -Name S -MemberDefinition '[DllImport("shell32.dll")] public static extern void SHChangeNotify(int e, uint f, System.IntPtr a, System.IntPtr b);'
[W.S]::SHChangeNotify(0x08000000, 0x1000, [System.IntPtr]::Zero, [System.IntPtr]::Zero)`, { timeout: 20000 }).catch(() => {});
}

// Дочекатися, поки закриються запущені копії EBox з цієї папки (крім нас самих); не закрились за wait с — закрити примусово
export function closeRunning(dir, wait = 10) {
  if (!IS_WIN || !dir) return Promise.resolve();
  const me = process.pid;
  return ps(`
$prefix = ${q(dir.replace(/\\+$/, "") + "\\")}
function Get-EBox { @(Get-CimInstance Win32_Process -Filter "Name='${EXE}'" | Where-Object { $_.ExecutablePath -and $_.ExecutablePath.StartsWith($prefix, [StringComparison]::OrdinalIgnoreCase) -and $_.ProcessId -ne ${me} -and $_.ParentProcessId -ne ${me} } | ForEach-Object { $_.ProcessId }) }
$deadline = (Get-Date).AddSeconds(${wait})
while ((Get-Date) -lt $deadline) { if ((Get-EBox).Count -eq 0) { exit 0 }; Start-Sleep -Milliseconds 300 }
Get-EBox | ForEach-Object { Stop-Process -Id $_ -Force -ErrorAction SilentlyContinue }
Start-Sleep -Milliseconds 800`, { timeout: (wait + 20) * 1000 }).catch(() => {});
}

// Видалити папку вже після виходу програми (свої запущені файли процес видалити не може)
export function removeAfterExit(dir) {
  if (!IS_WIN || !dir) return;
  spawn("cmd.exe", ["/d", "/c", `ping -n 4 127.0.0.1 >nul & rd /s /q "${dir}"`], { detached: true, stdio: "ignore", windowsHide: true }).unref();
}
