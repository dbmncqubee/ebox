# Встановлення драйвера принтера — з правами адміністратора (запускає printer-drivers.js, Windows питає дозвіл один раз).
# Лежить у папці програми (Program Files — змінити може лише адміністратор), тож підмінити його перед запуском не можна.
#   -ParamsB64   JSON у base64: { deviceId, name, port, ids, driverName, package, sha256, packageSource, printerDriver, windowsUpdate }
#   -StatusFile  куди писати стан: { step, method?, driver?, printer?, message? } — програма читає його й показує на сторінці
# Кроки: уже встановлений драйвер цієї моделі (driverName) → Windows ще раз шукає драйвер у себе → пакет із каталогу EBox
# (перевірка sha256; .inf через pnputil або «драйвер друку» з driver.json через AddPrinterDriverEx) → Windows Update. Готово — коли на порту принтера (port, напр. USB001) є принтер Windows.
# Файл — у UTF-8 з BOM: без нього Windows PowerShell 5.1 читає кирилицю як ANSI і скрипт не запускається.
param([string]$ParamsB64, [string]$StatusFile)
$ErrorActionPreference = 'Stop'
$P = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($ParamsB64)) | ConvertFrom-Json

# Журнал (<StatusFile>.log): програма після завершення додає його в ebox.log — видно, на якому кроці зупинилось і чому
$LogFile = "$StatusFile.log"
function Log([string]$text) {
  try { Add-Content -LiteralPath $LogFile -Value ((Get-Date).ToString('HH:mm:ss') + ' ' + $text) -Encoding UTF8 } catch { }
}
function Say([string]$step, [hashtable]$extra = @{}) {
  $o = @{ step = $step }
  foreach ($k in $extra.Keys) { $o[$k] = $extra[$k] }
  $json = $o | ConvertTo-Json -Compress
  Log $json
  $json | Set-Content -LiteralPath $StatusFile -Encoding UTF8
}
Log ("пристрій: " + ([string]$P.name) + ", порт: " + ([string]$P.port) + ", драйвер Windows: " + ([string]$P.driverName) + ", пакет: " + [bool]$P.package)
Log ("коди: " + (@($P.ids) -join ' | '))

