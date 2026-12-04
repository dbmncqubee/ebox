import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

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

export default defineConfig({
  // Относительные пути, чтобы сборка открывалась по file:// в Electron
  base: './',
  plugins: [react(), tailwindcss(), preloadFonts()],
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
      // акаунти й синхронізація: локальний server.js (PORT=8099 npm start)
      '/api': { target: 'http://localhost:8099', changeOrigin: true },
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
