import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  root: 'client',
  plugins: [react()],
  build: { outDir: '../dist', emptyOutDir: true },
  server: { proxy: { '/lan': 'http://localhost:3001', '/api': { target: 'http://localhost:3001', ws: true } } },
});
