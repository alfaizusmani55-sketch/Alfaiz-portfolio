import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const here = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  root: path.join(here, 'client'),
  plugins: [react()],
  resolve: { alias: { '@shared': path.join(here, 'shared') } },
  server: {
    port: 5173,
    proxy: { '/api': { target: `http://localhost:${process.env.API_PORT || 4000}`, changeOrigin: false } },
    fs: { allow: [here] },
  },
  build: {
    outDir: path.join(here, 'client/dist'),
    emptyOutDir: true,
    chunkSizeWarningLimit: 1200,
    rollupOptions: {
      output: {
        // Keep big libraries in their own cached files
        manualChunks(id) {
          if (!id.includes('node_modules')) return undefined;
          if (/recharts|d3-|victory|es-toolkit|immer|redux|reselect/.test(id)) return 'charts';
          if (/react-dom|react-router|scheduler|\/react\//.test(id)) return 'react';
          return undefined;
        },
      },
    },
  },
});
