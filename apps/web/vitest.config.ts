import { tanstackRouter } from '@tanstack/router-plugin/vite'
import react from '@vitejs/plugin-react'
import { playwright } from '@vitest/browser-playwright'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'unit',
          environment: 'node',
          include: ['src/**/*.test.ts'],
          exclude: ['src/**/*.browser.test.*'],
        },
      },
      {
        // Keeps src/routeTree.gen.ts current when tests run without the dev server.
        plugins: [
          tanstackRouter({ target: 'react', autoCodeSplitting: true, addExtensions: true }),
          react(),
        ],
        test: {
          name: 'browser',
          // One file at a time: files share one page, and a click in one steals keyboard focus
          // from another's Esc and shortcut tests.
          fileParallelism: false,
          include: ['src/**/*.browser.test.tsx'],
          setupFiles: ['src/test/browserSetup.ts'],
          browser: {
            enabled: true,
            headless: true,
            provider: playwright(),
            instances: [{ browser: 'chromium' }],
          },
        },
      },
    ],
  },
})
