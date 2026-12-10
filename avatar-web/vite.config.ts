import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

/* Timestamp: 2026-12-10 | Author: Gemini CLI
 * Proxy /v1 and /health to the internal llama-server so local dev/preview works
 * same-origin with zero CORS issues (override via LLAMA_SERVER_URL env var). */
const llamaTarget = process.env.LLAMA_SERVER_URL || 'http://127.0.0.1:8080'

const sharedProxy = {
  '/api': { target: 'http://127.0.0.1:8765', ws: true },
  '/v1': { target: llamaTarget, changeOrigin: true },
  '/health': { target: llamaTarget, changeOrigin: true },
}

export default defineConfig({
  plugins: [react()],
  build: { target: 'es2022', sourcemap: true },
  server: {
    host: '127.0.0.1',
    port: 5173,
    proxy: sharedProxy,
  },
  preview: {
    host: '127.0.0.1',
    port: 4173,
    proxy: sharedProxy,
  },
})
