/**
 * EBox для Windows (Electron).
 *
 * Три режими одного .exe:
 *   1) ВСТАНОВЛЕННЯ — запустили файл «EBox-Setup-….exe» (electron-builder portable: розпаковується
 *      в тимчасову папку й задає PORTABLE_EXECUTABLE_FILE) → своє вікно встановлення в стилі EBox
 *      (setup.html): копіює програму в %LOCALAPPDATA%\Programs\EBox (папка користувача — без дозволу адміністратора;
 *      у папку, куди пише лише адміністратор, — з дозволом Windows, UAC: копіює окремий процес, див. copyElevated),
 *      ярлики, запис у «Програми та компоненти» (HKCU);
 *   2) ВИДАЛЕННЯ — EBox.exe --uninstall (з «Програми та компоненти») → те саме вікно в режимі видалення;
 *   3) ПРОГРАМА — вікно без системної рамки: зверху своя шапка (titlebar.html, 36px, у стилі й темі
 *      EBox), під нею — сама програма (WebContentsView), тож уся вёрстка по висоті вікна лишається як є.
 *
 * Програма вантажиться з app://ebox/ (зібрана dist/): так у неї постійне джерело для localStorage,
 * а /dps-fs/* іде на фіскальний сервер ДПС (як server.js на сайті — без CORS).
 * Міст для сторінки (preload.cjs): window.ebox.printers (системні принтери, друк без вікна),
 * window.ebox.window (тема шапки; «Що робить хрестик?» — питання від програми) і window.ebox.system
 * (вкладка «Система»: запуск разом з Windows, запуск у треї, що робить хрестик вікна).
 * Значок у треї — завжди, поки програма працює: «Відкрити EBox» / «Вийти».
 */
const terminal = require('./terminal.cjs')
const { installerSigned, webSigned } = require('./update-sign.cjs')
const { app, BrowserWindow, Menu, Tray, crashReporter, powerMonitor, WebContentsView, dialog, ipcMain, nativeImage, nativeTheme, net, protocol, session, shell, screen } = require('electron')

/**
 * Дозволи сторінки (аудит 2026-12-06): Electron без обробника дає сторінці все — мікрофон, геолокацію, USB, MIDI…
 * Касі потрібні лише камера (сканер штрихкодів, без звуку), копіювання в буфер і повний екран.
 */
const ALLOWED_PERMISSIONS = new Set(['media', 'clipboard-sanitized-write', 'fullscreen'])
function restrictPermissions() {
  session.defaultSession.setPermissionRequestHandler((_wc, permission, callback, details) => {
    if (permission === 'media') return callback(!(details?.mediaTypes ?? []).includes('audio'))
    callback(ALLOWED_PERMISSIONS.has(permission))
  })
}
const { execFile, spawn } = require('node:child_process')
const fs = require('node:fs')
// копіювання програми — «сирою» файловою системою: інакше Electron бачить app.asar як папку
const ofs = require('original-fs')
const path = require('node:path')
const { pathToFileURL } = require('node:url')

const APP_NAME = 'EBox'
const TITLEBAR = 36
const DPS = 'https://fs.tax.gov.ua:8643/fs'
const DIST = path.join(__dirname, '..', 'dist')
const COLORS = { dark: '#09090b', light: '#fafafa' }

// журнал запуску для перевірки збірки (EBOX_LOG=файл); без змінної — нічого не пишемо
const log = (...args) => {
  if (process.env.EBOX_LOG) fs.appendFileSync(process.env.EBOX_LOG, `${new Date().toISOString()} ${args.join(' ')}\n`)
}
// збій головного процесу — у журнал і вікно помилки (crash.html, див. «вікно помилки й звіти розробнику»)
process.on('uncaughtException', (err) => onMainError(err, 'uncaughtException'))
process.on('unhandledRejection', (err) => onMainError(err, 'unhandledRejection'))
log('start', process.argv.join(' '))

// самоперевірка — окрема папка даних (не заважає встановленій EBox і не чіпає її дані)
if (process.env.EBOX_SELFTEST) app.setPath('userData', path.join(app.getPath('temp'), 'ebox-selftest'))

// app:// — «справжнє» джерело (fetch, localStorage, модулі), до ready
protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } },
])

// копіювання програми з правами адміністратора (папка в Program Files): ту саму EBox.exe з установника запускаємо через
// UAC з цим ключем (шлях до завдання — base64url) — див. copyElevated
const ELEVATED_ARG = '--ebox-elevated-copy='
// видалення старої копії з Program Files після переїзду в папку користувача (removeProgramFilesCopy) — без параметрів
const ELEVATED_REMOVE_ARG = '--ebox-elevated-remove'
const elevatedRemove = process.argv.includes(ELEVATED_REMOVE_ARG)
const elevatedJob = (() => {
  const arg = process.argv.find((a) => a.startsWith(ELEVATED_ARG))
  return arg ? Buffer.from(arg.slice(ELEVATED_ARG.length), 'base64url').toString('utf8') : ''
})()
if (elevatedJob || elevatedRemove) app.setPath('userData', path.join(app.getPath('temp'), 'ebox-elevated'))
const isUninstall = !elevatedJob && !elevatedRemove && process.argv.includes('--uninstall')
// запобіжник: EBox, що працює з папки, яку оновлюють, — завжди програма, не оновлювач
const samePath = (a, b) => Boolean(a && b) && path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase()
const isSetup =
  !elevatedJob &&
  !elevatedRemove &&
  !isUninstall && Boolean(process.env.PORTABLE_EXECUTABLE_FILE) && !samePath(path.dirname(process.execPath), process.env.EBOX_UPDATE_TARGET)
// установник і видалення — окремою кнопкою на панелі задач, зі своїм значком: з ідентифікатором програми Windows бере
// значок її ярлика зі свого кешу (у старої встановленої EBox — старий салатовий; власник 2026-12-04)
app.setAppUserModelId(isSetup || isUninstall ? 'app.ebox.setup' : 'app.ebox.desktop')
// знімки збоїв — лише на цьому комп’ютері (нікуди не надсилаються): за ними під час запуску видно, що минулого разу EBox
// упала цілком (checkLastRun → вікно помилки)
if (!elevatedJob && !elevatedRemove) crashReporter.start({ uploadToServer: false })

/* ---------- шляхи встановлення ---------- */

// EBOX_INSTALL_DIR — перевірка встановлення в тимчасову папку: тоді без ярликів і без запису в реєстр
const TEST_INSTALL = Boolean(process.env.EBOX_INSTALL_DIR)
// за замовчуванням — папка користувача %LOCALAPPDATA%\Programs\EBox: і встановлення, і кожне оновлення — без дозволу
// адміністратора (власник 2026-12-08: «почему при каждом обновлении нужно разрешение администратора» → «Папка пользователя»;
// так ставляться Discord, Slack, Telegram, VS Code). З 0.1.37 до 0.1.51 ставили в C:\Program Files (x86)\EBox (власник
// 2026-12-04) — туди без UAC не записати, тож така EBox під час оновлення переїжджає в папку користувача (performInstall),
// а стару копію прибирає один раз, з дозволом Windows (removeProgramFilesCopy). Інша своя папка — лишається.
const PROGRAM_FILES_X86 = process.env['ProgramFiles(x86)'] || process.env.ProgramFiles || 'C:\\Program Files (x86)'
// EBOX_TEST_OLD_DIR — перевірка переїзду: тимчасова папка замість Program Files
const PROGRAM_FILES_DIR = process.env.EBOX_TEST_OLD_DIR || path.join(PROGRAM_FILES_X86, APP_NAME)
const USER_DIR = path.join(process.env.LOCALAPPDATA || app.getPath('appData'), 'Programs', APP_NAME)
const INSTALL_DIR = process.env.EBOX_INSTALL_DIR || USER_DIR
const START_MENU_LNK = path.join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs', `${APP_NAME}.lnk`)
const DESKTOP_LNK = path.join(app.getPath('desktop'), `${APP_NAME}.lnk`)
// закріплена на панелі задач EBox
const PINNED_LNK = path.join(app.getPath('appData'), 'Microsoft', 'Internet Explorer', 'Quick Launch', 'User Pinned', 'TaskBar', `${APP_NAME}.lnk`)
// значок для ярликів — окремим файлом у папці програми, у назві — відбиток малюнка: новий значок = новий шлях, і Windows
// не бере старий зі свого кешу (так панель задач показувала салатовий значок 0.1.32 після переходу на індиго — власник 2026-12-04)
const ICON_FILE = (() => {
  try {
    const hash = require('node:crypto').createHash('sha1').update(fs.readFileSync(path.join(__dirname, 'icon.ico'))).digest('hex')
    return `${APP_NAME}-${hash.slice(0, 8)}.ico`
  } catch {
    return `${APP_NAME}.ico`
  }
})()
const UNINSTALL_LNK_NAME = `Видалити ${APP_NAME}.lnk`
// програма видалення в папці EBox (build/uninstaller/Uninstall.cs → package.json build.extraFiles)
// назва — просто Uninstall.exe, англійською (власник 2026-12-06: «просто анинсталер на анг сделай»)
const UNINSTALLER_NAME = 'Uninstall.exe'
/** Що запускає «Видалити» у списку Windows: Uninstall.exe, а якщо її немає — EBox.exe --uninstall (те саме вікно). */
const uninstallCommand = (dir) =>
  fs.existsSync(path.join(dir, UNINSTALLER_NAME)) ? `"${path.join(dir, UNINSTALLER_NAME)}"` : `"${path.join(dir, `${APP_NAME}.exe`)}" --uninstall`
const UNINSTALL_KEY = `HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\${APP_NAME}`

const run = (cmd, args, options = {}) =>
  new Promise((resolve, reject) => execFile(cmd, args, { windowsHide: true, ...options }, (err, out) => (err ? reject(err) : resolve(out))))

/**
 * Оточення для запуску САМОЇ програми з установника/оновлювача: без їхніх позначок
 * (PORTABLE_EXECUTABLE_* — «я установник», EBOX_UPDATE* — «я оновлювач»). Інакше щойно встановлена
 * EBox успадкує їх і знову стане оновлювачем, що чекає, поки закриється… вона сама.
 */
function appEnv() {
  const env = { ...process.env }
  for (const key of Object.keys(env)) if (/^(PORTABLE_EXECUTABLE_|EBOX_UPDATE)/i.test(key)) delete env[key]
  return env
}
/** Запустити встановлену EBox окремо від установника. */
function launchApp(exe) {
  spawn(exe, [], { detached: true, stdio: 'ignore', cwd: path.dirname(exe), env: appEnv() }).unref()
}

/* ---------- налаштування «Система» (на цьому комп’ютері) ---------- */

const DESKTOP_DEFAULTS = { autoStart: false, startInTray: true, closeAction: 'ask', autoUpdate: true }
const SETTINGS_FILE = () => path.join(app.getPath('userData'), 'desktop-settings.json')
function readSettings() {
  try {
    return { ...DESKTOP_DEFAULTS, ...JSON.parse(fs.readFileSync(SETTINGS_FILE(), 'utf8')) }
  } catch {
    return { ...DESKTOP_DEFAULTS }
  }
}
function writeSettings(next) {
  fs.mkdirSync(path.dirname(SETTINGS_FILE()), { recursive: true })
  fs.writeFileSync(SETTINGS_FILE(), JSON.stringify(next, null, 2))
}
/** Запуск разом з Windows (лише встановлена програма; у треї — з ключем --tray). */
function applyLoginItem(settings, exe = process.execPath) {
  if (!app.isPackaged || process.env.EBOX_SELFTEST) return
  app.setLoginItemSettings({ openAtLogin: Boolean(settings.autoStart), path: exe, args: settings.startInTray ? ['--tray'] : [] })
}

ipcMain.handle('system:get', () => readSettings())
ipcMain.handle('system:set', (_e, patch = {}) => {
  const next = { ...readSettings() }
  if (typeof patch.autoStart === 'boolean') next.autoStart = patch.autoStart
  if (typeof patch.startInTray === 'boolean') next.startInTray = patch.startInTray
  if (['ask', 'tray', 'quit'].includes(patch.closeAction)) next.closeAction = patch.closeAction
  if (typeof patch.autoUpdate === 'boolean') {
    next.autoUpdate = patch.autoUpdate
    // увімкнули — одразу завантажити знайдене оновлення
    if (patch.autoUpdate && updateState.status === 'available') downloadUpdate(true)
  }
  writeSettings(next)
  applyLoginItem(next)
  return next
})

/* ---------- оновлення програми ---------- */

/**
 * Оновлення: сервер EBox віддає /desktop/latest.json { version, file, size, sha512 } і сам установник.
 * Перевірка — через 15 с після запуску й кожні 4 год (і кнопкою «Перевірити оновлення»).
 * «Автоматично завантажувати» — нова версія вантажиться у фоні (папка тимчасових файлів), перевіряється
 * sha512 → стан 'ready' → програма показує сповіщення «Перезапустити». Не перезапустили — оновиться,
 * коли закриють програму (before-quit запускає тихе оновлення без повторного запуску).
 * Стан: { status: idle | checking | none | available | downloading | ready | error, version, progress, error, current }.
 */
const UPDATE_FEED = process.env.EBOX_UPDATE_FEED || 'https://ebox.org.ua/desktop/'
let updateState = { status: 'idle', current: app.getVersion() }
let updateFile = null
let installOnQuit = false

function setUpdateState(patch) {
  updateState = { ...updateState, ...patch, current: app.getVersion() }
  appView?.webContents.send('updates:state', updateState)
}

const newer = (a, b) => {
  const pa = String(a).split('.').map(Number)
  const pb = String(b).split('.').map(Number)
  for (let i = 0; i < 3; i += 1) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0)
  return false
}

let latestInfo = null
/** manual — перевірку запросили самі («Перевірити оновлення»): тоді й помилка зв’язку з сервером — у вікно помилки. */
async function checkForUpdates(manual = false) {
  if (['checking', 'downloading'].includes(updateState.status)) return updateState
  // уже завантажено — перевіряємо мовчки: вийшла ще новіша — вантажимо її замість цієї
  const readyVersion = updateState.status === 'ready' ? updateState.version : ''
  if (!readyVersion) setUpdateState({ status: 'checking', error: '' })
  try {
    const res = await net.fetch(new URL('latest.json', UPDATE_FEED).toString(), { cache: 'no-store' })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const info = await res.json()
    if (readyVersion && !newer(info?.version || '', readyVersion)) return updateState
    latestInfo = info
    if (readyVersion) {
      installOnQuit = false
      updateFile = null
      setUpdateState({ status: 'available' })
    }
    if (!latestInfo?.version || !newer(latestInfo.version, app.getVersion())) {
      setUpdateState({ status: 'none', version: latestInfo?.version || app.getVersion(), checkedAt: new Date().toISOString() })
      return updateState
    }
    setUpdateState({ status: 'available', version: latestInfo.version, size: latestInfo.size, checkedAt: new Date().toISOString() })
    if (readSettings().autoUpdate) downloadUpdate(manual)
  } catch (err) {
    // завантажене раніше оновлення готове й без інтернету — лишається «Перезапустити», а не помилка
    if (!readyVersion) setUpdateState({ status: 'error', error: 'Не вдалося перевірити оновлення — немає зв’язку з сервером' })
    // немає інтернету — не збій; сервер відповів помилкою — у вікно, якщо перевіряли самі
    if (manual && !isOffline(err)) {
      updateProblem({ title: 'Не вдалося перевірити оновлення', text: `Сервер оновлень EBox відповів помилкою. EBox працює на версії ${app.getVersion()}.`, what: `Перевірка оновлень: ${err?.message}`, err })
    }
  }
  return updateState
}

