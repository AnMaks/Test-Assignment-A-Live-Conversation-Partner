import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  build: {
    rollupOptions: {
      // Библиотеки отдельно от кода сайта: при обновлении сайта браузер берёт их из кэша
      output: { manualChunks: (id) => (id.includes('node_modules') ? (id.includes('lucide') ? 'icons' : 'vendor') : undefined) },
    },
  },
  server: {
    port: 5173,
    // xfwd: сервер видит настоящий адрес сайта (X-Forwarded-Host) и пропускает запросы со своей страницы
    proxy: { '/api': { target: 'http://localhost:3001', xfwd: true } },
  },
});
