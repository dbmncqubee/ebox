/**
 * «Видалити EBox.exe» (build/uninstaller/Uninstall.cs) — справжня програма видалення в папці EBox, не ярлик
 * (власник 2026-12-06). Компілятор C# є в кожній Windows (.NET Framework 4); результат — build/uninstaller/out,
 * звідти electron-builder кладе його поруч з EBox.exe (package.json → build.extraFiles). Значок — build/icon.ico.
 */
const { execFileSync } = require('child_process')
const fs = require('fs')
const path = require('path')

const root = path.join(__dirname, '..')
const csc = path.join(process.env.WINDIR || 'C:\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe')
const outDir = path.join(root, 'build', 'uninstaller', 'out')
const tmp = path.join(outDir, 'uninstall.exe')
const final = path.join(outDir, 'Видалити EBox.exe')

fs.rmSync(outDir, { recursive: true, force: true })
fs.mkdirSync(outDir, { recursive: true })
execFileSync(csc, ['/nologo', '/target:winexe', '/optimize+', '/codepage:65001', `/win32icon:${path.join(root, 'build', 'icon.ico')}`, `/out:${tmp}`, path.join(root, 'build', 'uninstaller', 'Uninstall.cs')], { stdio: 'inherit' })
fs.renameSync(tmp, final)
console.log(`uninstaller: ${path.relative(root, final)} · ${(fs.statSync(final).size / 1024).toFixed(1)} КБ`)