/** Назва файлу / папки з сервера оновлень — лише букви, цифри, «.», «-», «_» (аудит 2026-12-06: «../../…» з відповіді сервера стирало б чужі папки). */
const safeName = (name) => typeof name === 'string' && /^[\w.-]{1,120}$/.test(name) && name !== '.' && name !== '..'

async function downloadUpdate(manual = false) {
  if (!latestInfo || updateState.status === 'downloading' || updateState.status === 'ready') return
  const version = latestInfo.version
  // без контрольної суми чи з дивною назвою файлу — не завантажуємо (установник запуститься з правами користувача)
  if (!safeName(latestInfo.file) || !latestInfo.sha512) {
    setUpdateState({ status: 'error', error: 'Оновлення на сервері без контрольної суми — пропускаємо' })
    updateProblem({ text: `Оновлення ${version} на сервері без контрольної суми — його не встановлено. EBox працює на версії ${app.getVersion()}.`, what: `Оновлення ${version} без контрольної суми чи з неприпустимою назвою файлу` })
    return
  }
  // лише заверене ключем EBox (electron/update-sign.cjs): підмінений на сервері установник не ставимо (аудит 2026-12-08)
  if (!installerSigned(latestInfo)) {
    log('update unsigned', version)
    setUpdateState({ status: 'error', error: 'Оновлення без підпису EBox — не встановлюємо' })
    updateProblem({ text: `Оновлення ${version} не пройшло перевірку підпису — його не встановлено. EBox працює на версії ${app.getVersion()}.`, what: `Оновлення ${version} без підпису EBox` })
    return
  }
  // своя папка в даних програми (не %TEMP%\ebox-update — там вантажить оновлення стара EBox 1.x)
  const dir = path.join(app.getPath('userData'), 'updates')
  const target = path.join(dir, latestInfo.file)
  setUpdateState({ status: 'downloading', progress: 0, received: 0, size: latestInfo.size || 0 })
  try {
    fs.mkdirSync(dir, { recursive: true })
    // старі завантажені версії — геть
    for (const name of fs.readdirSync(dir)) if (name !== latestInfo.file) fs.rmSync(path.join(dir, name), { force: true })
    const res = await net.fetch(new URL(latestInfo.file, UPDATE_FEED).toString())
    if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`)
    const total = Number(res.headers.get('content-length')) || latestInfo.size || 0
    const hash = require('node:crypto').createHash('sha512')
    const out = fs.createWriteStream(target)
    // запис на диск не вдався (місце скінчилось, файл тримає антивірус) — це помилка завантаження:
    // контрольна сума рахується з мережі, тож без цієї перевірки обрізаний файл вважався б готовим
    let writeError = null
    out.on('error', (err) => {
      writeError = err
    })
    let received = 0
    let last = 0
    for await (const chunk of res.body) {
      if (writeError) throw writeError
      out.write(chunk)
      hash.update(chunk)
      received += chunk.length
      const progress = total ? Math.round((received / total) * 100) : 0
      if (progress !== last) {
        last = progress
        setUpdateState({ progress, received, size: total })
      }
    }
    await new Promise((resolve) => (writeError ? resolve() : out.end(resolve)))
    if (writeError) throw writeError
    if (fs.statSync(target).size !== received) throw new Error('size')
    if (hash.digest('base64') !== latestInfo.sha512) {
      fs.rmSync(target, { force: true })
      throw new Error('checksum')
    }
    updateFile = target
    installOnQuit = true
    setUpdateState({ status: 'ready', progress: 100 })
  } catch (err) {
    try {
      fs.rmSync(target, { force: true }) // недокачаний файл не лишаємо
    } catch {
      // файл зайнятий — прибереться під час наступного завантаження
    }
    setUpdateState({ status: 'error', error: 'Не вдалося завантажити оновлення — спробуйте ще раз' })
    noteCrash('update download failed', version, err?.message)
    // пошкоджений файл чи не записався на диск — завжди; обрив зв’язку — лише якщо завантажували самі
    const broken = err?.message === 'checksum' || diskError(err)
    if (broken || (manual && !isOffline(err))) {
      updateProblem({
        text: err?.message === 'checksum'
          ? `Оновлення ${version} завантажилось пошкодженим — його не встановлено. Спробуємо ще раз пізніше.`
          : diskError(err)
            ? `Оновлення ${version} не вдалося записати на диск (${err.code}). Перевірте, чи є вільне місце.`
            : `Оновлення ${version} не завантажилось. EBox працює на версії ${app.getVersion()}.`,
        what: `Завантаження оновлення ${version}: ${err?.code || err?.message}`,
        err,
      })
    }
  }
}

/** Запустити установник оновлення (launch — запустити EBox після оновлення) і вийти. */
function installUpdate(launch) {
  if (!updateFile || !fs.existsSync(updateFile)) return false
  installOnQuit = false
  const child = spawn(updateFile, [], {
    detached: true,
    stdio: 'ignore',
    env: { ...appEnv(), EBOX_UPDATE: '1', EBOX_UPDATE_TARGET: path.dirname(process.execPath), EBOX_UPDATE_LAUNCH: launch ? '1' : '0' },
  })
  // установник не запустився (антивірус забрав файл тощо) — у журнал; програма ще не вийшла — ще й вікно
  child.on('error', (err) => {
    noteCrash('update launch failed', err?.code, err?.message)
    if (!quitting) updateProblem({ text: `Не вдалося запустити встановлення оновлення ${updateState.version ?? ''}. EBox працює на версії ${app.getVersion()}.`, what: `Запуск установника: ${err?.code || err?.message}`, err })
  })
  child.unref()
  return true
}

ipcMain.handle('updates:get', () => updateState)
ipcMain.handle('updates:check', () => {
  checkWebUpdate(true) // і інтерфейс — без установника
  return checkForUpdates(true)
})
ipcMain.handle('updates:download', () => downloadUpdate(true))
ipcMain.handle('updates:install', () => {
  if (installUpdate(true)) {
    quitting = true
    app.quit()
  }
})

// не перезапустили зараз — оновлення встановиться, коли закриють програму
app.on('will-quit', () => {
  if (installOnQuit && app.isPackaged && !isSetup && !isUninstall) installUpdate(false)
})

/**
 * Нова версія — одразу: «живий» канал ${UPDATE_FEED}events (сервер шле версію при підключенні й
 * щойно вийде нова; новий випуск = перепідключення до нового сервера). Обірвався — знову через 5–60 с.
 * Запасна перевірка — кожні 30 хв і після сну комп’ютера.
 */
function listenUpdateEvents(delay = 5000) {
  const retry = () => setTimeout(() => listenUpdateEvents(Math.min(delay * 2, 60000)), delay)
  net
    .fetch(new URL('events', UPDATE_FEED).toString(), { headers: { Accept: 'text/event-stream' }, cache: 'no-store' })
    .then(async (res) => {
      if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`)
      delay = 5000
      let buffer = ''
      for await (const chunk of res.body) {
        buffer += Buffer.from(chunk).toString('utf8')
        let end
        buffer = buffer.replace(/\r\n/g, '\n')
        while ((end = buffer.indexOf('\n\n')) !== -1) {
          const block = buffer.slice(0, end)
          buffer = buffer.slice(end + 2)
          const data = block.split('\n').find((line) => line.startsWith('data:'))
          if (!data) continue
          // новий інтерфейс — без установника
          if (/^event: web$/m.test(block)) {
            log('web event', data.slice(5).trim())
            checkWebUpdate()
            continue
          }
          if (!/^event: version$/m.test(block)) continue
          const { version } = JSON.parse(data.slice(5))
          log('update event', version)
          const known = updateState.status === 'ready' || updateState.status === 'downloading' ? updateState.version : app.getVersion()
          if (version && newer(version, known)) checkForUpdates()
        }
      }
      throw new Error('closed')
    })
    .catch(retry)
}

function startUpdateChecks() {
  if (!app.isPackaged && !process.env.EBOX_SELFTEST_EVENTS) return
  if (process.env.EBOX_SELFTEST && !process.env.EBOX_SELFTEST_EVENTS) return
  const checkAll = () => {
    checkForUpdates()
    checkWebUpdate()
  }
  setTimeout(checkAll, 3000)
  setInterval(checkAll, 30 * 60 * 1000)
  powerMonitor.on('resume', () => setTimeout(checkAll, 5000))
  listenUpdateEvents()
}

/* ---------- оновлення ІНТЕРФЕЙСУ без установника ----------
 * Програма = «оболонка» (electron/, оновлюється установником) + інтерфейс (dist/, сайт). Інтерфейс
 * оновлюється окремо: сервер має /desktop/web.json (dist/web-manifest.json: id, shell, файли з sha256);
 * id не той, що в нас, і shell ≤ нашої (SHELL) → завантажуємо в userData/web/<id> (однакові файли —
 * копією з того, що вже є, решту — з сайту, кожен із перевіркою sha256; спершу в <id>.part, потім
 * перейменування) → ОДРАЗУ тихо перезавантажуємо вікно з новим інтерфейсом (без кнопок і сповіщень;
 * перемикач автозавантаження — лише для установника). Без інтернету — працює те, що є. Програму оновили установником — завантажене прибираємо
 * (у новій програмі інтерфейс і так свіжий).
 */
const SHELL = require('../package.json').desktopShell ?? 1
const WEB_ROOT = () => path.join(app.getPath('userData'), 'web')
const WEB_STATE = () => path.join(WEB_ROOT(), 'state.json') // { app, active, pending }
let webActiveDir = null // звідки зараз віддаємо інтерфейс (null — вбудований dist/)
let webState = { status: 'idle' } // idle | downloading | ready | error
let webBusy = false

const readJson = (file) => {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    return null
  }
}
const sha256 = (data) => require('node:crypto').createHash('sha256').update(data).digest('hex')
const webManifestOf = (dir) => readJson(path.join(dir, 'web-manifest.json'))

function writeWebState(patch) {
  fs.mkdirSync(WEB_ROOT(), { recursive: true })
  fs.writeFileSync(WEB_STATE(), JSON.stringify({ ...(readJson(WEB_STATE()) || {}), ...patch, app: app.getVersion() }))
}

/** Під час запуску: завантажений інтерфейс (новий → активний), якщо він для цієї версії програми. */
function initWebBundle() {
  try {
    const state = readJson(WEB_STATE())
    if (!state) return
    if (state.app !== app.getVersion()) {
      fs.rmSync(WEB_ROOT(), { recursive: true, force: true })
      return
    }
    // завантажений інтерфейс, старіший за вбудований (так було до 0.1.47: сайт старіший за збірку програми), — не беремо
    const builtIn = Date.parse(webManifestOf(DIST)?.builtAt ?? '')
    const newer = (x) => !Number.isFinite(builtIn) || Date.parse(webManifestOf(path.join(WEB_ROOT(), x))?.builtAt ?? '') > builtIn
    const id = [state.pending, state.active].find((x) => safeName(x) && newer(x)) ?? null
    const dir = id && path.join(WEB_ROOT(), id)
    if (dir && fs.existsSync(path.join(dir, 'index.html'))) {
      webActiveDir = dir
      writeWebState({ active: id, pending: null })
    }
    // старі завантажені інтерфейси — геть
    for (const name of fs.readdirSync(WEB_ROOT())) {
      if (name !== 'state.json' && name !== id) fs.rmSync(path.join(WEB_ROOT(), name), { recursive: true, force: true })
    }
  } catch (err) {
    log('web init', err.message)
    webActiveDir = null
  }
}

/** Інтерфейс, що зараз працює: { id, builtAt }. */
const activeWeb = () => {
  const manifest = webManifestOf(webActiveDir || DIST)
  return { id: manifest?.id ?? null, builtAt: manifest?.builtAt ?? null }
}

function setWebState(patch) {
  webState = { ...webState, ...patch }
  appView?.webContents.send('web:state', { ...webState, active: activeWeb() })
}

/** Перевірити й завантажити новий інтерфейс. manual — натиснули «Перевірити оновлення» (ігнорує вимкнене автозавантаження). */
async function checkWebUpdate(manual = false) {
  if (webBusy) return
  webBusy = true
  try {
    const res = await net.fetch(new URL('web.json', UPDATE_FEED).toString(), { cache: 'no-store' })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const manifest = await res.json()
    const pending = readJson(WEB_STATE())?.pending
    if (!manifest?.id || manifest.id === activeWeb().id || manifest.id === pending) return
    if (!safeName(manifest.id) || !Array.isArray(manifest.files)) throw new Error('bad manifest')
    // лише заверений ключем EBox інтерфейс (electron/update-sign.cjs): у підписі й sha256 кожного файлу, і builtAt —
    // підмінений на сервері інтерфейс чи старий заверений замість нового не завантажуємо (аудит 2026-12-08)
    if (!webSigned(manifest)) {
      log('web unsigned', manifest.id)
      updateProblem({ text: 'Нова версія інтерфейсу EBox не пройшла перевірку підпису — її не встановлено. EBox працює далі на поточній.', what: `Інтерфейс ${manifest.id} без підпису EBox` })
      return
    }
    // лише НОВІШИЙ інтерфейс: у кожній збірці програми вбудовано свіжий dist/, а на сайті може бути старіший — тоді це
    // не «нова версія», а відкат (власник 2026-12-06: «после обновления программы … всегда так при этом мы не обновляем сайт»)
    const activeBuilt = Date.parse(activeWeb().builtAt ?? '')
    if (Number.isFinite(activeBuilt) && !(Date.parse(manifest.builtAt ?? '') > activeBuilt)) {
      log('web older than active', manifest.id, manifest.builtAt)
      return
    }
    // інтерфейсу потрібна новіша програма — прийде разом з нею (установником)
    if ((manifest.shell ?? 1) > SHELL) {
      log('web needs shell', manifest.shell, 'have', SHELL)
      return
    }
    log('web update', manifest.id)
    setWebState({ status: 'downloading', id: manifest.id, builtAt: manifest.builtAt })
    const dir = path.join(WEB_ROOT(), manifest.id)
    const tmp = `${dir}.part`
    fs.rmSync(tmp, { recursive: true, force: true })
    const origin = new URL('/', UPDATE_FEED)
    const local = [webActiveDir, DIST].filter(Boolean)
    for (const file of manifest.files) {
      const parts = String(file.path).split('/')
      if (parts.some((p) => !p || p === '.' || p === '..')) throw new Error(`bad path ${file.path}`)
      let data = null
      // такий самий файл уже є (у вбудованому чи завантаженому інтерфейсі) — копіюємо
      for (const base of local) {
        const from = path.join(base, ...parts)
        if (fs.existsSync(from) && fs.statSync(from).size === file.size) {
          const buf = fs.readFileSync(from)
          if (sha256(buf) === file.sha256) {
            data = buf
            break
          }
        }
      }
      if (!data) {
        const got = await net.fetch(new URL(parts.map(encodeURIComponent).join('/'), origin).toString(), { cache: 'no-store' })
        if (!got.ok) throw new Error(`HTTP ${got.status} ${file.path}`)
        data = Buffer.from(await got.arrayBuffer())
        if (sha256(data) !== file.sha256) throw new Error(`checksum ${file.path}`)
      }
      const to = path.join(tmp, ...parts)
      fs.mkdirSync(path.dirname(to), { recursive: true })
      fs.writeFileSync(to, data)
    }
    fs.writeFileSync(path.join(tmp, 'web-manifest.json'), JSON.stringify(manifest))
    fs.rmSync(dir, { recursive: true, force: true })
    fs.renameSync(tmp, dir)
    writeWebState({ pending: manifest.id })
    log('web ready', manifest.id)
    // САМІ НЕ ПЕРЕЗАВАНТАЖУЄМО (власник 2026-12-06: «бесит иногда программа после запуска сама обновляет страницу»):
    // сторінка показує сповіщення «Вийшла нова версія EBox» з «Оновити» (web:apply); не оновили — візьмемо під час наступного запуску
    setWebState({ status: 'ready', id: manifest.id, builtAt: manifest.builtAt })
  } catch (err) {
    log('web update failed', err.message)
    noteCrash('web update failed', err?.message)
    if (webState.status === 'downloading') setWebState({ status: 'error' })
    // пошкоджений файл чи неправильний опис — завжди; немає зв’язку — лише якщо оновлювали самі
    if (/^(checksum|bad )/.test(err?.message ?? '') || diskError(err) || (manual && !isOffline(err))) {
      updateProblem({ text: 'Нову версію інтерфейсу EBox не вдалося завантажити — її не встановлено. EBox працює далі на поточній.', what: `Оновлення інтерфейсу: ${err?.code || err?.message}`, err })
    }
  } finally {
    webBusy = false
  }
}

