import { useLayoutEffect, useRef, useState } from 'react'

import { FullscreenView } from '@/components/fullscreen-view'
import { Hint } from '@/components/ui/tooltip'

const A4_PX = (210 * 96) / 25.4
// на весь екран аркуш не ширший за 1,4 × A4 (≈ 1040px) — далі читати незручно
const MAX_SCALE = 1.4

/** Ширина елемента (стежить за зміною розміру). */
function useWidth(ref, active = true) {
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

/** Аркуш A4 так, як його надруковано (той самий HTML), зменшений до width. iframe без скриптів. */
function Page({ html, title, width }) {
  const [height, setHeight] = useState(0)
  const scale = width / A4_PX
  return (
    <div
      className="relative shrink-0 overflow-hidden bg-white shadow-md ring-1 ring-black/5"
      style={{ width: A4_PX * scale, height: (height || 1123) * scale }}
    >
      <iframe
        title={title}
        srcDoc={html}
        sandbox="allow-same-origin"
        scrolling="no"
        tabIndex={-1}
        onLoad={(event) => setHeight(event.currentTarget.contentDocument?.documentElement.scrollHeight ?? 0)}
        className="pointer-events-none absolute top-0 left-0 origin-top-left border-0"
        style={{ width: A4_PX, height: height || 1123, transform: `scale(${scale})` }}
      />
    </div>
  )
}

/**
 * Документ A4 у панелі: білий аркуш на сірому тлі на всю ширину батька (16px поля), висота — за
 * вмістом. Натиснули — той самий аркуш у ПОВНОРОЗМІРНОМУ вікні (FullscreenView): верхня панель —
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
        className="flex shrink-0 cursor-pointer justify-center rounded-xl bg-gs-bg p-2 shadow-gs-border outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gs-blue"
      >
        {width > 32 && <Page html={html} title={title} width={width - 32} />}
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
    <div ref={ref} className="min-h-0 flex-1 overflow-y-auto bg-gs-100 p-2">
      {width > 32 && (
        <div className="flex justify-center">
          <Page html={html} title={title} width={Math.min(width - 32, A4_PX * MAX_SCALE)} />
        </div>
      )}
    </div>
  )
}
