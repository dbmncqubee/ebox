import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import path from "node:path";
import fs from "node:fs";
import zlib from "node:zlib";

// Після збірки: поруч із кожним js / css / svg — стиснуті копії .br і .gz (сервер віддає їх замість оригіналу)
const precompress = () => ({
  name: "ebox-precompress",
  apply: "build",
  closeBundle() {
    const dir = path.resolve(import.meta.dirname, "../server/public/assets");
    if (!fs.existsSync(dir)) return;
    for (const f of fs.readdirSync(dir)) {
      if (!/\.(js|css|svg|json)$/.test(f)) continue;
      const buf = fs.readFileSync(path.join(dir, f));
      if (buf.length < 1024) continue;
      fs.writeFileSync(path.join(dir, f + ".br"), zlib.brotliCompressSync(buf, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11 } }));
      fs.writeFileSync(path.join(dir, f + ".gz"), zlib.gzipSync(buf, { level: 9 }));
    }
  },
});

// Збірка сайту: npm run build → ../server/public (його віддає сервер на Railway)
export default defineConfig({
  plugins: [react(), tailwindcss(), precompress()],
  // час збірки сайту — видно в «Налаштування» → «Тема», щоб перевірити, що сервер віддає нову версію
  define: { __BUILD__: JSON.stringify(new Date().toISOString()) },
  resolve: { alias: { "@shared": path.resolve(import.meta.dirname, "../shared") } },
  build: { outDir: "../server/public", emptyOutDir: true, chunkSizeWarningLimit: 1500 },
});