# Пакет «драйвер друку» (driver.json, без .inf): драйвер, знятий з ПК, де його поставив інсталятор виробника.
# Ставимо так само, як інсталятор, — AddPrinterDriverEx (файли копіює сама служба друку). Системні файли Unidrv / PScript
# у пакет не кладемо — беремо з цієї ж Windows (ntprint), щоб не підмінити їх версією з іншого ПК.
$SpoolCs = @'
using System; using System.Runtime.InteropServices;
public static class EboxSpool {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  public struct DRIVER_INFO_6 {
    public uint cVersion; public string pName; public string pEnvironment; public string pDriverPath; public string pDataFile;
    public string pConfigFile; public string pHelpFile; public IntPtr pDependentFiles; public string pMonitorName;
    public string pDefaultDataType; public IntPtr pszzPreviousNames; public System.Runtime.InteropServices.ComTypes.FILETIME ftDriverDate;
    public ulong dwlDriverVersion; public string pszMfgName; public string pszOEMUrl; public string pszHardwareID; public string pszProvider;
  }
  [DllImport("winspool.drv", EntryPoint = "AddPrinterDriverExW", CharSet = CharSet.Unicode, SetLastError = true)]
  static extern bool AddPrinterDriverEx(string pName, uint level, ref DRIVER_INFO_6 info, uint flags);
  static string N(string s) { return String.IsNullOrEmpty(s) ? null : s; }
  // 0 — готово, інакше код помилки Windows
  public static int Add(uint version, string name, string env, string driverPath, string dataFile, string configFile, string helpFile,
                        string[] deps, string monitor, string dataType, string mfg, string hwid, string provider) {
    var di = new DRIVER_INFO_6();
    di.cVersion = version; di.pName = name; di.pEnvironment = env; di.pDriverPath = driverPath; di.pDataFile = dataFile;
    di.pConfigFile = configFile; di.pHelpFile = N(helpFile); di.pMonitorName = N(monitor); di.pDefaultDataType = N(dataType);
    di.pszMfgName = N(mfg); di.pszHardwareID = N(hwid); di.pszProvider = N(provider);
    di.pDependentFiles = (deps != null && deps.Length > 0) ? Marshal.StringToHGlobalUni(String.Join("\0", deps) + "\0\0") : IntPtr.Zero;
    try {
      // APD_COPY_NEW_FILES: файли вже в папці драйверів служби друку; вона переносить їх у свою, новіші не замінює старішими
      return AddPrinterDriverEx(null, 6, ref di, 0x8) ? 0 : Marshal.GetLastWin32Error();
    } finally { if (di.pDependentFiles != IntPtr.Zero) Marshal.FreeHGlobal(di.pDependentFiles); }
  }
}
'@
function InstallSpool([string]$dir) {
  $m = Get-Content -LiteralPath (Join-Path $dir 'driver.json') -Raw -Encoding UTF8 | ConvertFrom-Json
  $platform = if ($m.env) { [string]$m.env } else { 'Windows x64' }
  $arch = @{ 'Windows x64' = 'amd64'; 'Windows ARM64' = 'arm64'; 'Windows NT x86' = 'x86' }[$platform]
  $spool = @{ 'Windows x64' = 'x64'; 'Windows ARM64' = 'arm64'; 'Windows NT x86' = 'W32X86' }[$platform]
  foreach ($f in @($m.inbox | Where-Object { $_ })) {
    if (Test-Path -LiteralPath (Join-Path $dir $f)) { continue }
    $src = Get-ChildItem -Path "$env:windir\System32\DriverStore\FileRepository\ntprint.inf_$($arch)_*\*\$f" -ErrorAction SilentlyContinue | Select-Object -First 1
    if (-not $src) { $src = Get-Item -LiteralPath "$env:windir\System32\spool\drivers\$spool\3\$f" -ErrorAction SilentlyContinue }
    if (-not $src) { throw "У Windows немає системного файлу драйверів друку $f" }
    Copy-Item -LiteralPath $src.FullName -Destination (Join-Path $dir $f)
    Log ("системний файл: " + $src.FullName)
  }
  # як інсталятор виробника: файли — у папку драйверів служби друку (spool\drivers\x64), звідти служба забирає їх у свою «3»
  $stage = "$env:windir\System32\spool\drivers\$spool"
  $names = @(Get-ChildItem -LiteralPath $dir -File | Where-Object { $_.Name -ne 'driver.json' } | ForEach-Object { $_.Name })
  foreach ($n in $names) { Copy-Item -LiteralPath (Join-Path $dir $n) -Destination (Join-Path $stage $n) -Force }
  $full = { param($n) if ($n) { Join-Path $stage ([IO.Path]::GetFileName([string]$n)) } else { '' } }
  $deps = [string[]]@(@($m.dependentFiles) | Where-Object { $_ } | ForEach-Object { & $full $_ })
  if (-not ('EboxSpool' -as [type])) { Add-Type -TypeDefinition $SpoolCs }
  $ver = if ($m.version) { [uint32]$m.version } else { [uint32]3 }
  try {
    $code = [EboxSpool]::Add($ver, [string]$m.name, $platform, (& $full $m.driverPath), (& $full $m.dataFile), (& $full $m.configFile),
      (& $full $m.helpFile), $deps, [string]$m.monitor, [string]$m.dataType, [string]$m.mfg, [string]$m.hw, [string]$m.provider)
  } finally {
    # що служба не забрала — прибираємо (лише наші файли з пакета; у підпапки «3» тощо не лізем)
    foreach ($n in $names) { Remove-Item -LiteralPath (Join-Path $stage $n) -Force -ErrorAction SilentlyContinue }
  }
  if ($code -ne 0) { throw ("Windows не встановила драйвер «" + $m.name + "»: " + (New-Object ComponentModel.Win32Exception $code).Message + " ($code)") }
  Log ("драйвер друку встановлено: " + $m.name)
  return [string]$m.name
}
function DeviceOk {
  $d = Get-CimInstance Win32_PnPEntity | Where-Object { $_.PNPDeviceID -eq $P.deviceId }
  return [bool]($d -and $d.ConfigManagerErrorCode -eq 0)
}
# Принтер готовий: на його порту є принтер Windows (сам пристрій «без помилки» ще нічого не означає — POS-80 без драйвера теж такий)
function Ready {
  if ($P.port) { return [bool](@(Get-Printer -ErrorAction SilentlyContinue | Where-Object { $_.PortName -eq $P.port }).Count) }
  return (DeviceOk)
}
# Принтер Windows на порту пристрою з цим драйвером; назва — як у пристрою (або драйвера), без повторів
function AddQueue([string]$driver) {
  if (-not $P.port -or -not $driver) { return $false }
  $base = if ($P.name) { [string]$P.name } else { $driver }
  $name = $base
  if (Get-Printer -Name $name -ErrorAction SilentlyContinue) { $name = "$base ($($P.port))" }
  Add-Printer -Name $name -DriverName $driver -PortName $P.port
  return (Ready)
}
function Rescan {
  try { & pnputil.exe /scan-devices | Out-Null } catch { }
  Start-Sleep -Seconds 4
}
function DeviceIds {
  $d = Get-CimInstance Win32_PnPEntity | Where-Object { $_.PNPDeviceID -eq $P.deviceId }
  $own = if ($d) { @(@($d.HardwareID) + @($d.CompatibleID)) } else { @() }
  # + коди батьківського USB-пристрою (VID/PID), які зібрала програма: драйвери в Windows Update прив'язані часто саме до них
  return @(@($own) + @($P.ids) | Where-Object { $_ } | ForEach-Object { ([string]$_).ToLowerInvariant() } | Select-Object -Unique)
}