/** Застосувати завантажений інтерфейс зараз: перезавантажити вікно (за секунду). */
function applyWebUpdate() {
  const pending = readJson(WEB_STATE())?.pending
  const dir = pending && path.join(WEB_ROOT(), pending)
  if (!dir || !fs.existsSync(path.join(dir, 'index.html'))) return false
  webActiveDir = dir
  writeWebState({ active: pending, pending: null })
  webState = { status: 'idle' }
  appView?.webContents.reloadIgnoringCache()
  return true
}

ipcMain.handle('web:get', () => ({ ...webState, active: activeWeb() }))
ipcMain.handle('web:apply', () => applyWebUpdate())
ipcMain.handle('web:download', () => checkWebUpdate(true))

/* ---------- вікно помилки й звіти розробнику ---------- */

/*
 * Серйозний збій → окреме вікно в стилі EBox (crash.html; власник 2026-12-08: «если программа вылетает, не успешно обновляется
 * и т.д. будет выскакивать новое системное окно … с ошибкой и возможностью отправить разработчику или закрыть», варіант C):
 * що сталося, технічні дані, «Що ви робили перед помилкою?», «Закрити» / «Надіслати розробнику» (+ «Перезапустити»,
 * якщо програма не запустилась). Самостійна сторінка — показується й тоді, коли інтерфейс не завантажився.
 *
 * Вікно — лише для того, що людина помітила чи має знати:
 *   - збій головного процесу (необроблений виняток, відмова промісу);
 *   - збій сторінки програми (crashed, oom, launch-failed…), зависання на 15 с (її перезапускаємо); 3 збої за 2 хв —
 *     «EBox не вдається відкрити» з «Перезапустити»;
 *   - інтерфейс не завантажився чи за 20 с так і не з’явився — «EBox не запустилась» з «Перезапустити»;
 *   - минулого разу EBox упала цілком (є свіжий знімок збою Crashpad, а чистого виходу не було);
 *   - оновлення: без підпису / контрольної суми, пошкоджене, не записалось на диск — завжди; сервер не відповів —
 *     лише якщо перевіряли самі («Перевірити оновлення»); тихе оновлення не вдалось; установник не запустився.
 * Лише в журнал (ebox-crash.log): падіння відеокарти й службових процесів (Chromium піднімає їх сам), «killed» (закрили з
 * диспетчера, вимикають комп’ютер), немає інтернету.
 * Одне вікно за раз (новий збій оновлює текст); той самий збій — не частіше разу на 10 хв, те саме оновлення — раз за запуск.
 *
 * Звіт іде ЛИШЕ за кнопкою «Надіслати розробнику»: POST /api/client-errors, kind 'desktop' (server/client-errors.js) — версія,
 * оболонка, інтерфейс, Windows, пам’ять, опис і стек, останні рядки ebox-crash.log, коментар. Шлях до папки користувача, токени,
 * e-mail і телефони вирізаються (scrub); знімок пам’яті (minidump) не надсилаємо. Немає зв’язку — звіт лежить у
 * userData/crash-reports і йде під час запуску та кожні 5 хв (не більше 20, старші 7 днів — геть).
 */
const CRASH_REPEAT_MS = 10 * 60 * 1000
const REPORTS_DIR = () => path.join(app.getPath('userData'), 'crash-reports')
const REPORT_URL = process.env.EBOX_REPORT_URL || new URL('/api/client-errors', UPDATE_FEED).toString()
const RUN_MARK = () => path.join(app.getPath('userData'), 'running.json')
let crashWindow = null
let crashInfo = null
const crashSeen = new Map() // ключ збою → коли показали

/** Немає зв’язку (інтернет, DNS, обрив) — не збій програми. */
const isOffline = (err) => /net::ERR_(INTERNET_DISCONNECTED|NAME_NOT_RESOLVED|NAME_RESOLUTION_FAILED|NETWORK_CHANGED|NETWORK_ACCESS_DENIED|ADDRESS_UNREACHABLE|CONNECTION_\w+|TIMED_OUT|PROXY_\w+|TUNNEL_CONNECTION_FAILED|SSL_PROTOCOL_ERROR)|TimeoutError|aborted/i.test(`${err?.name} ${err?.message}`)
/** Помилка диска (немає місця, файл тримає антивірус, немає доступу): ENOSPC, EBUSY, EPERM… */
const diskError = (err) => /^E[A-Z]{2,}$/.test(String(err?.code ?? ''))

/** Прибрати зі звіту особисте: папку користувача (і коротке ім’я 8.3), Bearer і довгі токени, e-mail, телефони. */
function scrub(text) {
  return String(text ?? '')
    .replace(/[a-z]:[\\/]+users[\\/]+[^\\/\s'"`]+/gi, '%USERPROFILE%')
    .replace(/Bearer\s+[\w.~+/=-]+/gi, 'Bearer …')
    .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, '…@…')
    .replace(/(?<![\d-])(\+?38)?0\d{9}(?!\d)/g, '…')
    .replace(/(?<![\w-])[\w-]{32,}(?![\w-])/g, '…')
}

/** Останні рядки ebox-crash.log (кожен до 300 знаків). */
function crashLogTail(lines = 30) {
  try {
    const text = fs.readFileSync(path.join(app.getPath('userData'), 'ebox-crash.log'), 'utf8')
    return text.trimEnd().split('\n').slice(-lines).map((line) => line.slice(0, 300)).join('\n')
  } catch {
    return ''
  }
}

/** «EBox 0.1.51 · оболонка 2 · інтерфейс <id> (<дата>)» і «Windows 11 Pro 10.0.26300 x64 · пам’ять: вільно X з Y ГБ». */
function versionLine() {
  let web = {}
  try {
    web = activeWeb()
  } catch {
    // ще не відомо
  }
  return `EBox ${app.getVersion()} · оболонка ${SHELL} · інтерфейс ${web.id ?? 'вбудований'}${web.builtAt ? ` (${web.builtAt})` : ''}`
}
function systemLine() {
  const os = require('node:os')
  const gb = (kb) => (kb / 1048576).toFixed(1).replace('.', ',')
  const mem = process.getSystemMemoryInfo?.()
  return `${os.version?.() || os.type()} ${os.release()} ${process.arch}${mem ? ` · пам’ять: вільно ${gb(mem.free)} з ${gb(mem.total)} ГБ` : ''}`
}

/** Що бачить вікно (crash:get): без внутрішніх полів. */
const crashView = () =>
  crashInfo && { kind: crashInfo.kind, page: crashInfo.page, title: crashInfo.title, text: crashInfo.text, details: crashInfo.details, restart: crashInfo.restart, theme }

/**
 * Показати вікно помилки. info: { kind: crash | start | update | last, page, title, text, what (коротко, що сталося),
 * stack (подробиці), restart (кнопка «Перезапустити»), once (раз за запуск — для оновлень) }.
 */
function showCrashWindow(info) {
  try {
    if (elevatedJob || elevatedRemove) return
    // самоперевірка збірки — без вікон, хіба що перевіряємо саме їх (EBOX_SELFTEST_CRASH)
    if (process.env.EBOX_SELFTEST && !process.env.EBOX_SELFTEST_CRASH) return
    if (!app.isReady()) return void app.whenReady().then(() => showCrashWindow(info))
    const key = `${info.kind}|${info.what}`
    const now = Date.now()
    if (crashSeen.has(key) && (info.once || now - crashSeen.get(key) < CRASH_REPEAT_MS)) return
    crashSeen.set(key, now)
    const details = [info.what, versionLine(), systemLine(), scrub(String(info.stack ?? '').slice(0, 1500)), '— журнал —', scrub(crashLogTail())]
      .filter(Boolean)
      .join('\n')
    // у журнал — після того, як узяли його хвіст (інакше звіт двічі каже те саме)
    noteCrash('crash window', info.kind, String(info.what).replace(/\s+/g, ' ').slice(0, 200))
    crashInfo = { page: 'Помилка', restart: false, ...info, details, at: new Date().toISOString() }
    if (crashWindow && !crashWindow.isDestroyed()) {
      crashWindow.webContents.send('crash:update', crashView())
      crashWindow.show()
      crashWindow.focus()
      return
    }
    // над вікном програми, якщо воно на екрані (не над вікном оновлення: його ховаємо, а з ним сховалось би й це): по центру нього й не губиться за ним
    const owner = [mainWindow].find((w) => w && !w.isDestroyed() && w.isVisible() && !w.isMinimized())
    crashWindow = new BrowserWindow({
      width: 600,
      height: 420,
      useContentSize: true,
      resizable: false,
      maximizable: false,
      fullscreenable: false,
      frame: false,
      show: false,
      parent: owner,
      backgroundColor: COLORS[theme],
      title: 'EBox — помилка',
      icon: path.join(__dirname, 'icon.ico'),
      webPreferences: { preload: path.join(__dirname, 'crash-preload.cjs'), contextIsolation: true, sandbox: true },
    })
    crashWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    crashWindow.webContents.on('will-navigate', (event) => event.preventDefault())
    crashWindow.loadFile(path.join(__dirname, 'crash.html'))
    crashWindow.once('ready-to-show', () => {
      crashWindow.show()
      crashWindow.focus()
      if (!owner) crashWindow.flashFrame(true)
    })
    crashWindow.on('closed', () => {
      crashWindow = null
    })
  } catch (err) {
    log('crash window failed', err && err.stack)
  }
}

/** Збій головного процесу: необроблений виняток / відмова промісу. */
function onMainError(err, how) {
  log(how, err && err.stack)
  try {
    noteCrash(how, String(err?.message ?? err).replace(/\s+/g, ' ').slice(0, 300))
  } catch {
    // ще надто рано для журналу
  }
  showCrashWindow({
    kind: 'crash',
    title: 'Сталася помилка в EBox',
    text: 'Програма працює далі. Якщо щось поводиться дивно — закрийте й запустіть її знову.',
    what: `${how}: ${err?.name ?? 'Error'}: ${String(err?.message ?? err).slice(0, 300)}`,
    stack: err?.stack ?? '',
  })
}

/** Не вдалося оновити (програму чи інтерфейс): вікно раз за запуск для того самого. */
function updateProblem({ title = 'Не вдалося оновити EBox', text, what, err }) {
  showCrashWindow({ kind: 'update', page: 'Оновлення', title, text, what, stack: err?.stack ?? '', once: true })
}

/** Записати звіт у чергу й спробувати надіслати: 'sent' — дійшов, 'queued' — піде, щойно буде зв’язок. */
async function sendCrashReport(comment) {
  if (!crashInfo) throw new Error('Немає звіту')
  const report = {
    kind: 'desktop',
    message: `${crashInfo.title}: ${crashInfo.what}`.slice(0, 500),
    stack: crashInfo.details.slice(0, 4000),
    url: `desktop:${crashInfo.kind}`,
    version: `${app.getVersion()} · shell ${SHELL} · web ${(() => {
      try {
        return activeWeb().id ?? '—'
      } catch {
        return '—'
      }
    })()}`.slice(0, 100),
    device: { os: systemLine(), at: crashInfo.at, comment: scrub(String(comment ?? '').slice(0, 500)) },
  }
  fs.mkdirSync(REPORTS_DIR(), { recursive: true })
  const file = path.join(REPORTS_DIR(), `${Date.now()}-${process.pid}.json`)
  fs.writeFileSync(file, JSON.stringify(report))
  noteCrash('report queued', crashInfo.kind)
  return (await postReport(file)) ? 'sent' : 'queued'
}

/** Надіслати один звіт з черги: true — сервер прийняв (файл геть); false — немає зв’язку / сервер зайнятий (лишається). */
async function postReport(file) {
  const body = fs.readFileSync(file, 'utf8')
  let res
  try {
    res = await net.fetch(REPORT_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, cache: 'no-store', signal: AbortSignal.timeout(15000) })
  } catch (err) {
    log('report not sent', err?.message)
    return false
  }
  if (res.ok) {
    fs.rmSync(file, { force: true })
    noteCrash('report sent')
    return true
  }
  // сервер відкинув звіт як хибний — тримати його в черзі марно
  if (res.status >= 400 && res.status < 500 && res.status !== 408 && res.status !== 429) {
    fs.rmSync(file, { force: true })
    throw new Error(`HTTP ${res.status}`)
  }
  return false
}

/** Дослати звіти з черги (під час запуску й кожні 5 хв): не більше 20, старші 7 днів — геть; немає зв’язку — решту пізніше. */
let flushingReports = false
async function flushReports() {
  if (flushingReports) return
  flushingReports = true
  try {
    const dir = REPORTS_DIR()
    if (!fs.existsSync(dir)) return
    const files = fs.readdirSync(dir).filter((name) => /^[\w-]+\.json$/.test(name)).sort()
    for (const [i, name] of files.entries()) {
      const file = path.join(dir, name)
      if (i < files.length - 20 || Date.now() - fs.statSync(file).mtimeMs > 7 * 24 * 3600 * 1000) {
        fs.rmSync(file, { force: true })
        continue
      }
      const sent = await postReport(file).catch(() => true) // відкинутий сервером уже прибрано — далі
      if (!sent) break
    }
  } catch (err) {
    log('reports flush', err?.message)
  } finally {
    flushingReports = false
  }
}

ipcMain.handle('crash:get', () => crashView())
ipcMain.handle('crash:send', (event, comment) => {
  if (event.sender !== crashWindow?.webContents) throw new Error('Недоступно')
  return sendCrashReport(comment)
})
ipcMain.on('crash:close', () => crashWindow?.close())
ipcMain.on('crash:minimize', () => crashWindow?.minimize())
ipcMain.on('crash:restart', (event) => {
  if (event.sender !== crashWindow?.webContents) return
  noteCrash('restart from crash window')
  app.relaunch()
  app.exit(0)
})

/*
 * «Минулого разу EBox аварійно закрилась»: під час запуску пишемо позначку running.json (видаляється під час чистого виходу).
 * Позначка лишилась і є знімок збою Crashpad, новіший за неї, — головний процес упав цілком (сторінку ми б перезапустили самі).
 * Без знімка — вимкнули світло чи комп’ютер, це не збій. Збої сторінки й відеокарти під час роботи позначка пам’ятає
 * (handled), щоб їхні знімки не прийняти за падіння програми.
 */
