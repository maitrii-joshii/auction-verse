import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// In development, Vite proxies API and WebSocket traffic to the Nginx entry point (docker compose up).
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://localhost:8080',
      '/uploads': 'http://localhost:8080',
      '/socket.io': { target: 'http://localhost:8080', ws: true },
    },
  },
});
