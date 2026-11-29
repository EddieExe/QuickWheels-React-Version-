import js from '@eslint/js'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import { defineConfig, globalIgnores } from 'eslint/config'

export default defineConfig([
  globalIgnores(['dist']),
  {
    // Frontend (Vite/React) source — browser environment.
    // FIX: this used to be files: ['**/*.{js,jsx}'] with no path scoping,
    // so it matched EVERY .js file in the repo — including functions/,
    // which runs in Node, not a browser. That's why require/module/Buffer
    // showed as "not defined" in every functions/ file regardless of
    // which one you had open: the config was the same root cause across
    // all of them, not something specific to any single file. Scoping
    // this block to src/ and adding a separate Node-aware block below for
    // functions/ fixes it everywhere at once.
    files: ['src/**/*.{js,jsx}'],
    extends: [
      js.configs.recommended,
      reactHooks.configs.flat.recommended,
      reactRefresh.configs.vite,
    ],
    languageOptions: {
      ecmaVersion: 2020,
      globals: globals.browser,
      parserOptions: {
        ecmaVersion: 'latest',
        ecmaFeatures: { jsx: true },
        sourceType: 'module',
      },
    },
    rules: {
      'no-unused-vars': ['error', { varsIgnorePattern: '^[A-Z_]' }],
    },
  },
  {
    // Backend (Cloud Functions) — Node/CommonJS environment.
    files: ['functions/**/*.js'],
    extends: [js.configs.recommended],
    languageOptions: {
      ecmaVersion: 2020,
      sourceType: 'commonjs',
      globals: globals.node,
    },
    rules: {
      'no-unused-vars': [
        'error',
        { varsIgnorePattern: '^[A-Z_]', argsIgnorePattern: '^_' },
      ],
    },
  },
])