function crashDumps(since) {
  const found = []
  const walk = (dir, depth) => {
    let entries = []
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory() && depth < 2) walk(full, depth + 1)
      else if (entry.name.endsWith('.dmp')) {
        const stat = fs.statSync(full)
        if (stat.mtimeMs > since) found.push({ name: entry.name, size: stat.size, at: stat.mtimeMs })
      }
    }
  }
  walk(app.getPath('crashDumps'), 0)
  return found.sort((a, b) => b.at - a.at)
}
function markRunning(patch = {}) {
  try {
    fs.writeFileSync(RUN_MARK(), JSON.stringify({ ...(readJson(RUN_MARK()) || {}), ...patch }))
  } catch {
    // позначка — не головне
  }
}
let pendingCrash = null // «Минулого разу…» — чекає на вікно програми
function checkLastRun() {
  const mark = readJson(RUN_MARK())
  fs.mkdirSync(path.dirname(RUN_MARK()), { recursive: true })
  fs.writeFileSync(RUN_MARK(), JSON.stringify({ at: Date.now(), version: app.getVersion() }))
  app.on('will-quit', () => fs.rmSync(RUN_MARK(), { force: true }))
  if (!mark?.at) return
  const dumps = crashDumps(Math.max(mark.at, (mark.handled ?? 0) + 10000))
  if (!dumps.length) return
  noteCrash('last run crashed', mark.version, dumps[0].name)
  // показуємо, коли з’явиться вікно програми (над ним; інакше воно відкрилось би згори й сховало це) — див. createMainWindow
  pendingCrash = {
    kind: 'last',
    title: 'Минулого разу EBox аварійно закрилась',
    text: 'Дані на цьому комп’ютері збережені. Надішліть звіт — так ми швидше знайдемо причину.',
    what: `Програма ${mark.version ?? ''} закрилась через збій`,
    stack: `minidump ${dumps[0].name} · ${dumps[0].size} байт · ${new Date(dumps[0].at).toISOString()}${dumps.length > 1 ? ` (+${dumps.length - 1})` : ''}`,
  }
}

/* ---------- значок у треї ---------- */

let tray = null
let quitting = false
app.on('before-quit', () => {
  quitting = true
})

function showMainWindow() {
  if (!mainWindow) return
  if (mainWindow.isMinimized()) mainWindow.restore()
  mainWindow.show()
  mainWindow.focus()
}

function createTray() {
  // .ico — Windows сам бере потрібний розмір (16/20/24 px залежно від масштабу)
  tray = new Tray(path.join(__dirname, 'icon.ico'))
  tray.setToolTip(APP_NAME)
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'Відкрити EBox', click: showMainWindow },
      { type: 'separator' },
      { label: 'Вийти', click: () => app.quit() },
    ])
  )
  tray.on('click', showMainWindow)
  tray.on('double-click', showMainWindow)
}

/* ---------- вікно програми ---------- */

const STATE_FILE = () => path.join(app.getPath('userData'), 'window-state.json')
function readState() {
  try {
    return JSON.parse(fs.readFileSync(STATE_FILE(), 'utf8'))
  } catch {
    return {}
  }
}
function saveState(win) {
  try {
    const bounds = win.getNormalBounds()
    fs.writeFileSync(STATE_FILE(), JSON.stringify({ bounds, maximized: win.isMaximized() }))
  } catch {
    // не вдалося — наступного разу вікно стандартного розміру
  }
}

let mainWindow = null
let appView = null
let theme = nativeTheme.shouldUseDarkColors ? 'dark' : 'light'

function layoutView() {
  if (!mainWindow || !appView) return
  const [width, height] = mainWindow.getContentSize()
  appView.setBounds({ x: 0, y: TITLEBAR, width, height: Math.max(0, height - TITLEBAR) })
}

/*
 * Чорний екран (власник 2026-12-03: «іноді просто чорний екран, допомагає лише закрити й запустити знову»): вміст вікна
 * (WebContentsView) перестає малюватись, коли падає графічний процес Chromium, процес сторінки чи після сну / розгортання з трею —
 * назва вікна ще оновлюється, а саме вікно чорне. Відновлюємо самі: перемалювати й, якщо треба, перезавантажити сторінку
 * (кошик, зміна й черга синхронізації — у сховищі, нічого не губиться). Ctrl+Shift+R — те саме вручну.
 */
function repaintView() {
  if (!appView || appView.webContents.isDestroyed()) return
  layoutView()
  appView.webContents.invalidate()
}
/*
 * Журнал падінь — ЗАВЖДИ, у %APPDATA%/EBox/ebox-crash.log (до 256 КБ), щоб наступного разу було видно, чому згасло вікно
 * (oom — забракло пам’яті, crashed — збій, killed — процес вбила система чи інша програма, launch-failed — не запустився).
 */
function noteCrash(...args) {
  log(...args)
  try {
    const file = path.join(app.getPath('userData'), 'ebox-crash.log')
    if (fs.existsSync(file) && fs.statSync(file).size > 256 * 1024) fs.rmSync(file, { force: true })
    const mem = process.getSystemMemoryInfo?.()
    fs.appendFileSync(file, `${new Date().toISOString()} v${app.getVersion()} ${args.join(' ')}${mem ? ` free=${Math.round(mem.free / 1024)}MB` : ''}\n`)
  } catch {
    /* журнал — не головне */
  }
}
function reloadView(reason) {
  if (!appView || appView.webContents.isDestroyed()) return
  noteCrash('reload view', reason)
  layoutView()
  const wc = appView.webContents
  // сторінка без запису в історії (впала ще під час першого завантаження) — завантажити наново
  if (wc.getURL()) wc.reload()
  else wc.loadURL(process.env.EBOX_DEV_URL || 'app://ebox/index.html')
}
let recoveryWired = false
function wireRecovery() {
  if (recoveryWired) return
  recoveryWired = true
  // графічний процес упав — Chromium підніме новий, але вже показана сторінка лишається чорною, поки її не перезавантажити
  app.on('child-process-gone', (_e, details) => {
    noteCrash('child gone', details.type, details.reason, details.exitCode)
    markRunning({ handled: Date.now() }) // знімок цього збою — не «програма впала» під час наступного запуску
    if (details.type === 'GPU') setTimeout(() => reloadView('gpu ' + details.reason), 800)
  })
  // сторож: раз на 5 с — процес сторінки мертвий, а подію пропустили, — перезавантажити
  setInterval(() => {
    if (!quitting && appView && !appView.webContents.isDestroyed() && appView.webContents.isCrashed()) reloadView('watchdog')
  }, 5000)
  // після сну, розблокування й зміни екранів — перемалювати
  for (const ev of ['resume', 'unlock-screen']) powerMonitor.on(ev, () => setTimeout(repaintView, 1000))
  screen.on('display-metrics-changed', () => setTimeout(repaintView, 300))
  screen.on('display-added', () => setTimeout(repaintView, 300))
  screen.on('display-removed', () => setTimeout(repaintView, 300))
}

/*
 * Збій сторінки програми → вікно помилки. «killed» (закрили з диспетчера, вимикають комп’ютер) і «clean-exit» — не збій; сторінку,
 * яку ми самі перезапустили через зависання, вікно вже показало. 3 збої за 2 хв — «EBox не вдається відкрити».
 */
let hangKilledAt = 0
let lastPageGoneAt = 0
const pageCrashes = []
function onPageGone(details) {
  lastPageGoneAt = Date.now()
  if (Date.now() - hangKilledAt < 5000) return
  if (['killed', 'clean-exit'].includes(details.reason)) return
  const now = Date.now()
  pageCrashes.push(now)
  while (pageCrashes.length && now - pageCrashes[0] > 120000) pageCrashes.shift()
  const what = details.reason === 'oom' ? 'Забракло пам’яті комп’ютера (oom)' : `Збій сторінки програми (${details.reason}, код ${details.exitCode})`
  const stack = `render-process-gone: ${details.reason} (${details.exitCode})${pageCrashes.length > 1 ? ` · ${pageCrashes.length} за 2 хв` : ''}`
  if (pageCrashes.length >= 3) {
    return showCrashWindow({
      kind: 'start',
      title: 'EBox не вдається відкрити',
      text: 'Сторінка програми падає знову й знову. Перезапустіть EBox — дані на цьому комп’ютері збережені.',
      what,
      stack,
      restart: true,
    })
  }
  showCrashWindow({
    kind: 'crash',
    title: 'EBox несподівано перезапустилась',
    text: details.reason === 'oom'
      ? 'Комп’ютеру забракло пам’яті. Кошик, зміна й черга синхронізації збережені — закрийте зайві програми й працюйте далі.'
      : 'Кошик, зміна й черга синхронізації збережені — можна працювати далі.',
    what,
    stack,
  })
}

function sendToTitlebar(channel, value) {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, value)
}

function createMainWindow() {
  const state = readState()
  const visible = state.bounds && screen.getAllDisplays().some((d) => {
    const a = d.workArea
    return state.bounds.x < a.x + a.width && state.bounds.x + state.bounds.width > a.x && state.bounds.y < a.y + a.height && state.bounds.y + state.bounds.height > a.y
  })
  mainWindow = new BrowserWindow({
    ...(visible ? state.bounds : { width: 1366, height: 800 }),
    minWidth: 360,
    minHeight: 480,
    frame: false,
    show: false,
    backgroundColor: COLORS[theme],
    title: APP_NAME,
    icon: path.join(__dirname, 'icon.ico'),
    webPreferences: { preload: path.join(__dirname, 'titlebar-preload.cjs'), contextIsolation: true, sandbox: true },
  })
  mainWindow.loadFile(path.join(__dirname, 'titlebar.html'))

  appView = new WebContentsView({
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, sandbox: true },
  })
  appView.setBackgroundColor(COLORS[theme])
  mainWindow.contentView.addChildView(appView)
  layoutView()
  const devUrl = process.env.EBOX_DEV_URL
  appView.webContents.loadURL(devUrl || 'app://ebox/index.html')

  // посилання назовні — у браузері системи, не в програмі
  appView.webContents.setWindowOpenHandler(({ url }) => {
    // посилання й «надіслати» електронний чек: Viber, Telegram, пошта, SMS — у застосунках системи
    if (/^(https?|mailto|viber|tg|sms):/i.test(url)) shell.openExternal(url)
    return { action: 'deny' }
  })
  appView.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith('app://') && !(devUrl && url.startsWith(devUrl))) {
      event.preventDefault()
      if (/^(https?|mailto|viber|tg|sms):/i.test(url)) shell.openExternal(url)
    }
  })
  appView.webContents.on('page-title-updated', (_e, title) => sendToTitlebar('title', title))
  // процес сторінки згас (саме це й дає чорне вікно: назва в шапці лишається, а малювати нікому) — перезавантажити,
  // хоч би з якої причини, поки вікно не закривають
  appView.webContents.on('render-process-gone', (_e, details) => {
    noteCrash('render gone', details.reason, details.exitCode)
    markRunning({ handled: Date.now() })
    if (quitting) return
    setTimeout(() => reloadView('render ' + details.reason), 300)
    onPageGone(details)
  })
  // сторінка зависла — якщо за 15 с не ожила, перезапустити її
  let hang = null
  appView.webContents.on('unresponsive', () => {
    noteCrash('unresponsive')
    clearTimeout(hang)
    hang = setTimeout(() => {
      if (!appView || appView.webContents.isDestroyed()) return
      hangKilledAt = Date.now()
      appView.webContents.forcefullyCrashRenderer()
      reloadView('hang')
      showCrashWindow({
        kind: 'crash',
        title: 'EBox зависла й перезапустилась',
        text: 'Сторінка програми 15 секунд не відповідала. Кошик, зміна й черга синхронізації збережені — можна працювати далі.',
        what: 'Сторінка не відповідала 15 с — її перезапущено',
        stack: 'unresponsive → forcefullyCrashRenderer',
      })
    }, 15000)
  })
  // інтерфейс не завантажився (немає файлів, зламаний сайт розробки) — «EBox не запустилась» з «Перезапустити»
  appView.webContents.on('did-fail-load', (_e, code, description, url, isMainFrame) => {
    if (!isMainFrame || code === -3) return // -3 — перехід скасовано, звичайна річ
    noteCrash('load failed', code, description, String(url).split('?')[0])
    showCrashWindow({
      kind: 'start',
      title: 'EBox не запустилась',
      text: 'Не вдалося відкрити програму. Перезапустіть її — дані на цьому комп’ютері збережені.',
      what: `Інтерфейс не завантажився (${description || code})`,
      stack: `did-fail-load: ${code} ${description} ${String(url).split('?')[0]}`,
      restart: true,
    })
  })
  // завантажився, але за 20 с так і не з’явився (зламаний інтерфейс: порожнє вікно) — те саме
  appView.webContents.on('did-finish-load', () => {
    const loadedAt = Date.now()
    setTimeout(async () => {
      const wc = appView?.webContents
      if (!wc || wc.isDestroyed() || wc.isCrashed() || quitting || lastPageGoneAt > loadedAt) return
      const mounted = await wc.executeJavaScript("document.getElementById('root')?.childElementCount ?? 1", true).catch(() => 1)
      if (mounted) return
      noteCrash('page empty', wc.getURL().split('?')[0])
      showCrashWindow({
        kind: 'start',
        title: 'EBox не запустилась',
        text: 'Програма відкрилась, але не з’явилась. Перезапустіть її — дані на цьому комп’ютері збережені.',
        what: 'Інтерфейс завантажився, але за 20 с не з’явився',
        stack: `empty #root · ${versionLine()}`,
        restart: true,
      })
    }, 20000)
  })
  appView.webContents.on('responsive', () => clearTimeout(hang))
  // вручну: Ctrl+Shift+R — перезавантажити програму, не закриваючи вікна
  appView.webContents.on('before-input-event', (event, input) => {
    if (input.type === 'keyDown' && input.control && input.shift && input.key.toLowerCase() === 'r') {
      event.preventDefault()
      reloadView('ctrl+shift+r')
    }
  })
  wireRecovery()

  mainWindow.on('resize', layoutView)
  // з трею, згорнутого стану чи після розгортання — перемалювати (інколи вікно лишалось чорним)
  for (const ev of ['show', 'restore', 'maximize', 'unmaximize', 'focus']) mainWindow.on(ev, () => setTimeout(repaintView, 50))
  mainWindow.on('maximize', () => sendToTitlebar('maximized', true))
  mainWindow.on('unmaximize', () => sendToTitlebar('maximized', false))
  mainWindow.on('close', (event) => {
    saveState(mainWindow)
    if (quitting || process.env.EBOX_SELFTEST) return
    const action = readSettings().closeAction
    if (action === 'quit') return app.quit()
    event.preventDefault()
    if (action === 'tray') return mainWindow.hide()
    // «Питати» — вікно в програмі: «Згорнути в трей» / «Закрити програму» (+ «Запам’ятати»)
    showMainWindow()
    appView?.webContents.send('window:ask-close')
  })
  mainWindow.once('ready-to-show', () => {
    if (state.maximized) mainWindow.maximize()
    // «Минулого разу EBox аварійно закрилась» — над щойно показаним вікном (запустили в треї — окремо)
    if (pendingCrash) {
      const info = pendingCrash
      pendingCrash = null
      setTimeout(() => showCrashWindow(info), 600)
    }
    // запустили разом з Windows «у треї» — вікна не показуємо, лише значок біля годинника
    if (process.argv.includes('--tray') && !process.env.EBOX_SELFTEST) return
    mainWindow.show()
    layoutView()
    appView.webContents.focus()
    // самоперевірка збірки (EBOX_SELFTEST=папка): знімки шапки й програми → вихід
    if (process.env.EBOX_SELFTEST) {
      setTimeout(async () => {
        const dir = process.env.EBOX_SELFTEST
        // + EBOX_SELFTEST_UPDATE: перевірити й завантажити оновлення з EBOX_UPDATE_FEED (без встановлення)
        if (process.env.EBOX_SELFTEST_UPDATE) {
          log('update check', JSON.stringify(await checkForUpdates()))
          for (let i = 0; i < 60 && updateState.status === 'downloading'; i += 1) await new Promise((r) => setTimeout(r, 500))
          log('update state', JSON.stringify(updateState))
          installOnQuit = false
          await new Promise((r) => setTimeout(r, 1500))
        }
        // + EBOX_SELFTEST_EVENTS: побути 25 с, щоб «живий» канал оновлень устиг спрацювати
        if (process.env.EBOX_SELFTEST_EVENTS) {
          await new Promise((r) => setTimeout(r, 25000))
          // інтерфейс без установника: завантажився — застосувати й перевірити, що працює новий
          log('web state', JSON.stringify(webState), 'active', activeWeb().id)
          if (webState.status === 'ready') {
            applyWebUpdate()
            await new Promise((r) => setTimeout(r, 3000))
            log('web applied', activeWeb().id, await appView.webContents.executeJavaScript('document.title'))
          }
        }
        // + EBOX_SELFTEST_CRASH: вікно помилки на справжньому збої → знімок crash-<вид>.png (+ EBOX_SELFTEST_SEND — надіслати звіт)
        //   render — впала сторінка; main — виняток головного процесу; rejection — відмова промісу; update — оновлення без підпису;
        //   hard — програма падає цілком (process.crash; наступний запуск з last покаже «Минулого разу…»); last / start (з
        //   EBOX_DEV_URL на неіснуючу адресу) — лише чекаємо вікно
        if (process.env.EBOX_SELFTEST_CRASH) {
          const what = process.env.EBOX_SELFTEST_CRASH
          log('selftest crash', what)
          if (what === 'render') appView.webContents.forcefullyCrashRenderer()
          if (what === 'main') setTimeout(() => { throw new Error('Перевірка вікна помилки: збій головного процесу') })
          if (what === 'rejection') Promise.reject(new Error('Перевірка вікна помилки: відмова промісу'))
          if (what === 'update') {
            latestInfo = { version: '9.9.9', file: 'EBox-Setup-9.9.9.exe', size: 1, sha512: 'перевірка', signature: 'перевірка' }
            await downloadUpdate()
          }
          // flush — дослати звіти з черги (на EBOX_REPORT_URL) і сказати, скільки лишилось
          if (what === 'flush') {
            await flushReports()
            log('reports left', fs.existsSync(REPORTS_DIR()) ? fs.readdirSync(REPORTS_DIR()).length : 0)
          }
          if (what === 'hard') {
            await new Promise((r) => setTimeout(r, 500))
            process.crash()
          }
          for (let i = 0; i < 60 && what !== 'flush' && !(crashWindow && !crashWindow.isDestroyed() && crashWindow.isVisible()); i += 1) await new Promise((r) => setTimeout(r, 250))
          await new Promise((r) => setTimeout(r, 1500))
          const shotCrash = async (name) => crashWindow && !crashWindow.isDestroyed() && fs.writeFileSync(path.join(dir, name), (await crashWindow.webContents.capturePage()).toPNG())
          log('crash window', crashWindow ? JSON.stringify(crashWindow.getContentBounds()) : 'none')
          await shotCrash(`crash-${what}.png`)
          if (process.env.EBOX_SELFTEST_SEND && crashWindow) {
            await crashWindow.webContents.executeJavaScript("document.getElementById('comment').value = 'перевірка: тест вікна помилки'; document.getElementById('send').click()")
            for (let i = 0; i < 40; i += 1) {
              await new Promise((r) => setTimeout(r, 250))
              if (await crashWindow.webContents.executeJavaScript("!document.getElementById('status').classList.contains('hidden')")) break
            }
            log('crash send', await crashWindow.webContents.executeJavaScript("document.getElementById('statusText').textContent + ' | ' + document.getElementById('info').textContent"))
            await shotCrash(`crash-${what}-sent.png`)
          }
        }
        // + EBOX_SELFTEST_ASK: показати «Закрити EBox?» для знімка
        if (process.env.EBOX_SELFTEST_ASK) {
          appView.webContents.send('window:ask-close')
          await new Promise((r) => setTimeout(r, 800))
        }
        // знімок не вдався (вікно закрите іншим) — однаково виходимо
        await mainWindow.webContents.capturePage().then((img) => fs.writeFileSync(path.join(dir, 'titlebar.png'), img.toPNG())).catch((err) => log('shot', err.message))
        await appView.webContents.capturePage().then((img) => fs.writeFileSync(path.join(dir, 'app.png'), img.toPNG())).catch((err) => log('shot', err.message))
        app.quit()
      }, 4000)
    }
  })
  mainWindow.webContents.on('did-finish-load', () => {
    sendToTitlebar('theme', theme)
    sendToTitlebar('maximized', mainWindow.isMaximized())
  })
}

