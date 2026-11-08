# Встановлення драйвера принтера — з правами адміністратора (запускає printer-drivers.js, Windows питає дозвіл один раз).
# Лежить у папці програми (Program Files — змінити може лише адміністратор), тож підмінити його перед запуском не можна.
#   -ParamsB64   JSON у base64: { deviceId, name, port, ids, driverName, package, sha256, packageSource, method, model, printerDriver,
#                args, signers, windowsUpdate }
#   -StatusFile  куди писати стан: { step, method?, driver?, printer?, message? } — програма читає його й показує на сторінці
# Кроки: уже встановлений драйвер цієї моделі (driverName) → Windows ще раз шукає драйвер у себе → пакет (каталог Microsoft
# або сайт виробника: перевірка sha256; .inf через pnputil, Seagull — його DriverWizard, інсталятор виробника — тихо) → Windows Update.
# Готово — коли на порту принтера (port, напр. USB001) є принтер Windows.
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
    # пакет із каталогу Microsoft Update (.cab) або з сайту виробника (packageSource = vendor; програма вже перевірила підпис
    # виробника): .cab / .zip з .inf чи драйвером Seagull (method = inf / seagull) або сам інсталятор .exe (method = installer)
    $fromMs = [string]$P.packageSource -eq 'ms_catalog'
    $how = if ($fromMs) { 'ms_catalog' } else { 'vendor' }
    Say $(if ($fromMs) { 'ms_install' } else { 'vendor_install' })
    # копія — у папку, куди пише лише адміністратор; перевіряємо саме її
    $store = Join-Path $env:ProgramData 'EBox\printer-drivers'
    New-Item -ItemType Directory -Force -Path $store | Out-Null
    $ext = switch ([IO.Path]::GetExtension([string]$P.package).ToLowerInvariant()) { '.cab' { '.cab' } '.exe' { '.exe' } default { '.zip' } }
    $zip = Join-Path $store ('pkg-' + [guid]::NewGuid().ToString('N') + $ext)
    Copy-Item -LiteralPath $P.package -Destination $zip -Force
    $hash = (Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash.ToLowerInvariant()
    if ($hash -ne ([string]$P.sha256).ToLowerInvariant()) { Remove-Item -LiteralPath $zip -Force; throw 'Пакет драйвера пошкоджений (контрольна сума не збігається)' }
    if ($ext -eq '.exe') {
      # інсталятор виробника без .inf — у тихому режимі, який він сам підтримує; ще раз перевіряємо підпис виробника
      $sig = Get-AuthenticodeSignature -LiteralPath $zip
      $subj = [string]$sig.SignerCertificate.Subject
      if ($sig.Status -ne 'Valid' -or -not @($P.signers | Where-Object { $_ -and $subj -like "*$_*" }).Count) { Remove-Item -LiteralPath $zip -Force; throw "Інсталятор без підпису виробника ($($sig.Status))" }
      Log ("інсталятор виробника: " + ($subj -replace ',.*', '') + " " + (@($P.args) -join ' '))
      $proc = Start-Process -FilePath $zip -ArgumentList @($P.args) -Wait -PassThru
      Log ("інсталятор: код " + $proc.ExitCode)
      Remove-Item -LiteralPath $zip -Force -ErrorAction SilentlyContinue
      Rescan
      if ((Ready) -or ((DeviceOk) -and -not $P.port)) { Finish $how }
      if ($P.port) { Finish $how }   # драйвер з'явився, а принтера ще немає — створить Finish
    }
    $dir = Join-Path $store $hash.Substring(0, 16)
    if (Test-Path -LiteralPath $dir) { Remove-Item -LiteralPath $dir -Recurse -Force }
    if ($ext -eq '.cab') {
      New-Item -ItemType Directory -Force -Path $dir | Out-Null
      & "$env:windir\System32\expand.exe" $zip '-F:*' $dir | Out-Null
      if ($LASTEXITCODE -ne 0) { throw "Не вдалося розпакувати драйвер (expand: $LASTEXITCODE)" }
    } else { Expand-Archive -LiteralPath $zip -DestinationPath $dir -Force }
    Remove-Item -LiteralPath $zip -Force
    if ([string]$P.method -eq 'seagull') {
      # драйвер Seagull: ставить його власний DriverWizard — сертифікат видавця, файли моделей, монітори й сам принтер на порту
      $dw = Get-ChildItem -LiteralPath $dir -Recurse -Filter 'DriverWizard.exe' | Select-Object -First 1
      if (-not $dw) { throw 'У драйвері Seagull немає DriverWizard.exe' }
      $qname = if ($P.name) { [string]$P.name } else { [string]$P.model }
      if (Get-Printer -Name $qname -ErrorAction SilentlyContinue) { $qname = "$qname ($($P.port))" }
      $wargs = @('install', ('/name:"' + $qname + '"'), ('/model:"' + [string]$P.model + '"'), ('/port:"' + [string]$P.port + '"'))
      Log ("DriverWizard " + ($wargs -join ' '))
      $proc = Start-Process -FilePath $dw.FullName -ArgumentList $wargs -WorkingDirectory $dw.DirectoryName -Wait -PassThru -WindowStyle Hidden
      Log ("DriverWizard: код " + $proc.ExitCode)
      Rescan
      if (Ready) { Finish $how ([string]$P.model) }
      # DriverWizard лише встановив драйвер — принтер на порт додаємо самі
      if ($P.port -and (Get-PrinterDriver -Name ([string]$P.model) -ErrorAction SilentlyContinue)) {
        if (AddQueue ([string]$P.model)) { Finish $how ([string]$P.model) }
      }
      throw "DriverWizard не встановив «$($P.model)» (код $($proc.ExitCode))"
    }
    # Windows сама перевіряє підпис драйвера: непідписаний не встановиться
    $out = & pnputil.exe /add-driver (Join-Path $dir '*.inf') /subdirs /install
    Log ("pnputil (код $LASTEXITCODE): " + (($out | Where-Object { $_ }) -join ' / '))
    Rescan
    if ((Ready) -or ((DeviceOk) -and -not $P.port)) { Finish $how }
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
