import path from 'node:path'
import type { WebBuild } from '@corvus/shared/build'
import { readBuildCommit } from '@corvus/shared/build-info'
import tailwindcss from '@tailwindcss/vite'
import { tanstackRouter } from '@tanstack/router-plugin/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'

// The API server's port, read from the same CORVUS_PORT the server uses (default 4321).
const apiPort = process.env.CORVUS_PORT ?? '4321'

/**
 * Built explorers run in sandboxed frames with an opaque origin and load the kit
 * (public/kit/) as CORS requests. Open CORS on /kit/ only, as `corvus serve` does.
 */
export function kitCors(): Plugin {
  return {
    name: 'corvus-kit-cors',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (req.url?.startsWith('/kit/')) {
          res.setHeader('Access-Control-Allow-Origin', '*')
          res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin')
        }
        next()
      })
    },
  }
}

/** Stamps the commit the bundle is built from, so Settings can tell a stale build from the server's. */
function buildStamp(): Plugin {
  return {
    name: 'corvus-build-stamp',
    async config() {
      const stamp: WebBuild = {
        commit: await readBuildCommit(path.resolve(import.meta.dirname, '../..')),
        builtAt: new Date().toISOString(),
      }
      return { define: { 'import.meta.env.CORVUS_WEB_BUILD': JSON.stringify(stamp) } }
    },
  }
}

export default defineConfig({
  // The router plugin generates src/routeTree.gen.ts from src/routes/ and must run before react().
  plugins: [
    tanstackRouter({ target: 'react', autoCodeSplitting: true, addExtensions: true }),
    react(),
    tailwindcss(),
    kitCors(),
    buildStamp(),
  ],
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, './src'),
    },
  },
  build: {
    // Read by scripts/check-bundle-budget.ts to size each route, which then deletes it.
    manifest: true,
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            // Libraries the first page needs change far less often than app code, so they get
            // their own long-cached chunk that app-only releases leave untouched.
            { name: 'vendor', test: /[\\/]node_modules[\\/]/, tags: ['$initial'] },
          ],
        },
      },
    },
  },
  server: {
    // Same loopback binding as `corvus serve`; a fixed port so an SSH tunnel stays valid.
    host: '127.0.0.1',
    // Accept the Host header `tailscale serve` forwards (https://<machine>.<tailnet>.ts.net/).
    allowedHosts: ['.ts.net'],
    port: 5173,
    strictPort: true,
    proxy: {
      '/api': {
        target: `http://127.0.0.1:${apiPort}`,
        changeOrigin: false,
        configure(proxy) {
          proxy.on('proxyReq', (proxyReq) => {
            if (proxyReq.getHeader('accept')?.toString().includes('text/event-stream')) {
              proxyReq.setHeader('accept-encoding', 'identity')
            }
          })
          proxy.on('proxyRes', (proxyRes) => {
            if (proxyRes.headers['content-type']?.includes('text/event-stream')) {
              proxyRes.headers['cache-control'] = 'no-cache'
              proxyRes.headers['x-accel-buffering'] = 'no'
            }
          })
        },
      },
    },
  },
})
