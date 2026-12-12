import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

/**
 * Код програми — паралельно з читанням даних пристрою (власник 2026-12-06: «F5 очень долго»). main.jsx спершу чекає сховище
 * (IndexedDB, ~0,2–0,3 с на тисячах товарів) і лише потім імпортує boot.jsx — без цього браузер аж тоді починав завантажувати й
 * розбирати ~1 МБ коду. modulepreload лише завантажує й компілює модулі, НЕ виконує їх (порядок «спершу сховище» лишається).
 * Також сторінки «Товари» й «Каса» — найчастіші після F5.
 */
const PRELOAD_PAGES = /src[\/](boot.jsx|pages[\/](store-page|sale-page).jsx)$/
function preloadBoot() {
  return {
    name: 'ebox-preload-boot',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler(_html, ctx) {
        const bundle = ctx.bundle ?? {}
        const files = new Set()
        const css = new Set()
        const walk = (name) => {
          const chunk = bundle[name]
          if (!chunk || chunk.type !== 'chunk' || files.has(name)) return
          files.add(name)
          chunk.viteMetadata?.importedCss?.forEach((c) => css.add(c))
          chunk.imports.forEach(walk)
        }
        for (const [name, chunk] of Object.entries(bundle)) {
          if (chunk.type === 'chunk' && chunk.facadeModuleId && PRELOAD_PAGES.test(chunk.facadeModuleId)) walk(name)
        }
        return [
          ...[...css].map((file) => ({ tag: 'link', attrs: { rel: 'preload', as: 'style', href: `./${file}` }, injectTo: 'head' })),
          ...[...files].map((file) => ({ tag: 'link', attrs: { rel: 'modulepreload', crossorigin: '', href: `./${file}` }, injectTo: 'head' })),
        ]
      },
    },
  }
}

/**
 * Шрифт Jost (кирилиця й латиниця) — одразу з index.html, паралельно із запуском: інакше браузер просить його лише під
 * час першого показу, і текст спершу малюється системним шрифтом, а потім усе перемальовується й переміряється.
 */
function preloadFonts() {
  return {
    name: 'ebox-preload-fonts',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler(_html, ctx) {
        return Object.keys(ctx.bundle ?? {})
          .filter((file) => /jost-(cyrillic|latin)-wght-normal-[\w-]+\.woff2$/.test(file))
          .map((file) => ({ tag: 'link', attrs: { rel: 'preload', as: 'font', type: 'font/woff2', href: `./${file}`, crossorigin: '' }, injectTo: 'head' }))
      },
    },
  }
}

/**
 * Розпізнавач тексту (прихід з фото накладної) на сайті розробки — ті самі файли, що віддає server.js (/ocr/…,
 * server/ocr-files.js): з node_modules, не з dist/.
 */
function ocrFiles() {
  return {
    name: 'ebox-ocr-files',
    apply: 'serve',
    async configureServer(server) {
      const { ocrFile, ocrType } = await import('./server/ocr-files.js')
      const { createReadStream } = await import('node:fs')
      server.middlewares.use('/ocr/', (req, res, next) => {
        const file = ocrFile(decodeURIComponent((req.url ?? '').split('?')[0].replace(/^\//, '')))
        if (!file) return next()
        res.setHeader('Content-Type', ocrType(file))
        res.setHeader('Cache-Control', 'public, max-age=31536000, immutable')
        createReadStream(file).pipe(res)
      })
    },
  }
}

export default defineConfig({
  // Относительные пути, чтобы сборка открывалась по file:// в Electron
  base: './',
  plugins: [react(), tailwindcss(), preloadFonts(), preloadBoot(), ocrFiles()],
  build: {
    rollupOptions: {
      output: {
        // бібліотеки (React, Radix, форми…) — окремим файлом: між оновленнями інтерфейсу він не змінюється,
        // тож браузер і програма для Windows не завантажують його щоразу заново (оновлення менші й швидші)
        manualChunks(id) {
          if (/node_modules[\\/](react|react-dom|scheduler|react-router|react-router-dom|radix-ui|@radix-ui|react-hook-form|@hookform|zod|clsx|tailwind-merge|class-variance-authority)[\\/]/.test(id)) {
            return 'vendor'
          }
        },
      },
    },
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  server: {
    proxy: {
      // Фіскальний сервер ДПС не дозволяє запити прямо зі сторінки (немає CORS),
      // тому під час розробки запити йдуть через dev-сервер: /dps-fs/cmd → fs.tax.gov.ua/fs/cmd.
      // У програмі (Electron) запити робитиме головний процес, на сайті — сервер EBox.
      // акаунти й синхронізація: локальний server.js (PORT=8099 npm start); API_TARGET — інший (дві розробки поруч)
      '/api': { target: process.env.API_TARGET || 'http://localhost:8099', changeOrigin: true },
      // DPS_TARGET — інший сервер (напр. тестовий scripts/fake-dps.mjs: DPS_TARGET=http://localhost:8765)
      '/dps-fs': {
        target: process.env.DPS_TARGET || 'https://fs.tax.gov.ua:8643',
        changeOrigin: true,
        secure: true,
        rewrite: (url) => url.replace(/^\/dps-fs/, '/fs'),
      },
    },
  },
})