/* ---------- шапка вікна й тема ---------- */

ipcMain.on('window:minimize', () => mainWindow?.minimize())
ipcMain.on('window:toggle-maximize', () => (mainWindow?.isMaximized() ? mainWindow.unmaximize() : mainWindow?.maximize()))
ipcMain.on('window:close', () => mainWindow?.close())
// відповідь на «Що робить хрестик?»: tray | quit; remember — запам’ятати в «Система»
ipcMain.on('window:close-choice', (_e, { action, remember } = {}) => {
  if (remember && ['tray', 'quit'].includes(action)) writeSettings({ ...readSettings(), closeAction: action })
  if (action === 'quit') app.quit()
  else if (action === 'tray') mainWindow?.hide()
})
ipcMain.on('window:theme', (_e, value) => {
  theme = value === 'dark' ? 'dark' : 'light'
  mainWindow?.setBackgroundColor(COLORS[theme])
  appView?.setBackgroundColor(COLORS[theme])
  sendToTitlebar('theme', theme)
})

/* ---------- принтери ---------- */

ipcMain.handle('printers:list', async () => {
  const wc = appView?.webContents ?? mainWindow?.webContents
  if (!wc) return []
  const list = await wc.getPrintersAsync()
  return list.map((p) => ({ name: p.name, displayName: p.displayName || p.name, isDefault: Boolean(p.isDefault) }))
})

// друк сторінки (чеки й етикетки в старих версіях сторінки): розмір сторінки (pageSize, мікрони) і роздільність
// (dpi) — з чека / етикетки, а НЕ папір, вибраний у системі; орієнтація завжди книжкова
async function printPage({ html, silent = true, deviceName, pageSize, dpi, copies } = {}) {
  const win = new BrowserWindow({ show: false, webPreferences: { sandbox: true, javascript: true } })
  try {
    await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(String(html ?? ''))}`)
    // шрифти Google Fonts — дочекатися, щоб друк не вийшов системним шрифтом
    await win.webContents.executeJavaScript('document.fonts ? document.fonts.ready.then(() => true) : true', true)
    await new Promise((resolve, reject) =>
      win.webContents.print(
        {
          silent,
          deviceName: deviceName || undefined,
          pageSize: pageSize || undefined,
          landscape: false,
          margins: { marginType: 'none' },
          printBackground: true,
          ...(Number(copies) > 1 ? { copies: Number(copies) } : {}),
          // однакова розкладка в тихому друці й у вікні друку (відомо з Electron #39179)
          ...(Number(dpi) > 0 ? { dpi: { horizontal: Number(dpi), vertical: Number(dpi) } } : {}),
        },
        (ok, reason) => (ok ? resolve() : reject(new Error(reason || 'Не вдалося надрукувати')))
      )
    )
  } finally {
    win.destroy()
  }
}

/**
 * Назва принтера зі сторінки — лише одна з тих, що є в системі (аудит 2026-12-08): вона йде аргументом у PowerShell, і
 * значення на кшталт «-щось» зайняло б чужий параметр скрипта. Порожня — принтер за замовчуванням.
 */
async function knownPrinter(deviceName) {
  if (deviceName == null || deviceName === '') return ''
  const wc = appView?.webContents ?? mainWindow?.webContents
  const list = wc ? await wc.getPrintersAsync() : []
  if (typeof deviceName !== 'string' || !list.some((p) => p.name === deviceName)) throw new Error('Принтер не знайдено — виберіть його ще раз у налаштуваннях')
  return deviceName
}

ipcMain.handle('printers:print', async (event, options = {}) => fromApp(event) ?? printPage({ ...options, deviceName: await knownPrinter(options?.deviceName) }))

/* ---------- банківський термінал (electron/terminal.cjs): з’єднання для сторінки ---------- */

// лише сама програма (app://ebox чи EBOX_DEV_URL розробника), не вкладена чужа сторінка (аудит 2026-12-08)
function fromApp(event) {
  const url = event?.senderFrame?.url ?? ''
  const dev = process.env.EBOX_DEV_URL
  if (!url.startsWith('app://ebox/') && !(dev && url.startsWith(dev))) throw new Error('Недоступно')
}

ipcMain.handle('terminal:open', (event, request) => {
  fromApp(event)
  return terminal.openLink(request, (channel, payload) => {
    if (!event.sender.isDestroyed()) event.sender.send(`terminal:${channel}`, payload)
  })
})
ipcMain.handle('terminal:send', (event, { id, text } = {}) => (fromApp(event), terminal.sendLink(id, text)))
ipcMain.handle('terminal:close', (event, id) => (fromApp(event), terminal.closeLink(id)))
ipcMain.handle('terminal:scan', (event, request) => (fromApp(event), terminal.scanLan(request)))
app.on('before-quit', () => terminal.closeAll())

/* ---------- друк етикеток: картинкою точно в розмір ---------- */

// Чому не webContents.print: Chromium передає драйверу свій розмір сторінки лише шириною/довжиною (без
// DMPAPER_USER), багато драйверів етикеток (Xprinter тощо) його ігнорують і лишають свій папір, а Chromium
// тоді вміщує сторінку в той папір по центру — етикетка їде вправо-вниз. Тому етикетку малюємо картинкою
// з роздільністю принтера (точки = точки), а друкуємо через System.Drawing: явний папір розміру етикетки
// (DMPAPER_USER, або форма драйвера того ж розміру), поля 0, картинка — від фізичного краю паперу
// (з поправкою на недруковану смугу драйвера HardMargin). Так — на будь-якому принтері з драйвером Windows.
const LABEL_PS1 = String.raw`param([string]$file, [string]$printer, [double]$width, [double]$height, [int]$copies)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Drawing
$img = [System.Drawing.Image]::FromFile($file)
try {
  $doc = New-Object System.Drawing.Printing.PrintDocument
  if ($printer) { $doc.PrinterSettings.PrinterName = $printer }
  if (-not $doc.PrinterSettings.IsValid) { throw "Принтер «$printer» не знайдено" }
  $doc.DocumentName = 'EBox — етикетка'
  $doc.PrintController = New-Object System.Drawing.Printing.StandardPrintController
  # сотті дюйма (одиниці System.Drawing); форма драйвера — лише якщо збігається до 0,25 мм
  $w = [int][math]::Round($width / 25.4 * 100)
  $h = [int][math]::Round($height / 25.4 * 100)
  $size = $null
  foreach ($p in $doc.PrinterSettings.PaperSizes) {
    if ([math]::Abs($p.Width - $w) -le 1 -and [math]::Abs($p.Height - $h) -le 1) { $size = $p; break }
  }
  if (-not $size) {
    $size = New-Object System.Drawing.Printing.PaperSize('EBox', $w, $h)
    $size.RawKind = 256
  }
  $doc.DefaultPageSettings.PaperSize = $size
  $doc.DefaultPageSettings.Landscape = $false
  $doc.DefaultPageSettings.Margins = New-Object System.Drawing.Printing.Margins(0, 0, 0, 0)
  $doc.OriginAtMargins = $false
  $doc.PrinterSettings.Copies = 1
  $script:left = [math]::Max(1, $copies)
  $doc.add_PrintPage({
    param($sender, $e)
    $g = $e.Graphics
    $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::NearestNeighbor
    $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::Half
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::None
    # початок координат — край друкованої області; картинку ставимо від фізичного краю паперу
    $x = - $e.PageSettings.HardMarginX
    $y = - $e.PageSettings.HardMarginY
    $g.DrawImage($img, (New-Object System.Drawing.RectangleF([single]$x, [single]$y, [single]($width / 25.4 * 100), [single]($height / 25.4 * 100))))
    $script:left--
    $e.HasMorePages = $script:left -gt 0
  })
  $doc.Print()
} finally {
  $img.Dispose()
}
`

/** HTML етикетки (одна копія) → картинка з роздільністю принтера, чисто чорно-біла (термодрук без сірого). */
async function renderLabelImage(html, widthMm, heightMm, dpi) {
  const width = Math.max(8, Math.round((widthMm / 25.4) * dpi))
  const height = Math.max(8, Math.round((heightMm / 25.4) * dpi))
  const win = new BrowserWindow({
    show: false,
    width,
    height,
    useContentSize: true,
    frame: false,
    // 1 CSS-мм = dpi / 25,4 точки: масштаб сторінки dpi / 96
    webPreferences: { offscreen: true, sandbox: true, javascript: true, zoomFactor: dpi / 96 },
  })
  try {
    await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(String(html ?? ''))}`)
    win.webContents.setZoomFactor(dpi / 96)
    await win.webContents.executeJavaScript(
      `(document.fonts ? document.fonts.ready : Promise.resolve()).then(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true)))))`,
      true
    )
    // штрихкоди: ширина модуля — ЦІЛЕ число точок (від 2), смуги — рівно на точках. Розтягнутий на ширину
    // поля код дає 1,4–2,6 точки на модуль: частина смуг виходить в 1 точку, співвідношення ламаються — не читається
    await win.webContents.executeJavaScript(`(${fitBarcodes.toString()})(${dpi / 96})`, true)
    let image = await win.webContents.capturePage({ x: 0, y: 0, width, height })
    const got = image.getSize()
    if (got.width !== width || got.height !== height) image = image.resize({ width, height, quality: 'best' })
    // BGRA → чорне / біле за яскравістю (поріг — як у драйверів термопринтерів)
    const bitmap = Buffer.from(image.toBitmap())
    for (let i = 0; i < bitmap.length; i += 4) {
      const a = bitmap[i + 3] / 255
      const light = (bitmap[i] * 114 + bitmap[i + 1] * 587 + bitmap[i + 2] * 299) / 1000
      const v = light * a + 255 * (1 - a) < 150 ? 0 : 255
      bitmap[i] = v
      bitmap[i + 1] = v
      bitmap[i + 2] = v
      bitmap[i + 3] = 255
    }
    return nativeImage.createFromBitmap(bitmap, { width, height }).toPNG()
  } finally {
    win.destroy()
  }
}

