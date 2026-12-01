/// <reference types="vitest/config" />
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// In dev, /api is proxied to the backend so no CORS setup or VITE_API_URL is needed.
// API_PROXY_TARGET lets the end-to-end tests point a second dev server at their own backend.
export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      '/api': { target: process.env.API_PROXY_TARGET ?? 'http://localhost:3000', changeOrigin: true },
    },
  },
  // Unit/component tests (`pnpm --filter frontend test`). jsdom = a simulated browser in Node.
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    clearMocks: true,
  },
})