$driversBefore = @(Get-PrinterDriver -ErrorAction SilentlyContinue | ForEach-Object { $_.Name })
$printersBefore = @(Get-Printer -ErrorAction SilentlyContinue | ForEach-Object { $_.Name })

# Драйвер є — Windows зазвичай сама створює принтер. Не створила за 15 с — додаємо його на вільний USB-порт.
function Finish([string]$method, [string]$driver = '') {
  Say 'queue' @{ method = $method }
  $new = @()
  for ($i = 0; $i -lt 15; $i++) {
    $new = @(Get-Printer -ErrorAction SilentlyContinue | Where-Object { $printersBefore -notcontains $_.Name -and (-not $P.port -or $_.PortName -eq $P.port) })
    if ($new.Count) { break }
    Start-Sleep -Seconds 1
  }
  if (-not $new.Count) {
    # драйвер з'явився, а Windows принтер не створила — створюємо самі на порту цього пристрою
    if (-not $driver) { $driver = @(Get-PrinterDriver -ErrorAction SilentlyContinue | Where-Object { $driversBefore -notcontains $_.Name } | ForEach-Object { $_.Name }) | Select-Object -First 1 }
    $port = $P.port
    if (-not $port) {
      $used = @(Get-Printer -ErrorAction SilentlyContinue | ForEach-Object { $_.PortName })
      $port = @(Get-PrinterPort -ErrorAction SilentlyContinue | Where-Object { $_.Name -like 'USB*' -and $used -notcontains $_.Name } | ForEach-Object { $_.Name }) | Select-Object -First 1
    }
    if ($driver -and $port) {
      $name = if ($P.name) { [string]$P.name } else { $driver }
      if (Get-Printer -Name $name -ErrorAction SilentlyContinue) { $name = "$name ($port)" }
      Add-Printer -Name $name -DriverName $driver -PortName $port
      $new = @(Get-Printer -Name $name -ErrorAction SilentlyContinue)
    }
  }
  if (-not $new.Count) { Say 'not_found'; exit 0 }
  Say 'done' @{ method = $method; driver = [string]$new[0].DriverName; printer = [string]$new[0].Name }
  exit 0
}

