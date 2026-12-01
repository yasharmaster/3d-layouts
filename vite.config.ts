import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';

// Multi-page static build with base './':
// - index.html (hub landing page)
// - <layout-id>/index.html (thin MPA stubs that all share the same JS/CSS bundle)
export default defineConfig({
  base: './',
  build: {
    outDir: 'dist',
    sourcemap: true,
    chunkSizeWarningLimit: 1500,
    rollupOptions: {
      input: {
        main: resolve(import.meta.dirname, 'index.html'),
        bgsan: resolve(import.meta.dirname, 'bgsan/index.html'),
        'bgsan-e-1625': resolve(import.meta.dirname, 'bgsan-e-1625/index.html'),
        'jaipur-26x46-west-facing': resolve(import.meta.dirname, 'jaipur-26x46-west-facing/index.html'),
      },
    },
  },
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
  },
});
