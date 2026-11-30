import { tanstackRouter } from '@tanstack/router-plugin/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// The API server's port, read from the same CORVUS_PORT the server uses (default 4321).
const apiPort = process.env.CORVUS_PORT ?? '4321'

export default defineConfig({
  // The router plugin generates src/routeTree.gen.ts from src/routes/ and must run before react().
  plugins: [
    tanstackRouter({ target: 'react', autoCodeSplitting: true, addExtensions: true }),
    react(),
  ],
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
