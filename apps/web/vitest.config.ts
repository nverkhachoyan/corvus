import path from 'node:path'
import tailwindcss from '@tailwindcss/vite'
import { tanstackRouter } from '@tanstack/router-plugin/vite'
import react from '@vitejs/plugin-react'
import { playwright } from '@vitest/browser-playwright'
import { defineConfig } from 'vitest/config'
import { kitCors } from './vite.config.ts'

const srcAlias = { '@': path.resolve(import.meta.dirname, './src') }
// Failure screenshots go in one ignored folder, which CI uploads when a run fails.
const screenshotDirectory = path.resolve(import.meta.dirname, '.vitest/screenshots')
// Pre-bundle UI dependencies so Vite doesn't trigger a mid-run dep reload in browser tests.
const browserOptimizeDeps = {
  include: [
    'react',
    'react-dom',
    'react-dom/client',
    'react/jsx-runtime',
    'react/jsx-dev-runtime',
    'class-variance-authority',
    'cn',
    'lucide-react',
    'use-stick-to-bottom',
    '@base-ui/react/alert-dialog',
    '@base-ui/react/button',
    '@base-ui/react/collapsible',
    '@base-ui/react/dialog',
    '@base-ui/react/menu',
    '@base-ui/react/popover',
    '@base-ui/react/progress',
    '@base-ui/react/radio',
    '@base-ui/react/radio-group',
    '@base-ui/react/select',
    '@base-ui/react/separator',
    '@base-ui/react/switch',
    '@base-ui/react/tabs',
    '@base-ui/react/toggle',
    '@base-ui/react/toggle-group',
    '@base-ui/react/tooltip',
    // Loaded on demand by src/lib/highlight.ts when a test shows code.
    'highlight.js/lib/core',
    ...[
      'bash',
      'c',
      'cpp',
      'css',
      'diff',
      'go',
      'javascript',
      'json',
      'makefile',
      'markdown',
      'python',
      'rust',
      'sql',
      'typescript',
      'x86asm',
      'xml',
      'yaml',
    ].map((grammar) => `highlight.js/lib/languages/${grammar}`),
  ],
}

export default defineConfig({
  test: {
    projects: [
      {
        resolve: { alias: srcAlias },
        test: {
          name: 'unit',
          environment: 'node',
          include: ['src/**/*.test.ts', 'scripts/**/*.test.ts'],
          exclude: ['src/**/*.browser.test.*'],
        },
      },
      {
        // Keeps src/routeTree.gen.ts current when tests run without the dev server.
        plugins: [
          tanstackRouter({ target: 'react', autoCodeSplitting: true, addExtensions: true }),
          react(),
          tailwindcss(),
          kitCors(),
        ],
        resolve: { alias: srcAlias },
        optimizeDeps: browserOptimizeDeps,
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
            screenshotDirectory,
            provider: playwright(),
            instances: [{ browser: 'chromium' }],
          },
        },
      },
      {
        // Wheel input over an explorer and kit layout depend on the engine.
        plugins: [react(), tailwindcss(), kitCors()],
        resolve: { alias: srcAlias },
        optimizeDeps: browserOptimizeDeps,
        test: {
          name: 'browser-firefox',
          include: [
            'src/features/explorer/explorerScroll.browser.test.tsx',
            'src/features/explorer/explorerLifecycle.browser.test.tsx',
            'src/features/explorer/kitCss.browser.test.tsx',
            'src/features/explorer/explorerContextLoss.browser.test.tsx',
            'src/features/reader/pdfPageView.browser.test.tsx',
          ],
          setupFiles: ['src/test/browserSetup.ts'],
          browser: {
            enabled: true,
            headless: true,
            screenshotDirectory,
            // Without this, Firefox refuses WebGL all session if its startup GL probe is slow.
            provider: playwright({
              launchOptions: { firefoxUserPrefs: { 'webgl.force-enabled': true } },
            }),
            instances: [{ browser: 'firefox' }],
          },
        },
      },
    ],
  },
})
