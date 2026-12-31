import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import reactHooks from 'eslint-plugin-react-hooks';
import reactRefresh from 'eslint-plugin-react-refresh';
import eslintConfigPrettier from 'eslint-config-prettier';
import globals from 'globals';

export default tseslint.config(
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/build/**',
      '**/coverage/**',
      'apps/api/src/generated/**',
      'apps/web/dist/**',
      // Plain .mjs dev scripts (scripts/make-moderator.mjs): the
      // type-aware rules crash on files with no type information.
      // The screenshot scripts live outside the working copy for
      // the same reason.
      'scripts/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommendedTypeChecked,
  eslintConfigPrettier,
  {
    // The ESLint config itself is plain JS with no tsconfig — no type-aware rules.
    files: ['eslint.config.mjs'],
    extends: [tseslint.configs.disableTypeChecked],
  },
  {
    rules: {
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/consistent-type-imports': 'error',
    },
  },
  {
    // NestJS API: Node environment, type-aware linting via its tsconfig
    files: ['apps/api/**/*.ts'],
    languageOptions: {
      globals: globals.node,
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      '@typescript-eslint/no-floating-promises': 'error',
    },
  },
  {
    // React web app: browser environment, type-aware linting via its tsconfigs
    files: ['apps/web/src/**/*.{ts,tsx}', 'apps/web/vite.config.ts', 'apps/web/vitest.config.ts'],
    languageOptions: {
      globals: globals.browser,
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    plugins: {
      'react-hooks': reactHooks,
      'react-refresh': reactRefresh,
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      'react-refresh/only-export-components': ['warn', { allowConstantExport: true }],
    },
  },
  {
    // Vite and Vitest configs run in Node
    files: ['apps/web/vite.config.ts', 'apps/web/vitest.config.ts'],
    languageOptions: {
      globals: globals.node,
    },
  },
  {
    // Playwright browser tests: Node environment, type-aware linting
    // via their own tsconfig.
    files: ['e2e/**/*.ts', 'playwright.config.ts'],
    languageOptions: {
      globals: globals.node,
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      '@typescript-eslint/no-floating-promises': 'error',
    },
  },
  {
    // Jest tests: Node + Jest globals; Supertest calls return promises
    // that are awaited, so no-floating-promises stays enabled.
    files: ['apps/api/**/*.spec.ts', 'apps/api/**/*.e2e-spec.ts'],
    languageOptions: {
      globals: { ...globals.node, ...globals.jest },
    },
  },
  {
    // Jest configs and the CI setup script are plain JS with no
    // tsconfig — no type-aware rules.
    files: ['apps/api/jest.config.js', 'apps/api/jest.db.config.js', 'apps/api/scripts/*.mjs'],
    extends: [tseslint.configs.disableTypeChecked],
    languageOptions: {
      globals: globals.node,
    },
  },
);
