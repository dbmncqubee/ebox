const { app, BrowserWindow } = require('electron')
const path = require('path'), fs = require('fs')
const names = process.argv.slice(-1)[0].split(',')
app.disableHardwareAcceleration()
app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 1000, height: 640, show: false, paintWhenInitiallyHidden: true, webPreferences: { backgroundThrottling: false } })
  for (const n of names) {
    await win.loadFile(path.join(__dirname, 'check', n + '.html'))
    await new Promise((r) => setTimeout(r, 400))
    const img = await win.webContents.capturePage()
    fs.writeFileSync(path.join(__dirname, 'check', n + '.png'), img.toPNG())
  }
  app.quit()
})