/** Виконується на сторінці етикетки: підганяє кожен svg[data-modules] під точки (zoom — точок на CSS-піксель). */
function fitBarcodes(zoom) {
  for (const svg of document.querySelectorAll('svg[data-modules]')) {
    const modules = Number(svg.dataset.modules)
    const quiet = Number(svg.dataset.quiet) || 0
    const box = svg.parentElement
    const style = getComputedStyle(box)
    // ширина поля без поворотів (getBoundingClientRect дав би повернуту рамку)
    const dots = (parseFloat(style.width) - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)) * zoom
    // задана ширина смуги (мм) — найближче ціле число точок; авто — найширша, що влазить
    const fixedMm = Number(svg.dataset.moduleMm) || 0
    let module = fixedMm > 0 ? Math.round((fixedMm / 25.4) * zoom * 96) : Math.floor(dots / modules)
    // не влазить по 2 точки з повною тихою зоною — тиха зона частково виходить за поле (там і так біле)
    if (!fixedMm && module < 2 && dots >= 2 * (modules - quiet)) module = 2
    // задана не влазить навіть без тихої зони — найширша, що влазить (обрізані смуги не прочитаються)
    if (fixedMm) module = Math.min(module, Math.floor(dots / Math.max(1, modules - 2 * quiet)))
    module = Math.max(1, module)
    // щільність: кожна смуга ширша на gain точок (порівну в обидва боки, непарна — праворуч)
    // не більше за половину модуля без точки (смуга 2 точки — 0, 3–4 — 1, 5–6 — 2): найвужчий проміжок
    // лишається не вужчим за половину — інакше співвідношення смуг ламаються й код не читається (перевірено ZXing)
    const gain = Math.max(0, Math.min(3, Math.floor((module - 1) / 2), Number(svg.dataset.gain) || 0))
    if (gain) {
      const left = Math.floor(gain / 2)
      for (const bar of svg.querySelectorAll('g rect')) {
        bar.setAttribute('x', Number(bar.getAttribute('x')) - left / module)
        bar.setAttribute('width', Number(bar.getAttribute('width')) + gain / module)
      }
    }
    const size = (module * modules) / zoom
    svg.style.width = size + 'px'
    svg.style.maxWidth = 'none'
    svg.style.alignSelf = 'center'
    svg.style.marginLeft = svg.style.marginRight = (parseFloat(style.width) - size) / 2 + 'px'
    // край смуг — на цілу точку: зсуваємо на дробову частину (напрямок залежить від повороту — перевіряємо)
    const edge = () => {
      const r = svg.getBoundingClientRect()
      const horizontal = Math.abs(r.width - size) < Math.abs(r.height - size)
      return (horizontal ? r.left : r.top) * zoom
    }
    const frac = edge() - Math.round(edge())
    if (Math.abs(frac) > 0.01) {
      const base = parseFloat(svg.style.marginLeft)
      svg.style.marginLeft = base - frac / zoom + 'px'
      svg.style.marginRight = base + frac / zoom + 'px'
      const after = edge() - Math.round(edge())
      if (Math.abs(after) > 0.01) {
        svg.style.marginLeft = base + frac / zoom + 'px'
        svg.style.marginRight = base - frac / zoom + 'px'
      }
    }
  }
  return true
}

// роздільність принтера — з драйвера (у шаблоні її немає): точки картинки = точки головки
const printerDpiCache = new Map()
async function printerDpi(deviceName) {
  const key = deviceName || ''
  if (printerDpiCache.has(key)) return printerDpiCache.get(key)
  const script = `$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
$s = New-Object System.Drawing.Printing.PrinterSettings
if ($env:EBOX_PRINTER) { $s.PrinterName = $env:EBOX_PRINTER }
$best = $s.DefaultPageSettings.PrinterResolution.X
if ($best -le 0) { foreach ($r in $s.PrinterResolutions) { if ($r.X -gt $best) { $best = $r.X } } }
$best`
  const dpi = await new Promise((resolve) =>
    execFile(
      'powershell.exe',
      // назва принтера — через змінну середовища, НЕ в тексті команди (аудит 2026-12-06: лапки « ’ » у назві закривали рядок
      // PowerShell, і сторінка могла запустити будь-яку команду на комп’ютері)
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
      { windowsHide: true, timeout: 20000, encoding: 'utf8', env: { ...process.env, EBOX_PRINTER: key } },
      (error, stdout) => {
        const value = Number(String(stdout).trim().split(/\s+/).pop())
        resolve(!error && value >= 100 && value <= 1200 ? value : 203)
      }
    )
  )
  printerDpiCache.set(key, dpi)
  return dpi
}

/** Друк картинки етикетки: PowerShell + System.Drawing (є в кожній Windows). */
async function printLabelImage(png, { deviceName, width, height, copies }) {
  const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'ebox-label-'))
  const file = path.join(dir, 'label.png')
  const script = path.join(dir, 'print.ps1')
  try {
    fs.writeFileSync(file, png)
    // UTF-8 з BOM — щоб Windows PowerShell 5.1 прочитав українські рядки
    fs.writeFileSync(script, '﻿' + LABEL_PS1, 'utf8')
    await new Promise((resolve, reject) => {
      execFile(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script,
          '-file', file, '-printer', deviceName || '', '-width', String(width), '-height', String(height), '-copies', String(copies)],
        { windowsHide: true, timeout: 60000, encoding: 'utf8' },
        (error, _stdout, stderr) => (error ? reject(new Error(String(stderr || error.message).trim().split('\n')[0] || 'Не вдалося надрукувати')) : resolve())
      )
    })
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

// етикетка: html — ОДНА копія, width × height — мм сторінки (з поворотом), copies — скільки; dpi — з драйвера
ipcMain.handle('printers:print-label', async (event, { html, deviceName: asked, width, height, copies = 1 } = {}) => {
  fromApp(event)
  const deviceName = await knownPrinter(asked)
  const w = Number(width)
  const h = Number(height)
  const d = process.platform === 'win32' ? await printerDpi(deviceName) : 203
  const n = Math.max(1, Math.min(999, Math.round(Number(copies) || 1)))
  if (!(w > 0 && h > 0)) throw new Error('Немає розміру етикетки')
  if (process.platform === 'win32') {
    try {
      const png = await renderLabelImage(html, w, h, d)
      await printLabelImage(png, { deviceName, width: w, height: h, copies: n })
      return
    } catch (error) {
      // PowerShell заборонено політикою тощо — друкуємо звичайною сторінкою, ніж не друкувати зовсім
      console.warn('[label] друк картинкою не вдався:', error?.message)
      if (/не знайдено/.test(String(error?.message))) throw error
    }
  }
  // не Windows (або картинкою не вийшло) — звичайний друк сторінки потрібного розміру
  await printPage({ html, silent: true, deviceName, pageSize: { width: Math.round(w * 1000), height: Math.round(h * 1000) }, dpi: d, copies: n })
})

/* ---------- app:// (dist) і /dps-fs (ДПС) ---------- */

function registerAppProtocol() {
  protocol.handle('app', async (request) => {
    const url = new URL(request.url)
    if (url.pathname.startsWith('/dps-fs/')) {
      const body = request.method === 'GET' || request.method === 'HEAD' ? undefined : await request.arrayBuffer()
      try {
        return await net.fetch(DPS + url.pathname.slice('/dps-fs'.length) + url.search, {
          method: request.method,
          headers: { 'Content-Type': request.headers.get('content-type') ?? 'application/octet-stream' },
          body,
        })
      } catch {
        return new Response('ДПС не відповідає', { status: 502 })
      }
    }
    // лише файли всередині інтерфейсу: завантаженого (оновлення без установника) або вбудованого dist/
    const base = webActiveDir || DIST
    const file = path.normalize(path.join(base, decodeURIComponent(url.pathname)))
    const inside = file.startsWith(base + path.sep)
    const target = inside && fs.existsSync(file) && fs.statSync(file).isFile() ? file : path.join(base, 'index.html')
    return net.fetch(pathToFileURL(target).toString())
  })
}

/* ---------- встановлення / видалення ---------- */

let setupWindow = null

/** Встановлена EBox (запис у «Програми та компоненти»): { version, location } або null. */
async function installedInfo() {
  if (TEST_INSTALL) return fs.existsSync(path.join(INSTALL_DIR, `${APP_NAME}.exe`)) ? { version: 'тест', location: INSTALL_DIR } : null
  try {
    const out = String(await run('reg', ['query', UNINSTALL_KEY]))
    const value = (name) => (out.match(new RegExp(`${name}\\s+REG_SZ\\s+(.+)`)) || [])[1]?.trim() || ''
    const location = value('InstallLocation') || INSTALL_DIR
    return { version: value('DisplayVersion') || '?', location }
  } catch {
    const found = [INSTALL_DIR, PROGRAM_FILES_DIR].find((dir) => fs.existsSync(path.join(dir, `${APP_NAME}.exe`)))
    return found ? { version: '?', location: found } : null
  }
}

/** Чи відкрита зараз EBox із цієї папки. */
async function runningFrom(dir) {
  try {
    const out = await run('powershell', [
      '-NoProfile',
      '-Command',
      `@(Get-Process -Name '${APP_NAME}' -ErrorAction SilentlyContinue | Where-Object { $_.Path -like '${dir.replace(/['‘’‚‛]/g, '$&$&')}\\*' }).Count`,
    ])
    return Number(String(out).trim()) > 0
  } catch {
    return false
  }
}

/** Усі файли папки (для поступу) — «сирою» файловою системою. */
function listFiles(dir) {
  const out = []
  for (const entry of ofs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) out.push(...listFiles(full))
    else out.push(full)
  }
  return out
}

async function createSetupWindow(mode, updateTarget) {
  const info = mode === 'install' ? await installedInfo() : null
  const source = path.dirname(process.execPath)
  const sizeMb = mode === 'install' ? Math.round(listFiles(source).reduce((acc, f) => acc + ofs.statSync(f).size, 0) / 1048576) : 0
  setupWindow = new BrowserWindow({
    // встановлення / видалення — 720×540; тихе оновлення (лише поступ) — 640×400
    width: mode === 'update' ? 640 : 720,
    height: mode === 'update' ? 400 : 540,
    resizable: false,
    maximizable: false,
    frame: false,
    show: false,
    backgroundColor: COLORS[nativeTheme.shouldUseDarkColors ? 'dark' : 'light'],
    title: mode === 'uninstall' ? `Видалення ${APP_NAME}` : `Встановлення ${APP_NAME}`,
    icon: path.join(__dirname, 'icon.ico'),
    webPreferences: { preload: path.join(__dirname, 'setup-preload.cjs'), contextIsolation: true, sandbox: true },
  })
  setupWindow.loadFile(path.join(__dirname, 'setup.html'), {
    query: {
      mode,
      version: app.getVersion(),
      previous: info?.version ?? '',
      // EBox у Program Files (0.1.37–0.1.51) переїжджає в папку користувача (власник 2026-12-08: «Папка пользователя» — без
      // дозволу адміністратора на кожне оновлення); в іншій своїй папці — лишається там
      dir: mode === 'uninstall' ? uninstallDir() : mode === 'update' ? updateTarget : info?.location && !samePath(info.location, PROGRAM_FILES_DIR) ? info.location : INSTALL_DIR,
      size: String(sizeMb),
      autoStart: readSettings().autoStart ? '1' : '',
    },
  })
  setupWindow.once('ready-to-show', () => {
    setupWindow.show()
    // самоперевірка встановлення (EBOX_SELFTEST=папка разом з EBOX_INSTALL_DIR): знімок → дія → знімок
    if (process.env.EBOX_SELFTEST && TEST_INSTALL) {
      const dir = process.env.EBOX_SELFTEST
      const shot = async (name) => fs.writeFileSync(path.join(dir, name), (await setupWindow.webContents.capturePage()).toPNG())
      setTimeout(async () => {
        await shot(`setup-${mode}.png`)
        // вигляд поступу (тестові числа — справжнє копіювання тут надто швидке для знімка)
        if (process.env.EBOX_SELFTEST_PROGRESS) {
          await setupWindow.webContents.executeJavaScript(
            "startProgress('Встановлюємо EBox ' + version); renderProgress({ step: 'copy', bytes: 160e6, total: 274e6, files: 61, totalFiles: 118, current: 'resources\\app.asar' })"
          )
          await new Promise((r) => setTimeout(r, 400))
          await shot(`setup-${mode}-progress.png`)
          return app.quit()
        }
        await setupWindow.webContents.executeJavaScript("document.getElementById('action').click()")
        let midShot = false
        for (let i = 0; i < 120; i += 1) {
          await new Promise((r) => setTimeout(r, 500))
          // знімок посеред копіювання (кроки, МБ, файли)
          if (!midShot && (await setupWindow.webContents.executeJavaScript("document.querySelector('.step.is-active')?.dataset.step === 'copy'"))) {
            midShot = true
            await shot(`setup-${mode}-progress.png`)
          }
          const done = await setupWindow.webContents.executeJavaScript(
            "!document.getElementById('done').classList.contains('hidden') || !document.getElementById('error').classList.contains('hidden')"
          )
          if (done) break
        }
        await shot(`setup-${mode}-done.png`)
        app.quit()
      }, 1500)
    }
  })
}

/** Папка, з якої видаляємо: та, де лежить запущена EBox.exe. */
const uninstallDir = () => (TEST_INSTALL ? INSTALL_DIR : path.dirname(process.execPath))

ipcMain.on('setup:close', () => setupWindow?.close())
ipcMain.on('setup:minimize', () => setupWindow?.minimize())

/** «Змінити…» — вибрати папку; якщо вибрали батьківську — всередині неї «EBox». */
ipcMain.handle('setup:choose-dir', async (_e, current) => {
  const result = await dialog.showOpenDialog(setupWindow, {
    title: 'Папка встановлення EBox',
    defaultPath: current || INSTALL_DIR,
    properties: ['openDirectory', 'createDirectory'],
  })
  if (result.canceled || !result.filePaths[0]) return null
  const picked = result.filePaths[0]
  return path.basename(picked).toLowerCase() === APP_NAME.toLowerCase() ? picked : path.join(picked, APP_NAME)
})

ipcMain.handle('setup:install', (event, options = {}) => performInstall(options, (value) => event.sender.send('setup:progress', value)))

/** Чи може цей процес писати в папку (або в найближчу наявну батьківську, якщо її ще немає). */
function canWrite(dir) {
  let at = path.resolve(dir)
  while (!ofs.existsSync(at)) {
    const up = path.dirname(at)
    if (up === at) return false
    at = up
  }
  const probe = path.join(at, `.ebox-write-${process.pid}-${Date.now()}`)
  try {
    ofs.mkdirSync(probe)
    ofs.rmdirSync(probe)
    return true
  } catch {
    return false
  }
}

const ADMIN_DECLINED = 'Щоб встановити EBox у цю папку, дозвольте зміни у вікні Windows — натисніть ще раз або оберіть іншу папку'

/**
 * Скопіювати програму з source у target (заміна — без напівстертої програми). onProgress — кроки й поступ.
 * Повертає { total, totalFiles }.
 */
