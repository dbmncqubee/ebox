/**
 * Чи немає в коді імен, яких ніхто не оголосив і не імпортував. Збірка такого не помічає: 2026-12-17 функцію перенесли в інший
 * файл, імпорт забули — і вікно «Змінити графік» падало з «ReferenceError: overlaps is not defined» уже на сайті.
 * Просте правило: ім’я вжито, а у файлі його ніде не оголошено (області видимості не розрізняємо — зайвого не скаже).
 *   node scripts/undefined-names-selftest.mjs  (або з файлами: … src/App.jsx)
 */
import { globSync, readFileSync } from 'node:fs'
import { parseAst } from 'rolldown/parseAst'

// те, що дає браузер або Node
const ENV = new Set([...Object.getOwnPropertyNames(globalThis), 'undefined', 'arguments', 'window', 'document', 'self', 'location', 'history', 'localStorage', 'sessionStorage', 'indexedDB', 'IDBKeyRange', 'caches', 'clients', 'registration', 'skipWaiting', 'getComputedStyle', 'matchMedia', 'requestAnimationFrame', 'cancelAnimationFrame', 'requestIdleCallback', 'cancelIdleCallback', 'alert', 'Image', 'Audio', 'AudioContext', 'Notification', 'FileReader', 'XMLHttpRequest', 'Worker', 'DOMParser', 'XMLSerializer', 'ResizeObserver', 'IntersectionObserver', 'MutationObserver', 'HTMLElement', 'HTMLInputElement', 'HTMLTextAreaElement', 'Element', 'Node', 'KeyboardEvent', 'PointerEvent', 'MouseEvent', 'DataTransfer', 'BarcodeDetector', 'CSS', 'Path2D', 'FontFace', 'OffscreenCanvas', 'createImageBitmap', 'EventSource', 'Storage', 'StorageEvent', 'innerWidth', 'innerHeight', 'scrollTo', 'PushManager', 'ClipboardItem', 'require', 'module', 'exports', '__dirname', '__filename'])

/** Імена, які оголошує зразок: x, { a, b: c = 1, ...d }, [e] */
function bind(p, out) {
  if (!p) return
  if (p.type === 'Identifier') out.add(p.name)
  else if (p.type === 'ObjectPattern') p.properties.forEach((x) => bind(x.type === 'RestElement' ? x.argument : x.value, out))
  else if (p.type === 'ArrayPattern') p.elements.forEach((x) => bind(x, out))
  else if (p.type === 'AssignmentPattern') bind(p.left, out)
  else if (p.type === 'RestElement') bind(p.argument, out)
}

function undefinedNames(code, lang = 'jsx') {
  const declared = new Set()
  const used = new Map()
  const use = (n) => used.has(n.name) || used.set(n.name, n.start)
  const walk = (n, parent, key) => {
    if (Array.isArray(n)) return n.forEach((x) => walk(x, parent, key))
    if (!n || typeof n.type !== 'string') return
    if (n.type === 'VariableDeclarator') bind(n.id, declared)
    if (/^Import(Default|Namespace)?Specifier$/.test(n.type)) return declared.add(n.local.name)
    if (n.type.startsWith('Function') || n.type === 'ArrowFunctionExpression') n.params.forEach((p) => bind(p, declared))
    if ((n.type.startsWith('Function') || n.type.startsWith('Class')) && n.id) declared.add(n.id.name)
    if (n.type === 'CatchClause') bind(n.param, declared)
    if (n.type === 'Identifier') {
      const name = (key === 'property' && parent.type === 'MemberExpression' && !parent.computed) || (key === 'key' && !parent.computed) || key === 'label' || parent.type === 'MetaProperty' || parent.type === 'ExportSpecifier'
      if (!name) use(n)
    }
    // <Button>, <Menu.Item> — компонент; <div>, <my-tag> — ні
    if (n.type === 'JSXIdentifier' && ((key === 'name' && /^[A-Z_$]/.test(n.name) && parent.type.startsWith('JSX') && parent.type !== 'JSXAttribute') || key === 'object')) use(n)
    // export { a } — тут a має бути оголошено; export { a } from '…' — ні
    if (n.type === 'ExportNamedDeclaration' && !n.source) n.specifiers.forEach((s) => use(s.local))
    // typeof x — безпечно й без оголошення
    if (n.type === 'UnaryExpression' && n.operator === 'typeof' && n.argument.type === 'Identifier') return
    for (const k in n) if (k !== 'type' && typeof n[k] === 'object') walk(n[k], n, k)
  }
  walk(parseAst(code, { lang }), { type: '' }, '')
  return [...used].filter(([name]) => !declared.has(name) && !ENV.has(name)).map(([name, at]) => ({ name, line: code.slice(0, at).split('\n').length }))
}

// сама перевірка вміє ловити те, заради чого її зроблено
const found = (code) => undefinedNames(code).map((x) => x.name).join()
const own = [
  [found('const a = [1]; b(a)'), 'b'],
  [found('export const X = () => <Row><Menu.Item a={q} /></Row>'), 'Row,Menu,q'],
  [found('import { b as c } from "x"; const { d: [e], ...f } = c; function g({ h = e }) { return f.zz + h + { i: 1 }.i } export { g }'), ''],
]
let bad = own.filter(([got, want]) => got !== want)
if (bad.length) console.error('FAIL сама перевірка', bad)

const files = process.argv[2] ? process.argv.slice(2) : globSync(['src/**/*.{js,jsx}', 'server/**/*.js', 'server.js', 'electron/**/*.{cjs,mjs}', 'public/*.js', 'scripts/*.{mjs,cjs}'])
for (const file of files) {
  for (const { name, line } of undefinedNames(readFileSync(file, 'utf8'))) {
    bad.push(name)
    console.error(`FAIL ${file.replaceAll('\\', '/')}:${line} — «${name}» ніде не оголошено й не імпортовано`)
  }
}
console.log(`${files.length} файлів, ${bad.length ? `проблем: ${bad.length}` : 'усі імена відомі'}`)
process.exit(bad.length ? 1 : 0)
