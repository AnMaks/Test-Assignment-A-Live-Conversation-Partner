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
    proxy: { '/api': 'http://localhost:3001' },
  },
});
