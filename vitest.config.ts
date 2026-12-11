// a pretty standard config

import { defineConfig, mergeConfig } from 'vitest/config'
import viteConfig from './vite.config'

export default defineConfig(async () => {
  const resolvedViteConfig = await (typeof viteConfig === 'function'
    ? viteConfig({ command: 'serve', mode: 'test' })
    : viteConfig)

  return mergeConfig(resolvedViteConfig, {
    test: {
      // jsdom is the safe default; DOM-free test files opt into the much
      // cheaper node environment with a `// @vitest-environment node` first
      // line (jsdom setup costs ~1s per file, node is near-free).
      environment: 'jsdom',
      // Worker threads spawn faster than the default child-process forks.
      pool: 'threads',
      // Node >= 25 defines a global `localStorage` that is undefined without
      // --localstorage-file, and Vitest then keeps it instead of jsdom's.
      // Node 24 accepts the flag too.
      execArgv: ['--no-experimental-webstorage'],
      // The remote-app fixture's runtime plugin is real federation logic the
      // e2e suite depends on, so its unit tests run with the app's. So do
      // the render-parity scripts, which CI evaluation builds on, and the
      // full-app benchmark's helpers.
      include: [
        'src/**/*.{test,spec}.{ts,tsx}',
        'test/fixtures/remote-app/**/*.test.ts',
        'scripts/render-parity/**/*.test.ts',
        'scripts/bench-full-app/**/*.test.ts',
      ],
      setupFiles: ['./vitest-setup.ts'],
      coverage: {
        // Measure app source only; generated types, tests, and test
        // fixtures would otherwise dilute the numbers.
        include: ['src/**/*.{ts,tsx}'],
        exclude: [
          'src/**/*.{test,spec}.{ts,tsx}',
          'src/**/*.d.ts',
          'src/**/__mocks__/**',
        ],
        // text-summary for the terminal, html for local browsing
        // (coverage/index.html), lcov for CI tooling.
        reporter: ['text-summary', 'html', 'lcov'],
        // Coverage floor for the IndexedDB layer (REVIEW.md A8): enforced
        // whenever coverage is collected (npm run test:coverage). Floors
        // sit slightly below the measured 2026-07-20 levels (76% stmts /
        // 73% branches / 94% functions) so regressions fail loudly while
        // routine changes don't.
        thresholds: {
          'src/data/db/**/*.ts': {
            statements: 72,
            branches: 68,
            functions: 90,
            lines: 72,
          },
        },
      },
    },
  })
})