async function copyAppFiles(source, target, onProgress) {
  const files = listFiles(source)
  const total = files.reduce((acc, f) => acc + ofs.statSync(f).size, 0)
  const totalFiles = files.length
  let done = 0
  let copied = 0
  onProgress({ step: 'prepare', bytes: 0, total, files: 0, totalFiles })
  // Заміна — без напівстертої програми (так було 2026-12-02: стару папку чистили на місці, файли, які тримала
  // запущена EBox, лишились, решту стерло — і EBox.exe падала без icudtl.dat). Тепер: нова версія повністю
  // копіюється поруч («EBox.installing»), стара папка відсувається одним перейменуванням (запущена EBox його
  // не дає — тоді нічого не зачеплено), нова стає на її місце, стара видаляється.
  const replacing = ofs.existsSync(path.join(target, `${APP_NAME}.exe`))
  const into = replacing ? `${target}.installing` : target
  const aside = `${target}.old`
  try {
    if (replacing) ofs.rmSync(into, { recursive: true, force: true })
    ofs.mkdirSync(into, { recursive: true })
    for (const file of files) {
      const to = path.join(into, path.relative(source, file))
      ofs.mkdirSync(path.dirname(to), { recursive: true })
      await ofs.promises.copyFile(file, to)
      done += ofs.statSync(file).size
      copied += 1
      onProgress({ step: 'copy', bytes: done, total, files: copied, totalFiles, current: path.relative(source, file) })
    }
    // значок для ярликів (див. ICON_FILE)
    try {
      ofs.writeFileSync(path.join(into, ICON_FILE), fs.readFileSync(path.join(__dirname, 'icon.ico')))
    } catch {
      // без нього ярлики візьмуть значок з EBox.exe
    }
    // скопійовано не все (антивірус забрав файл тощо) — стару програму не чіпаємо
    if (listFiles(into).length < totalFiles) throw Object.assign(new Error('incomplete'), { code: 'EINCOMPLETE' })
    if (replacing) {
      ofs.rmSync(aside, { recursive: true, force: true })
      ofs.renameSync(target, aside)
      try {
        ofs.renameSync(into, target)
      } catch (err) {
        ofs.renameSync(aside, target) // повертаємо стару, як була
        throw err
      }
      try {
        ofs.rmSync(aside, { recursive: true, force: true })
      } catch {
        // щось ще тримає старий файл — прибере наступне встановлення або видалення
      }
    }
  } catch (err) {
    if (replacing) {
      try {
        ofs.rmSync(into, { recursive: true, force: true })
      } catch {
        // не страшно: наступне встановлення почне з чистої
      }
    }
    if (err && (err.code === 'EBUSY' || err.code === 'EPERM')) throw new Error('EBox зараз відкрита — закрийте її (і в треї) й натисніть ще раз')
    if (err && err.code === 'EACCES') throw new Error('Немає доступу до цієї папки — оберіть іншу')
    throw new Error('Не вдалося скопіювати файли. Спробуйте ще раз.')
  }
  return { total, totalFiles }
}

/**
 * Копіювання в папку, куди пише лише адміністратор (C:\Program Files (x86)\EBox): ту саму EBox.exe установника
 * запускаємо з дозволом Windows (UAC) з ключем --ebox-elevated-copy= — вона лише копіює файли (runElevatedCopy) і пише
 * поступ рядками JSON у файл, який тут читаємо. Решта (ярлики, «Програми та компоненти», запуск разом з Windows) —
 * у цьому процесі, від імені користувача. Так працює й тихе оновлення зі старих версій EBox.
 */
async function copyElevated(source, target, onProgress) {
  const work = fs.mkdtempSync(path.join(app.getPath('temp'), 'ebox-copy-'))
  const job = path.join(work, 'job.json')
  const progress = path.join(work, 'progress.log')
  fs.writeFileSync(job, JSON.stringify({ source, target, progress }))
  fs.writeFileSync(progress, '')
  const q = (s) => `'${String(s).replace(/['‘’‚‛]/g, "$&$&")}'` // PowerShell: і « ’ » — лапки
  const arg = ELEVATED_ARG + Buffer.from(job, 'utf8').toString('base64url')
  const forget = () => {
    try {
      fs.rmSync(work, { recursive: true, force: true })
    } catch {
      // тимчасова папка — прибере Windows
    }
  }
  try {
    await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `Start-Process -FilePath ${q(process.execPath)} -ArgumentList ${q(arg)} -Verb RunAs`])
  } catch {
    forget()
    throw new Error(ADMIN_DECLINED)
  }
  try {
    let seen = 0
    let heard = Date.now()
    for (;;) {
      await new Promise((r) => setTimeout(r, 150))
      const text = fs.readFileSync(progress, 'utf8')
      const end = text.lastIndexOf('\n') + 1
      if (end > seen) {
        heard = Date.now()
        for (const line of text.slice(seen, end).split('\n').filter(Boolean)) {
          const message = JSON.parse(line)
          if (message.error) throw new Error(message.error)
          if (message.done) return { total: message.total, totalFiles: message.totalFiles }
          onProgress(message)
        }
        seen = end
      }
      // процес з правами адміністратора мовчить 2 хв (закрили, антивірус) — помилка
      if (Date.now() - heard > 120000) throw new Error('Не вдалося скопіювати файли. Спробуйте ще раз.')
    }
  } finally {
    forget()
  }
}

/** Процес з правами адміністратора (див. copyElevated): скопіювати файли й вийти. */
/**
 * Мертві записи старої EBox 1.x «для всіх користувачів» (HKLM; власник 2026-12-06: «почему тут нету программы? в всех программах
 * в windows»): «EBox» 1.0.52 і «EBox 1.0.9» вели на файли, яких уже немає, і плутали список Windows поруч зі справжньою EBox.
 * Прибираємо лише записи видавця EBox з назвою «EBox…», чия програма видалення НЕ існує. Потрібні права адміністратора —
 * тож лише в процесі копіювання з дозволом Windows (runElevatedCopy). Свій запис (HKCU) не чіпаємо.
 */
async function removeDeadMachineEntries() {
  const script = [
    "$roots = 'HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall', 'HKLM:\\Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall'",
    'foreach ($root in $roots) { if (-not (Test-Path $root)) { continue }',
    '  foreach ($key in Get-ChildItem $root) {',
    '    $p = Get-ItemProperty $key.PSPath',
    "    if ($p.Publisher -ne 'EBox' -or -not ($p.DisplayName -like 'EBox*') -or -not $p.UninstallString) { continue }",
    "    $exe = if ($p.UninstallString -match '^\"([^\"]+)\"') { $Matches[1] } else { ($p.UninstallString -split ' ')[0] }",
    '    if (-not (Test-Path -LiteralPath $exe)) { Remove-Item -LiteralPath $key.PSPath -Recurse -Force }',
    '  }',
    '}',
  ].join('\n')
  await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { timeout: 20000 }).catch((err) => noteCrash('dead machine entries', err?.message))
}

/** Процес з правами адміністратора (див. removeProgramFilesCopy): видалити стару EBox з Program Files і вийти. */
async function runElevatedRemove() {
  const dir = path.join(PROGRAM_FILES_X86, APP_NAME)
  try {
    // лише папка EBox (є EBox.exe чи вона вже порожня) і лише коли стара EBox звідти не працює
    const ours = !ofs.existsSync(dir) || ofs.existsSync(path.join(dir, `${APP_NAME}.exe`)) || ofs.readdirSync(dir).length === 0
    if (ours && !(await runningFrom(dir))) {
      for (const p of [dir, `${dir}.old`, `${dir}.installing`]) ofs.rmSync(p, { recursive: true, force: true })
    }
    await removeDeadMachineEntries()
  } catch {
    // щось тримає файл — лишиться
  }
  app.exit(0)
}

async function runElevatedCopy(jobFile) {
  let job
  try {
    job = JSON.parse(fs.readFileSync(jobFile, 'utf8'))
  } catch {
    return app.exit(1)
  }
  const write = (message) => fs.appendFileSync(job.progress, `${JSON.stringify(message)}\n`)
  try {
    const { total, totalFiles } = await copyAppFiles(job.source, job.target, write)
    await removeDeadMachineEntries()
    write({ done: true, total, totalFiles })
  } catch (err) {
    write({ error: (err && err.message) || 'Не вдалося скопіювати файли. Спробуйте ще раз.' })
  }
  app.exit(0)
}

/**
 * Встановити (замінити) програму в папку: файли → запуск разом з Windows → ярлики → «Програми та компоненти».
 * onProgress({ step: prepare|copy|register|done, bytes, total, files, totalFiles, current }) —
 * кроки й поступ для вікна. Спільне для вікна встановлення й тихого оновлення.
 */
async function performInstall({ desktopShortcut = true, autoStart = false, dir } = {}, onProgress = () => {}) {
  const target = TEST_INSTALL ? INSTALL_DIR : path.resolve(dir || INSTALL_DIR)
  const exe = path.join(target, `${APP_NAME}.exe`)
  const source = path.dirname(process.execPath)
  if (path.resolve(source).toLowerCase() === target.toLowerCase()) throw new Error('Оберіть іншу папку встановлення')
  onProgress({ step: 'prepare' })
  // EBox у цій папці (стара версія чи ця) має бути закрита: інакше файли зайняті
  if (await runningFrom(target)) throw new Error('EBox зараз відкрита — закрийте її (і в треї) й натисніть ще раз')
  // переїзд зі старої папки (Program Files — до 0.1.51; чи навпаки, якщо вибрали Program Files самі): стара EBox теж має бути
  // закрита, після встановлення її папку прибираємо
  const moveFrom =
    [PROGRAM_FILES_DIR, ...(TEST_INSTALL ? [] : [USER_DIR])].find(
      (old) => (!TEST_INSTALL || process.env.EBOX_TEST_OLD_DIR) && !samePath(old, target) && fs.existsSync(path.join(old, `${APP_NAME}.exe`))
    ) ?? null
  if (moveFrom && (await runningFrom(moveFrom))) throw new Error('EBox зараз відкрита — закрийте її (і в треї) й натисніть ще раз')
  // Uninstall.exe — справжня програма видалення в папці (build/uninstaller, приїжджає з файлами програми); ярлик
  // «Видалити EBox.lnk» з 0.1.44 більше не потрібен (власник 2026-12-06: «а почему ярлык а не именно программа удаления?»)
  // — у розпакованій копії установника його не лишаємо, а стара папка замінюється цілком
  fs.rmSync(path.join(source, UNINSTALL_LNK_NAME), { force: true })
  // Program Files та інші папки, куди без адміністратора не записати, — копіює окремий процес з дозволом Windows (UAC)
  const { total, totalFiles } = canWrite(path.dirname(target)) ? await copyAppFiles(source, target, onProgress) : await copyElevated(source, target, onProgress)
  lastInstalledExe = exe
  onProgress({ step: 'register', bytes: total, total, files: totalFiles, totalFiles })
  // запуск разом з Windows (у треї) — те саме, що в «Налаштування» → «Система»
  const settings = { ...readSettings(), autoStart: Boolean(autoStart) }
  writeSettings(settings)
  if (TEST_INSTALL) {
    if (moveFrom) await removeOldCopy(moveFrom)
    onProgress({ step: 'done', bytes: total, total, files: totalFiles, totalFiles })
    return { installDir: target }
  }
  if (app.isPackaged) app.setLoginItemSettings({ openAtLogin: Boolean(autoStart), path: exe, args: settings.startInTray ? ['--tray'] : [] })
  // запис у «Програми та компоненти» — першим, до ярликів і кешу значків: щоб жоден збій далі його не пропустив
  await registerUninstall(target, Math.round(total / 1024))
  // автозапуск старої EBox 1.x (інакше разом з Windows стартує ще й стара копія)
  await run('reg', ['delete', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run', '/v', 'ua.org.ebox.desktop', '/f']).catch(() => {})
  const iconPath = fs.existsSync(path.join(target, ICON_FILE)) ? path.join(target, ICON_FILE) : exe
  const shortcut = { target: exe, cwd: target, icon: iconPath, iconIndex: 0, appUserModelId: 'app.ebox.desktop', description: APP_NAME }
  fs.mkdirSync(path.dirname(START_MENU_LNK), { recursive: true })
  shell.writeShortcutLink(START_MENU_LNK, 'create', shortcut)
  if (desktopShortcut) shell.writeShortcutLink(DESKTOP_LNK, 'create', shortcut)
  else if (fs.existsSync(DESKTOP_LNK)) fs.rmSync(DESKTOP_LNK, { force: true })
  // EBox, закріплена на панелі задач, — новий значок і шлях до програми
  try {
    if (fs.existsSync(PINNED_LNK) && path.basename(shell.readShortcutLink(PINNED_LNK).target).toLowerCase() === `${APP_NAME}.exe`.toLowerCase()) {
      shell.writeShortcutLink(PINNED_LNK, 'replace', shortcut)
    }
  } catch {
    // ярлик чужий або пошкоджений — не чіпаємо
  }
  // Windows кешує значки (ярлики, панель задач): після встановлення / оновлення оновлюємо кеш, інакше ще довго видно
  // старий значок (так було з темним значком 0.1.22 — зауваження власника 2026-11-20)
  await run(path.join(process.env.WINDIR || 'C:\\Windows', 'System32', 'ie4uinit.exe'), ['-show'], { timeout: 15000 }).catch(() => {})
  if (moveFrom) await removeOldCopy(moveFrom)
  onProgress({ step: 'done', bytes: total, total, files: totalFiles, totalFiles })
  return { installDir: target }
}

/**
 * Прибрати стару копію після переїзду. Своя папка (була в папці користувача) — просто видаляємо. Program Files — без
 * адміністратора не видалити: один раз просимо дозволу Windows (removeProgramFilesCopy); не дозволили — лишається (ярлики,
 * запис у «Програми та компоненти» й автозапуск уже ведуть у нову папку).
 */
async function removeOldCopy(dir) {
  for (const p of [dir, `${dir}.old`, `${dir}.installing`]) {
    try {
      ofs.rmSync(p, { recursive: true, force: true })
    } catch {
      // нема прав чи щось ще тримає файл — нижче
    }
  }
  if (!ofs.existsSync(dir) || TEST_INSTALL || !samePath(dir, PROGRAM_FILES_DIR)) {
    if (ofs.existsSync(dir)) noteCrash('old copy left', dir)
    return
  }
  noteCrash('old copy in Program Files — removing with UAC', dir)
  await removeProgramFilesCopy().catch((err) => noteCrash('old copy left', dir, err?.message))
}

/**
 * Видалити стару EBox з Program Files: та сама EBox.exe з дозволом Windows (UAC) і ключем --ebox-elevated-remove. Що
 * видаляти, процес адміністратора НЕ бере ззовні (файл завдання в тимчасовій папці міг би підмінити хто завгодно), а
 * обчислює сам — лише %ProgramFiles(x86)%\EBox (і .old / .installing поруч). Чекаємо, поки закінчить (до 2 хв).
 */
async function removeProgramFilesCopy() {
  const q = (s) => `'${String(s).replace(/['‘’‚‛]/g, "$&$&")}'`
  await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `Start-Process -FilePath ${q(process.execPath)} -ArgumentList ${q(ELEVATED_REMOVE_ARG)} -Verb RunAs`])
  for (let i = 0; i < 240 && ofs.existsSync(path.join(PROGRAM_FILES_DIR, `${APP_NAME}.exe`)); i += 1) await new Promise((r) => setTimeout(r, 500))
}

/**
 * Тихе оновлення (запустила стара EBox: EBOX_UPDATE=1, EBOX_UPDATE_TARGET — її папка,
 * EBOX_UPDATE_LAUNCH=1 — запустити після оновлення): маленьке вікно «Оновлюємо EBox…» з поступом,
 * чекаємо, поки стара закриється, ставимо в ту саму папку з тими самими налаштуваннями.
 */