try {
  # 1) драйвер цієї моделі вже є в Windows (від виробника) — лише створюємо принтер на порту
  if ($P.driverName -and $P.port) {
    Say 'installed' @{ driver = [string]$P.driverName }
    if (AddQueue $P.driverName) { Finish 'installed_driver' $P.driverName }
  }

  Say 'scan'
  Rescan
  if (Ready) { Finish 'windows' }

  if ($P.package) {
    # пакет із каталогу EBox (.zip) або з каталогу Microsoft Update (.cab, підписаний виробником / Microsoft)
    # або CAB з інсталятора виробника (packageSource = vendor: завантажено з сайту виробника, перевірено sha256 і підпис)
    $fromMs = [string]$P.packageSource -eq 'ms_catalog'
    $fromVendor = [string]$P.packageSource -eq 'vendor'
    $how = if ($fromMs) { 'ms_catalog' } elseif ($fromVendor) { 'vendor' } else { 'catalog' }
    Say $(if ($fromMs) { 'ms_install' } elseif ($fromVendor) { 'vendor_install' } else { 'catalog' })
    # копія — у папку, куди пише лише адміністратор; перевіряємо саме її
    $store = Join-Path $env:ProgramData 'EBox\printer-drivers'
    New-Item -ItemType Directory -Force -Path $store | Out-Null
    $ext = if ([IO.Path]::GetExtension([string]$P.package) -ieq '.cab') { '.cab' } else { '.zip' }
    $zip = Join-Path $store ('pkg-' + [guid]::NewGuid().ToString('N') + $ext)
    Copy-Item -LiteralPath $P.package -Destination $zip -Force
    $hash = (Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash.ToLowerInvariant()
    if ($hash -ne ([string]$P.sha256).ToLowerInvariant()) { Remove-Item -LiteralPath $zip -Force; throw 'Пакет драйвера пошкоджений (контрольна сума не збігається)' }
    $dir = Join-Path $store $hash.Substring(0, 16)
    if (Test-Path -LiteralPath $dir) { Remove-Item -LiteralPath $dir -Recurse -Force }
    if ($ext -eq '.cab') {
      New-Item -ItemType Directory -Force -Path $dir | Out-Null
      & "$env:windir\System32\expand.exe" $zip '-F:*' $dir | Out-Null
      if ($LASTEXITCODE -ne 0) { throw "Не вдалося розпакувати драйвер (expand: $LASTEXITCODE)" }
    } else { Expand-Archive -LiteralPath $zip -DestinationPath $dir -Force }
    Remove-Item -LiteralPath $zip -Force
    if (Test-Path -LiteralPath (Join-Path $dir 'driver.json')) {
      # драйвер друку без .inf: встановлюємо й одразу створюємо принтер на порту пристрою
      $drv = InstallSpool $dir
      if (AddQueue $drv) { Finish 'catalog' $drv }
      throw "Драйвер «$drv» встановлено, але принтер на порту $($P.port) не з'явився"
    }
    # Windows сама перевіряє підпис драйвера: непідписаний не встановиться
    $out = & pnputil.exe /add-driver (Join-Path $dir '*.inf') /subdirs /install
    Log ("pnputil (код $LASTEXITCODE): " + (($out | Where-Object { $_ }) -join ' / '))
    Rescan
    if ((Ready) -or (DeviceOk -and -not $P.port)) { Finish $how }
    # коду цього пристрою в .inf немає (напр. XP-365B у пакеті Xprinter лише як XP-D365B) — драйвер уже у сховищі Windows,
    # ставимо саму модель із каталогу (printerDriver) і створюємо принтер на порту пристрою
    if ($P.printerDriver -and $P.port) {
      try { Add-PrinterDriver -Name ([string]$P.printerDriver) -ErrorAction Stop } catch { Log ("Add-PrinterDriver: " + $_.Exception.Message) }
      if (AddQueue ([string]$P.printerDriver)) { Finish $how ([string]$P.printerDriver) }
    }
    if ($P.port) { Finish $how }   # драйвер із пакета встановлено — принтер на порт додасть Finish
  }

  if ($P.windowsUpdate) {
    Say 'wu_search'
    $ids = DeviceIds
    $session = New-Object -ComObject Microsoft.Update.Session
    $searcher = $session.CreateUpdateSearcher()
    $searcher.ServerSelection = 2   # Windows Update (і там, де ПК налаштовано на WSUS)
    $searcher.Online = $true
    $found = $searcher.Search("IsInstalled=0 and Type='Driver' and IsHidden=0")
    $match = New-Object -ComObject Microsoft.Update.UpdateColl
    foreach ($u in $found.Updates) {
      $hw = ([string]$u.DriverHardwareID).ToLowerInvariant()
      Log ("Windows Update: " + $u.Title + " [" + $hw + "]")
      if ($hw -and $ids -contains $hw) { if (-not $u.EulaAccepted) { $u.AcceptEula() }; [void]$match.Add($u) }
    }
    Log ("Windows Update: драйверів " + $found.Updates.Count + ", для цього принтера " + $match.Count)
    if ($match.Count -gt 0) {
      Say 'wu_download'
      $dl = $session.CreateUpdateDownloader(); $dl.Updates = $match; [void]$dl.Download()
      Say 'wu_install'
      $inst = $session.CreateUpdateInstaller(); $inst.Updates = $match; [void]$inst.Install()
      Rescan
      Finish 'windows_update'
    }
  }
  Say 'not_found'
} catch {
  Log ("помилка: " + $_.Exception.Message + " @ " + $_.InvocationInfo.PositionMessage)
  Say 'error' @{ message = $_.Exception.Message }
}
exit 0
