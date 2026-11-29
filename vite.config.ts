import { defineConfig } from 'vitest/config';

// base './' keeps every URL in dist/ relative, so the same build works under
// https://yasharmaster.github.io/brigade-sanctuary-3d/ and at any domain root.
export default defineConfig({
  base: './',
  build: {
    outDir: 'dist',
    sourcemap: true,
    chunkSizeWarningLimit: 1500,
  },
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
  },
});