/**
 * «Програми та компоненти» / «Установлені програми» → EBox → «Видалити» відкриває НАШЕ вікно видалення (EBox.exe --uninstall,
 * createSetupWindow('uninstall')). Для поточного користувача (HKCU), без адміністратора. sizeKb — розмір папки (не знаємо — не чіпаємо).
 */
async function registerUninstall(target, sizeKb = null) {
  const exe = path.join(target, `${APP_NAME}.exe`)
  const iconPath = fs.existsSync(path.join(target, ICON_FILE)) ? path.join(target, ICON_FILE) : exe
  const values = [
    ['DisplayName', 'REG_SZ', APP_NAME],
    ['DisplayVersion', 'REG_SZ', app.getVersion()],
    ['Publisher', 'REG_SZ', APP_NAME],
    ['DisplayIcon', 'REG_SZ', iconPath],
    ['InstallLocation', 'REG_SZ', target],
    ['UninstallString', 'REG_SZ', uninstallCommand(target)],
    ['URLInfoAbout', 'REG_SZ', 'https://ebox.org.ua'],
    ['NoModify', 'REG_DWORD', '1'],
    ['NoRepair', 'REG_DWORD', '1'],
    ...(Number.isFinite(sizeKb) && sizeKb > 0 ? [['EstimatedSize', 'REG_DWORD', String(sizeKb)]] : []),
  ]
  for (const [name, type, data] of values) {
    // раніше помилки тут мовчки ковтались — і запис лишався від 0.1.31 зі старою папкою; тепер — у журнал (ebox-crash.log)
    await run('reg', ['add', UNINSTALL_KEY, '/v', name, '/t', type, '/d', data, '/f']).catch((err) => noteCrash('uninstall entry', name, err?.message))
  }
}

/**
 * Самолікування запису «Програми та компоненти» під час кожного запуску (власник 2026-12-06: «программа после установки должна
 * быть в списке программ в виндовс при её удаление открывается специальная программа удаления в нашем дизайне»). Запис був
 * від 0.1.31 зі старою папкою (%LOCALAPPDATA%\Programs\EBox, якої вже немає) — «Видалити» вело в нікуди. Тепер, якщо запису
 * немає, він веде на неіснуючу програму, на іншу версію чи іншу папку, — переписуємо його на цю програму. Не чіпаємо запуски
 * зі збірки (win-unpacked) і з тимчасових папок, і чужу справжню встановлену EBox в іншій папці.
 */
/**
 * Запис «Видалити» веде саме туди, куди має: на Uninstall.exe у цій папці, якщо вона є, інакше на EBox.exe --uninstall.
 * Назви латиницею, тож reg query (текст у кодуванні консолі) порівнюємо прямо, без різниці великих і малих літер.
 */
const uninstallPointsHere = (command, dir) => String(command).trim().toLowerCase() === uninstallCommand(dir).toLowerCase()

async function healUninstallEntry() {
  if (!app.isPackaged || TEST_INSTALL || process.env.EBOX_SELFTEST) return
  const dir = path.dirname(process.execPath)
  if (/win-unpacked/i.test(dir) || dir.toLowerCase().startsWith(app.getPath('temp').toLowerCase())) return
  let info = null
  try {
    const out = String(await run('reg', ['query', UNINSTALL_KEY]))
    const value = (name) => (out.match(new RegExp(`${name}\\s+REG_SZ\\s+(.+)`)) || [])[1]?.trim() || ''
    info = { version: value('DisplayVersion'), location: value('InstallLocation'), uninstall: value('UninstallString') }
  } catch {
    info = null // запису немає
  }
  const registeredExe = info?.location ? path.join(info.location, `${APP_NAME}.exe`) : ''
  const registeredHere = Boolean(info) && samePath(info.location, dir)
  const stale = !info || !registeredExe || !fs.existsSync(registeredExe)
  if (registeredHere && info.version === app.getVersion() && uninstallPointsHere(info.uninstall, dir)) return
  if (!registeredHere && !stale && !samePath(dir, INSTALL_DIR)) return // справжня EBox в іншій папці — її запис
  noteCrash('heal uninstall entry', JSON.stringify(info), '→', dir) // у журнал: видно, що запис виправлено
  await registerUninstall(dir)
}

async function runSilentUpdate() {
  const from = process.env.EBOX_UPDATE_TARGET || INSTALL_DIR
  // EBox з Program Files (0.1.37–0.1.51) переїжджає в папку користувача — далі оновлюється без дозволу адміністратора
  const target = samePath(from, PROGRAM_FILES_DIR) ? INSTALL_DIR : from
  createSetupWindow('update', target)
  const send = (channel, value) => setupWindow && !setupWindow.isDestroyed() && setupWindow.webContents.send(channel, value)
  try {
    send('setup:progress', { step: 'prepare', waiting: true })
    for (let i = 0; i < 240 && ((await runningFrom(from)) || (await runningFrom(target))); i += 1) await new Promise((r) => setTimeout(r, 500))
    await performInstall({ dir: target, desktopShortcut: fs.existsSync(DESKTOP_LNK), autoStart: readSettings().autoStart }, (v) => send('setup:progress', v))
    if (process.env.EBOX_UPDATE_LAUNCH === '1') launchApp(path.join(target, `${APP_NAME}.exe`))
    send('setup:updated', true)
    setTimeout(() => app.quit(), 1200)
  } catch (err) {
    noteCrash('silent update failed', err?.message)
    // вікно помилки замість вікна поступу (там же «Надіслати розробнику»); закриють його — вийде й оновлювач
    showCrashWindow({
      kind: 'update',
      page: 'Оновлення',
      title: 'Не вдалося оновити EBox',
      text: `${(err && err.message) || 'Не вдалося оновити'}. Запустіть EBox ще раз — оновлення спробує встановитись знову.`,
      what: `Тихе оновлення до ${app.getVersion()}: ${(err && err.message) || 'помилка'}`,
      stack: err?.stack ?? '',
    })
    if (crashWindow) {
      setupWindow?.hide()
      crashWindow.on('closed', () => setupWindow?.isDestroyed() || setupWindow?.close())
    } else send('setup:update-error', (err && err.message) || 'Не вдалося оновити')
  }
}

let lastInstalledExe = null
ipcMain.handle('setup:launch', () => {
  const exe = lastInstalledExe || path.join(INSTALL_DIR, `${APP_NAME}.exe`)
  launchApp(exe)
  setTimeout(() => app.quit(), 300)
})

/**
 * Повне видалення (рішення власника 2026-12-02: «не нав’язувати свою програму — хто хоче видалити, видаляє без
 * проблем»). Одразу: ярлики (меню «Пуск», робочий стіл, закріплений на панелі задач), запис у «Програми та
 * компоненти», запуск разом з Windows (і старої EBox 1.x). Після виходу вікна видалення — окремий прихований
 * PowerShell: закриває EBox, що ще працює з цієї папки (трей), видаляє папку програми (з повтором, поки файли
 * звільняться), тимчасові файли EBox (%TEMP%) і завантажені оновлення та кеш. removeData — ще й дані на цьому
 * комп’ютері (%APPDATA%\EBox, %LOCALAPPDATA%\EBox, папка старих збірок %APPDATA%\@ebox): вхід, налаштування,
 * копія для роботи без інтернету. Дані на сервері не чіпаємо.
 */
function cleanupTargets({ dir, removeData }) {
  const userData = app.getPath('userData')
  const temp = app.getPath('temp')
  const paths = [dir, `${dir}.installing`, `${dir}.old`, path.join(temp, 'EBox-setup'), path.join(temp, 'ebox-selftest'), path.join(temp, 'ebox-elevated')]
  const patterns = [[temp, 'ebox-label-*'], [temp, 'ebox-copy-*']]
  if (removeData) {
    paths.push(userData)
    if (!TEST_INSTALL) {
      paths.push(path.join(process.env.LOCALAPPDATA || '', APP_NAME), path.join(app.getPath('appData'), '@ebox'))
    }
  } else {
    // дані лишаються, а тимчасове — ні: завантажені оновлення, кеші, звіти про збої
    for (const name of ['updates', 'Cache', 'Code Cache', 'GPUCache', 'GrShaderCache', 'ShaderCache', 'GPUPersistentCache', 'DawnGraphiteCache', 'DawnWebGPUCache', 'Crashpad', 'blob_storage']) {
      paths.push(path.join(userData, name))
    }
  }
  // запобіжник: ніколи не видаляти корінь диска чи системні папки користувача
  const forbidden = [process.env.LOCALAPPDATA, app.getPath('appData'), app.getPath('home'), app.getPath('desktop'), app.getPath('documents'), temp, path.join(process.env.LOCALAPPDATA || '', 'Programs'), process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.ProgramW6432]
    .filter(Boolean)
    .map((p) => path.resolve(p).toLowerCase())
  const safe = (p) => {
    const full = path.resolve(p)
    return Boolean(p) && path.parse(full).root.toLowerCase() !== full.toLowerCase() && !forbidden.includes(full.toLowerCase())
  }
  return { paths: paths.filter(safe), patterns }
}

async function startCleanup({ dir, removeData }) {
  const { paths, patterns } = cleanupTargets({ dir, removeData })
  const q = (s) => `'${String(s).replace(/['‘’‚‛]/g, "$&$&")}'` // PowerShell: і « ’ » — лапки
  const script = [
    "$ErrorActionPreference = 'SilentlyContinue'",
    `Wait-Process -Id ${process.pid} -Timeout 30`,
    `$dir = ${q(path.resolve(dir))}`,
    // EBox, що ще працює з цієї папки (у треї), — закрити
    'for ($i = 0; $i -lt 20; $i++) {',
    `  $running = @(Get-Process -Name ${q(APP_NAME)} | Where-Object { $_.Path -and $_.Path.StartsWith($dir + '\\', [System.StringComparison]::OrdinalIgnoreCase) })`,
    '  if ($running.Count -eq 0) { break }',
    '  $running | Stop-Process -Force',
    '  Start-Sleep -Milliseconds 500',
    '}',
    `foreach ($p in @(${paths.map(q).join(', ')})) {`,
    '  for ($i = 0; $i -lt 15 -and (Test-Path -LiteralPath $p); $i++) {',
    '    Remove-Item -LiteralPath $p -Recurse -Force',
    '    if (Test-Path -LiteralPath $p) { Start-Sleep -Seconds 1 }',
    '  }',
    '}',
    ...patterns.map(([where, mask]) => `Get-ChildItem -LiteralPath ${q(where)} -Filter ${q(mask)} | Remove-Item -Recurse -Force`),
    // сам скрипт — теж геть
    'Remove-Item -LiteralPath $MyInvocation.MyCommand.Path -Force',
  ].join('\r\n')
  const file = path.join(app.getPath('temp'), `ebox-uninstall-${process.pid}.ps1`)
  // UTF-8 з BOM — щоб Windows PowerShell 5.1 прочитав шляхи з кирилицею
  fs.writeFileSync(file, '﻿' + script, 'utf8')
  // запуск через WMI (Win32_Process.Create), прихованим: так прибирання не належить вікну видалення і не закривається
  // разом з ним, хоч би хто його відкрив (звичайний дочірній процес у «завданні» Windows закрився б з батьком)
  const command = `powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File "${file}"`
  // папку в Program Files видалити може лише адміністратор — прибирання з дозволом Windows (UAC); не дозволили —
  // звичайне (ярлики, запис і дані геть, папка програми лишиться)
  if (!TEST_INSTALL && !canWrite(path.dirname(path.resolve(dir)))) {
    const args = `-NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File "${file}"`
    const elevated = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `Start-Process -FilePath 'powershell.exe' -ArgumentList ${q(args)} -Verb RunAs -WindowStyle Hidden`]).then(
      () => true,
      () => false
    )
    if (elevated) return
  }
  return run('powershell.exe', [
    '-NoProfile',
    '-NonInteractive',
    '-Command',
    `$si = New-CimInstance -ClassName Win32_ProcessStartup -ClientOnly -Property @{ ShowWindow = [uint16]0 }; ` +
      `$r = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = ${q(command)}; ProcessStartupInformation = $si }; ` +
      `if ($r.ReturnValue -ne 0) { exit 1 }`,
  ]).catch(() => {
    // WMI недоступний — звичайним способом
    spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', file], {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
    }).unref()
  })
}

ipcMain.handle('setup:uninstall', async (_e, { removeData = true } = {}) => {
  const dir = uninstallDir()
  if (!TEST_INSTALL) {
    for (const lnk of [START_MENU_LNK, DESKTOP_LNK, PINNED_LNK]) fs.rmSync(lnk, { force: true })
    await run('reg', ['delete', UNINSTALL_KEY, '/f']).catch(() => {})
    app.setLoginItemSettings({ openAtLogin: false, path: path.join(dir, `${APP_NAME}.exe`) })
    for (const name of ['app.ebox.desktop', 'ua.org.ebox.desktop', APP_NAME]) {
      await run('reg', ['delete', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run', '/v', name, '/f']).catch(() => {})
    }
  }
  // папку програми видаляємо вже після виходу (запущений .exe не можна видалити)
  await startCleanup({ dir, removeData: Boolean(removeData) })
  setTimeout(() => app.quit(), 1500)
  return true
})

// «Налаштування» → «Система» → «Видалити EBox з комп’ютера»: відкриває те саме вікно видалення
ipcMain.handle('system:uninstall', () => {
  if (!app.isPackaged) return false
  spawn(process.execPath, ['--uninstall'], { detached: true, stdio: 'ignore', cwd: path.dirname(process.execPath), env: appEnv() }).unref()
  return true
})

/* ---------- запуск ---------- */

if (!elevatedJob && !elevatedRemove && !isSetup && !isUninstall && !app.requestSingleInstanceLock()) {
  log('second instance — quit')
  app.quit()
} else {
  // запустили ще раз (ярлик, коли програма в треї) — показати вікно
  app.on('second-instance', showMainWindow)
  app.whenReady().then(() => {
    log('ready', elevatedJob ? 'elevated-copy' : isSetup ? 'setup' : isUninstall ? 'uninstall' : 'app')
    if (elevatedJob) return runElevatedCopy(elevatedJob)
    if (elevatedRemove) return runElevatedRemove()
    if (isSetup && process.env.EBOX_UPDATE === '1') return runSilentUpdate()
    if (isSetup) return createSetupWindow('install')
    if (isUninstall) return createSetupWindow('uninstall')
    checkLastRun() // минулого разу EBox упала цілком — вікно помилки
    initWebBundle() // завантажений новіший інтерфейс (оновлення без установника), якщо є
    restrictPermissions()
    registerAppProtocol()
    createMainWindow()
    if (!process.env.EBOX_SELFTEST) createTray()
    applyLoginItem(readSettings())
    startUpdateChecks()
    healUninstallEntry().catch((err) => noteCrash('heal uninstall entry', err?.message))
    // звіти розробнику, що чекали на зв’язок
    if (!process.env.EBOX_SELFTEST) {
      setTimeout(flushReports, 20000)
      setInterval(flushReports, 5 * 60 * 1000)
    }
    // стара версія, яку під час оновлення ще тримав якийсь процес, лишилась поруч («EBox.old») — прибираємо
    if (app.isPackaged) {
      ofs.promises.rm(`${path.dirname(process.execPath)}.old`, { recursive: true, force: true }).catch(() => {})
    }
  })
  app.on('window-all-closed', () => {
    // програма в треї живе й без вікон; виходимо лише в режимах встановлення / видалення
    if (elevatedJob || elevatedRemove || isSetup || isUninstall || quitting || !tray) app.quit()
  })
}
