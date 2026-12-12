// Найпростіший PDF з текстом для перевірки «Прихід з накладної» з PDF (scripts/invoice-selftest.mjs): стандартний шрифт
// Helvetica, кирилиця — однобайтовими кодами 128…255 з таблицею /ToUnicode (саме з неї pdf.js бере текст).
//   makeTextPdf([{ x, y, text, size? }], { width, height, lines }) → Uint8Array — одна сторінка;
//   makeTextPdf([[…сторінка 1], […сторінка 2]], …) — кілька сторінок (lines — однакові на всіх).

const esc = (s) => s.replace(/[\\()]/g, (c) => `\\${c}`)

export function makeTextPdf(items, { width = 595, height = 842, lines = [] } = {}) {
  const codes = new Map()
  let next = 128
  const encode = (text) => {
    let out = ''
    for (const ch of text) {
      const cp = ch.codePointAt(0)
      if (cp >= 32 && cp < 127) {
        codes.set(cp, cp)
        out += ch
        continue
      }
      if (!codes.has(cp)) {
        if (next > 255) throw new Error('Забагато різних літер для одного шрифту')
        codes.set(cp, next++)
      }
      out += String.fromCharCode(codes.get(cp))
    }
    return esc(out)
  }
  const pages = Array.isArray(items[0]) ? items : [items]
  const contents = pages.map((page) => {
    let content = ''
    for (const it of page) content += `BT /F1 ${it.size ?? 10} Tf ${it.x} ${it.y} Td (${encode(it.text)}) Tj ET\n`
    for (const [x0, y0, x1, y1] of lines) content += `${x0} ${y0} m ${x1} ${y1} l S\n`
    return content
  })
  const hex = (n, w) => n.toString(16).toUpperCase().padStart(w, '0')
  const pairs = [...codes].map(([cp, code]) => `<${hex(code, 2)}> <${hex(cp, 4)}>`)
  let bf = ''
  for (let i = 0; i < pairs.length; i += 100) bf += `${pairs.slice(i, i + 100).length} beginbfchar\n${pairs.slice(i, i + 100).join('\n')}\nendbfchar\n`
  const cmap = `/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n/CMapName /Adobe-Identity-UCS def\n/CMapType 2 def\n1 begincodespacerange\n<00> <FF>\nendcodespacerange\n${bf}endcmap\nCMapName currentdict /CMap defineresource pop\nend\nend\n`
  // 1 — каталог, 2 — сторінки, 3 — шрифт, 4 — /ToUnicode, далі на кожну сторінку: сторінка й її вміст
  const pageObj = (i) => 5 + i * 2
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Kids [${pages.map((_, i) => `${pageObj(i)} 0 R`).join(' ')}] /Count ${pages.length} >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding /ToUnicode 4 0 R >>',
    `<< /Length ${Buffer.byteLength(cmap, 'latin1')} >>\nstream\n${cmap}endstream`,
    ...contents.flatMap((content, i) => [
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] /Resources << /Font << /F1 3 0 R >> >> /Contents ${pageObj(i) + 1} 0 R >>`,
      `<< /Length ${Buffer.byteLength(content, 'latin1')} >>\nstream\n${content}endstream`,
    ]),
  ]
  let pdf = '%PDF-1.4\n'
  const offsets = []
  objects.forEach((body, i) => {
    offsets.push(Buffer.byteLength(pdf, 'latin1'))
    pdf += `${i + 1} 0 obj\n${body}\nendobj\n`
  })
  const xref = Buffer.byteLength(pdf, 'latin1')
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return new Uint8Array(Buffer.from(pdf, 'latin1'))
}
