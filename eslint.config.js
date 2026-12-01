import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import globals from 'globals';

export default tseslint.config(
  { ignores: ['dist/**', 'dist-bgsan/**', '.vercel/**', 'node_modules/**', 'source/**', 'coverage/**'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['src/**/*.ts', 'tests/**/*.ts'],
    languageOptions: { globals: { ...globals.browser } },
  },
  {
    files: ['tools/**/*.mjs', 'vite.config.ts', 'vite.bgsan.config.ts', 'eslint.config.js'],
    languageOptions: { globals: { ...globals.node } },
  },
);
