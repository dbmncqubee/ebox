# Встановлення драйвера принтера — з правами адміністратора (запускає printer-drivers.js, Windows питає дозвіл один раз).
# Лежить у папці програми (Program Files — змінити може лише адміністратор), тож підмінити його перед запуском не можна.
#   -ParamsB64   JSON у base64: { deviceId, package, sha256, windowsUpdate }
#   -StatusFile  куди писати стан: { step, method?, printer?, message? } — програма читає його й показує на сторінці
# Кроки: Windows ще раз шукає драйвер у себе → пакет із каталогу EBox (перевірка sha256) → Windows Update.
# Файл — у UTF-8 з BOM: без нього Windows PowerShell 5.1 читає кирилицю як ANSI і скрипт не запускається.
param([string]$ParamsB64, [string]$StatusFile)
$ErrorActionPreference = 'Stop'
$P = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($ParamsB64)) | ConvertFrom-Json

function Say([string]$step, [hashtable]$extra = @{}) {
  $o = @{ step = $step }
  foreach ($k in $extra.Keys) { $o[$k] = $extra[$k] }
  ($o | ConvertTo-Json -Compress) | Set-Content -LiteralPath $StatusFile -Encoding UTF8
}
function DeviceOk {
  $d = Get-CimInstance Win32_PnPEntity | Where-Object { $_.PNPDeviceID -eq $P.deviceId }
  return [bool]($d -and $d.ConfigManagerErrorCode -eq 0)
}
function Rescan {
  try { & pnputil.exe /scan-devices | Out-Null } catch { }
  Start-Sleep -Seconds 4
}
function DeviceIds {
  $d = Get-CimInstance Win32_PnPEntity | Where-Object { $_.PNPDeviceID -eq $P.deviceId }
  if (-not $d) { return @() }
  return @(@($d.HardwareID) + @($d.CompatibleID) | Where-Object { $_ } | ForEach-Object { $_.ToLowerInvariant() })
}

$driversBefore = @(Get-PrinterDriver -ErrorAction SilentlyContinue | ForEach-Object { $_.Name })
$printersBefore = @(Get-Printer -ErrorAction SilentlyContinue | ForEach-Object { $_.Name })

# Драйвер є — Windows зазвичай сама створює принтер. Не створила за 15 с — додаємо його на вільний USB-порт.
function Finish([string]$method) {
  Say 'queue' @{ method = $method }
  $new = @()
  for ($i = 0; $i -lt 15; $i++) {
    $new = @(Get-Printer -ErrorAction SilentlyContinue | Where-Object { $printersBefore -notcontains $_.Name })
    if ($new.Count) { break }
    Start-Sleep -Seconds 1
  }
  if (-not $new.Count) {
    $driver = @(Get-PrinterDriver -ErrorAction SilentlyContinue | Where-Object { $driversBefore -notcontains $_.Name }) | Select-Object -First 1
    $used = @(Get-Printer -ErrorAction SilentlyContinue | ForEach-Object { $_.PortName })
    $port = @(Get-PrinterPort -ErrorAction SilentlyContinue | Where-Object { $_.Name -like 'USB*' -and $used -notcontains $_.Name }) | Select-Object -First 1
    if ($driver -and $port) {
      Add-Printer -Name $driver.Name -DriverName $driver.Name -PortName $port.Name
      $new = @(Get-Printer -Name $driver.Name -ErrorAction SilentlyContinue)
    }
  }
  $name = if ($new.Count) { $new[0].Name } else { '' }
  Say 'done' @{ method = $method; printer = $name }
  exit 0
}

try {
  Say 'scan'
  Rescan
  if (DeviceOk) { Finish 'windows' }

  if ($P.package) {
    Say 'catalog'
    # копія — у папку, куди пише лише адміністратор; перевіряємо саме її
    $store = Join-Path $env:ProgramData 'EBox\printer-drivers'
    New-Item -ItemType Directory -Force -Path $store | Out-Null
    $zip = Join-Path $store ('pkg-' + [guid]::NewGuid().ToString('N') + '.zip')
    Copy-Item -LiteralPath $P.package -Destination $zip -Force
    $hash = (Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash.ToLowerInvariant()
    if ($hash -ne ([string]$P.sha256).ToLowerInvariant()) { Remove-Item -LiteralPath $zip -Force; throw 'Пакет драйвера пошкоджений (контрольна сума не збігається)' }
    $dir = Join-Path $store $hash.Substring(0, 16)
    if (Test-Path -LiteralPath $dir) { Remove-Item -LiteralPath $dir -Recurse -Force }
    Expand-Archive -LiteralPath $zip -DestinationPath $dir -Force
    Remove-Item -LiteralPath $zip -Force
    # Windows сама перевіряє підпис драйвера: непідписаний не встановиться
    & pnputil.exe /add-driver (Join-Path $dir '*.inf') /subdirs /install | Out-Null
    Rescan
    if (DeviceOk) { Finish 'catalog' }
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
      if ($hw -and $ids -contains $hw) { if (-not $u.EulaAccepted) { $u.AcceptEula() }; [void]$match.Add($u) }
    }
    if ($match.Count -gt 0) {
      Say 'wu_download'
      $dl = $session.CreateUpdateDownloader(); $dl.Updates = $match; [void]$dl.Download()
      Say 'wu_install'
      $inst = $session.CreateUpdateInstaller(); $inst.Updates = $match; [void]$inst.Install()
      Rescan
      if (DeviceOk) { Finish 'windows_update' }
    }
  }
  Say 'not_found'
} catch {
  Say 'error' @{ message = $_.Exception.Message }
}
exit 0
