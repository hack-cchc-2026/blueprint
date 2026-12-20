import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const shared = new URL('../back/packages/shared/src', import.meta.url).pathname;

export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: {
    rollupOptions: {
      output: {
        // Serve MapLibre's module worker with the JavaScript MIME type on nginx.
        assetFileNames: asset => asset.names.includes('maplibre-gl-worker.mjs')
          ? 'assets/[name]-[hash].js' : 'assets/[name]-[hash][extname]',
      },
    },
  },
  resolve: { alias: { '@shared': shared }, dedupe: ['zod'] },
  server: {
    fs: { allow: ['.', shared] },
    host: '0.0.0.0',
    port: 5173,
    proxy: {
      '/api': {
        target: process.env.VITE_PROXY_TARGET || 'http://localhost:3000',
        changeOrigin: true,
      },
    },
  },
});
