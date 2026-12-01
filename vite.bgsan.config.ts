import fs from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig, type Plugin } from 'vite';

const OUT_DIR = resolve(import.meta.dirname, 'dist-bgsan');
const BGSAN_PUBLIC_SRC = resolve(import.meta.dirname, 'public/layouts/bgsan');
const ALLOWED_DATA_FILES = ['config.json', 'site.json'] as const;

/**
 * Emits a strictly isolated, root-served static bundle for the public Brigade Sanctuary campus app:
 * - Promotes `dist-bgsan/bgsan/index.html` -> `dist-bgsan/index.html`
 * - Copies ONLY `public/layouts/bgsan/{config.json,site.json}` (never touches any unit layout)
 */
function bgsanStandalonePlugin(): Plugin {
  return {
    name: 'bgsan-standalone-bundle',
    closeBundle() {
      const nestedHtml = resolve(OUT_DIR, 'bgsan/index.html');
      const rootHtml = resolve(OUT_DIR, 'index.html');
      if (fs.existsSync(nestedHtml)) {
        fs.renameSync(nestedHtml, rootHtml);
        fs.rmSync(resolve(OUT_DIR, 'bgsan'), { recursive: true, force: true });
      }

      const dataOutDir = resolve(OUT_DIR, 'layouts/bgsan');
      fs.mkdirSync(dataOutDir, { recursive: true });
      for (const file of ALLOWED_DATA_FILES) {
        fs.copyFileSync(resolve(BGSAN_PUBLIC_SRC, file), resolve(dataOutDir, file));
      }
    },
  };
}

export default defineConfig({
  base: '/',
  publicDir: false,
  define: {
    'import.meta.env.VITE_STANDALONE': JSON.stringify('true'),
  },
  build: {
    outDir: 'dist-bgsan',
    emptyOutDir: true,
    sourcemap: false,
    chunkSizeWarningLimit: 1500,
    rollupOptions: {
      input: {
        main: resolve(import.meta.dirname, 'bgsan/index.html'),
      },
    },
  },
  preview: {
    port: 4174,
  },
  plugins: [bgsanStandalonePlugin()],
});
