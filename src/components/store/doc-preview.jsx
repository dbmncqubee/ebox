import { useLayoutEffect, useRef, useState } from 'react'

import { FullscreenView } from '@/components/fullscreen-view'
import { Hint } from '@/components/ui/tooltip'
import { PAPER_SHADOW } from '@/lib/paper-look'

const A4_PX = (210 * 96) / 25.4
// на весь екран аркуш не ширший за 1,4 × A4 (≈ 1040px) — далі читати незручно
const MAX_SCALE = 1.4

/** Ширина елемента (стежить за зміною розміру). */
export function useWidth(ref, active = true) {
  const [width, setWidth] = useState(0)
  useLayoutEffect(() => {
    const element = ref.current
    if (!active || !element) return
    const measure = () => setWidth(element.clientWidth)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [ref, active])
  return width
}

const A4_HEIGHT_PX = (297 * 96) / 25.4

/**
 * Документ так, як його надруковано (той самий HTML), зменшений до width: аркуші A4 один під одним, між
 * ними видно тло. Аркуші — це <section class="page"> документа (lib/a4-pages.js ділить довгий документ на
 * сторінки); немає їх — один аркуш на весь вміст. Білий аркуш малюємо тут, під рамкою; сама рамка прозора.
 * iframe без скриптів. flat — без тіні й рамки (рамку дає картка довкола), між аркушами — сіра смуга.
 * Спільний з вікном друку документа (components/print/doc-print-dialog.jsx).
 */
export function DocSheet({ html, title, width, flat = false }) {
  const [layout, setLayout] = useState(null)
  const scale = width / A4_PX
  const height = layout?.height || A4_HEIGHT_PX
  const sheets = layout?.sheets ?? [{ top: 0, height }]
  return (
    <div
      className={flat ? 'relative shrink-0 overflow-hidden bg-gs-100' : 'relative shrink-0'}
      style={{ width: A4_PX * scale, height: height * scale }}
    >
      {sheets.map((sheet) => (
        <div
          key={sheet.top}
          // аркуш — заокруглений, з рамкою й тінню (варіант B «Рамка й тінь», lib/paper-look.js); flat — рамку й тінь дає картка
          className={flat ? 'absolute inset-x-0 bg-white' : 'absolute inset-x-0 rounded-md bg-white ring-1 ring-gs-line'}
          style={{ top: sheet.top * scale, height: sheet.height * scale, ...(flat ? {} : PAPER_SHADOW) }}
        />
      ))}
      <iframe
        title={title}
        srcDoc={html}
        sandbox="allow-same-origin"
        scrolling="no"
        tabIndex={-1}
        onLoad={(event) => {
          const doc = event.currentTarget.contentDocument
          if (!doc) return
          const pages = [...doc.querySelectorAll('.page')]
          const full = doc.documentElement.scrollHeight
          setLayout({
            height: full,
            sheets: pages.length ? pages.map((page) => ({ top: page.offsetTop, height: page.offsetHeight })) : [{ top: 0, height: full }],
          })
        }}
        // color-scheme: light — як у документа: інакше в темній темі браузер заливає рамку суцільним тлом
        className="pointer-events-none absolute top-0 left-0 origin-top-left border-0 bg-transparent [color-scheme:light]"
        style={{ width: A4_PX, height, transform: `scale(${scale})` }}
      />
    </div>
  )
}

/**
 * Документ A4 у панелі: білий аркуш одразу на панелі, на всю її ширину, без внутрішньої підкладки; заокруглений, тонка рамка
 * й м’яка тінь (варіант B «Рамка й тінь», власник 2026-12-11). Висота — за вмістом. Натиснули — той самий аркуш у ПОВНОРОЗМІРНОМУ вікні (FullscreenView): верхня панель —
 * назва → ×; вміст — аркуш по центру на сірому тлі на всю ширину (не ширше 1,4 × A4), прокручується;
 * нижня панель — actions (напр. «Друкувати»).
 */
export function DocPreview({ html, title, actions }) {
  const ref = useRef(null)
  const width = useWidth(ref)
  const [full, setFull] = useState(false)

  return (
    <>
      <Hint label="Відкрити на весь екран" follow>
      <button
        ref={ref}
        type="button"
        onClick={() => setFull(true)}
        aria-label={`Відкрити «${title}» на весь екран`}
        data-keep-frame=""
        className="surface block w-full shrink-0 cursor-pointer overflow-hidden rounded-md bg-white p-0 outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gs-blue"
        style={PAPER_SHADOW}
      >
        {width > 0 && <DocSheet html={html} title={title} width={width} flat />}
      </button>
      </Hint>
      <FullscreenView open={full} onOpenChange={setFull} title={title} footer={actions} bodyClassName="overflow-hidden p-0">
        <FullPage html={html} title={title} />
      </FullscreenView>
    </>
  )
}

/** Аркуш у вікні: сіре тло, аркуш по центру (16px від країв, не ширше 1,4 × A4), прокручується. */
function FullPage({ html, title }) {
  const ref = useRef(null)
  const width = useWidth(ref)
  return (
    <div ref={ref} className="min-h-0 flex-1 overflow-y-auto bg-gs-100 p-3">
      {width > 32 && (
        <div className="flex justify-center">
          <DocSheet html={html} title={title} width={Math.min(width - 32, A4_PX * MAX_SCALE)} />
        </div>
      )}
    </div>
  )
}
