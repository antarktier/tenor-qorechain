import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, lazyPlugins } from 'vite-plus'

export default defineConfig({
  fmt: {
    singleQuote: true,
    semi: false,
    printWidth: 140,
    ignorePatterns: ['dist/**', 'node_modules/**', 'playwright-report/**', 'test-results/**', 'src/chain/tenor-abi.ts'],
  },
  lint: {
    ignorePatterns: ['dist/**', 'node_modules/**', 'playwright-report/**', 'test-results/**'],
    jsPlugins: [{ name: 'vite-plus', specifier: 'vite-plus/oxlint-plugin' }],
    rules: { 'vite-plus/prefer-vite-plus-imports': 'error' },
    options: { typeAware: true, typeCheck: true },
  },
  plugins: lazyPlugins(() => [react(), tailwindcss()]),
  clearScreen: false,
  build: {
    target: 'es2022',
    rolldownOptions: {
      onwarn(warning, warn) {
        if (warning.code === 'MODULE_LEVEL_DIRECTIVE' && warning.id?.includes('/@base-ui/')) return
        warn(warning)
      },
      output: {
        codeSplitting: { groups: [{ name: 'evm', test: /\/viem\// }, { name: 'qoresign', test: /\/(@qorechain|@noble)\// }] },
      },
    },
  },
  test: {
    name: 'app',
    environment: 'jsdom',
    include: ['src/**/*.test.{ts,tsx}'],
    setupFiles: ['./src/test/setup.ts'],
    css: false,
  },
})
