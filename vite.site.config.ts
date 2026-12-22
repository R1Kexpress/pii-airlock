import { resolve } from 'node:path';
import { defineConfig } from 'vite';

/** Static landing page + in-browser regex demo (bundles src/detection and src/vault). */
export default defineConfig({
  root: 'site',
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: true,
    rollupOptions: {
      input: resolve(__dirname, 'site/index.html'),
    },
  },
  resolve: {
    alias: {
      '@': resolve(__dirname, 'src'),
    },
  },
});