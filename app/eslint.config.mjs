import js from '@eslint/js'
import { defineConfig, globalIgnores } from 'eslint/config'
import ts from 'typescript-eslint'
import vue from 'eslint-plugin-vue'
import globals from 'globals'
import prettier from 'eslint-config-prettier'

export default defineConfig(
  globalIgnores([
    'dist/**',
    '.e2e-local/**',
    'node_modules/**',
    'public/**',
    'playwright-report/**',
    'test-results/**',
    'coverage/**',
    'e2e/snapshots/**',
  ]),
  js.configs.recommended,
  ts.configs.recommended,
  vue.configs['flat/recommended'],
  {
    files: ['**/*.vue'],
    languageOptions: { parserOptions: { parser: ts.parser } },
    rules: {
      'vue/multi-word-component-names': [
        'error',
        { ignores: ['Home', 'Wallpapers', 'Collections', 'Favorites', 'Review', 'Audit'] },
      ],
    },
  },
  {
    files: ['**/*.{vue,ts,mjs}'],
    languageOptions: { globals: { ...globals.browser, ...globals.node } },
  },
  prettier,
)
