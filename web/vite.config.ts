import { defineConfig } from 'vite';

export default defineConfig({
  build: {
    outDir: '../dist/web',
    emptyOutDir: true,
    sourcemap: false,
    rollupOptions: {
      input: { main: 'index.html', voces: 'voces.html' },
    },
  },
  server: {
    // En desarrollo, las llamadas a la API van al servidor local.
    proxy: { '/api': 'http://127.0.0.1:4317' },
  },
});
