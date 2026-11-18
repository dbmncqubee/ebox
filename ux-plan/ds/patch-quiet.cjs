const fs = require('fs')
let s = fs.readFileSync(__dirname + '/gen.cjs', 'utf8')
const r = (a, b, all) => {
  if (!s.includes(a)) throw new Error('miss ' + a.slice(0, 60))
  s = all ? s.split(a).join(b) : s.replace(a, b)
}
r('<button class="e-btn e-btn--secondary e-btn--icon-sm" aria-label="Прибрати">', '<button class="e-btn e-btn--quiet e-btn--icon-sm" aria-label="Прибрати">', true)
r('<button class="e-btn e-btn--secondary e-btn--icon-sm" aria-label="Знижка">', '<button class="e-btn e-btn--quiet e-btn--icon-sm" aria-label="Знижка">', true)
r('| \\`quiet\\` | значок-дія в заголовку групи («+» біля «Ваші місця») |', '| \\`quiet\\` | маленький значок-дія 32px: «+» біля «Ваші місця», «×» «Прибрати» і «%» «Знижка» в картці кошика / документа |')
r('| \\`icon-sm\\` | 32×32 — кнопка-іконка в картці (рядок кошика) |', '| \\`icon-sm\\` | 32×32 — кнопка-іконка в картці (рядок кошика) — завжди \\`quiet\\`, без тла |')
r('праворуч угорі «Знижка» й «×» (\\`icon-sm\\`)', 'праворуч угорі «%» «Знижка» й «×» «Прибрати» (\\`quiet\\` \\`icon-sm\\` — без тла, сірі, світлішають при наведенні)')
fs.writeFileSync(__dirname + '/gen.cjs', s)

const f = 'C:/EBox/DESIGN.md'
let d = fs.readFileSync(f, 'utf8')
const a = '| `quiet` | значок-дія в заголовку групи («+» біля «Ваші місця») — без тла ні в спокої, ні при наведенні |'
if (!d.includes(a)) throw new Error('doc miss')
d = d.replace(a, '| `quiet` | маленький значок-дія 32px — без тла ні в спокої, ні при наведенні: «+» біля «Ваші місця», «×» «Прибрати» і «%» «Знижка» в картці кошика / документа (рішення власника 2026-11-18) |')
fs.writeFileSync(f, d)
console.log('ok')
