import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { hostname } from 'node:os';
import { fileURLToPath, URL } from 'node:url';

// Browsers reach the backend only through this proxy; the backend itself stays on loopback.
const apiProxy = { '/api': { target: 'http://127.0.0.1:8000', changeOrigin: false } };

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  server: {
    host: '127.0.0.1',
    proxy: apiProxy,
    watch: { ignored: ['**/.local/**', '**/Claude-generated analytics dashboard sample/**', '**/public/licenses/**'] },
    fs: { deny: ['.env', '.env.*', '**/.git/**', '**/.local/**', '**/Claude-generated analytics dashboard sample/**'] },
  },
  // `npm run share` serves only the built dist/ folder on the local network (owner decision 2026-12-03).
  // IP addresses and localhost are always allowed; this adds this PC's own name, read at start-up.
  preview: {
    proxy: apiProxy,
    allowedHosts: [...new Set([hostname(), hostname().toLowerCase()])],
  },
});
