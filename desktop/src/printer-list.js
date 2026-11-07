// Встановлені драйвери принтерів Windows — для панелі «Встановлені драйвери» в «Налаштуваннях → Друк».
// Кожен драйвер: назва, виробник, версія і принтери, які на ньому працюють (спершу ті, що використовуються).
// Без прав адміністратора; будь-яка помилка — порожній список (панель просто нічого не покаже).
import { runPs } from "./printer-drivers.js";

const LIST_PS = `
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$printers = @(Get-Printer -ErrorAction SilentlyContinue | ForEach-Object { [pscustomobject]@{ Name = [string]$_.Name; DriverName = [string]$_.DriverName } })
# служба друку не віддала список (буває, поки Windows перебудовує черги) — беремо принтери з реєстру
if (-not $printers.Count) {
  $printers = @(Get-ChildItem 'HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Print\\Printers' -ErrorAction SilentlyContinue | ForEach-Object {
    $i = Get-ItemProperty $_.PSPath -ErrorAction SilentlyContinue
    [pscustomobject]@{ Name = $(if ($i.Name) { [string]$i.Name } else { $_.PSChildName -replace ',\\d+$', '' }); DriverName = [string]$i.'Printer Driver' } })
}
$r = @(Get-PrinterDriver -ErrorAction SilentlyContinue | ForEach-Object {
  $n = $_.Name
  $v = ''; if ($_.DriverVersion) { $x = [uint64]$_.DriverVersion; $v = '{0}.{1}.{2}.{3}' -f (($x -shr 48) -band 0xFFFF), (($x -shr 32) -band 0xFFFF), (($x -shr 16) -band 0xFFFF), ($x -band 0xFFFF) }
  [pscustomobject]@{ name = $n; mfg = [string]$_.Manufacturer; version = $v; printers = @($printers | Where-Object { $_.DriverName -eq $n } | ForEach-Object { [string]$_.Name }) }
})
ConvertTo-Json -InputObject $r -Compress -Depth 4`;

export async function listDrivers() {
  if (process.platform !== "win32") return [];
  try {
    const r = JSON.parse((await runPs(LIST_PS, 30000)) || "[]");
    // той самий драйвер для x64 і x86 — один рядок
    const byName = new Map();
    for (const x of [].concat(r || [])) {
      const d = { name: String(x.name || ""), mfg: String(x.mfg || ""), version: String(x.version || ""), printers: [].concat(x.printers || []).map(String) };
      if (!d.name) continue;
      const had = byName.get(d.name);
      if (had) had.printers = [...new Set([...had.printers, ...d.printers])];
      else byName.set(d.name, d);
    }
    return [...byName.values()]
      .sort((a, b) => (b.printers.length > 0) - (a.printers.length > 0) || a.name.localeCompare(b.name, "uk"));
  } catch { return []; }
}
