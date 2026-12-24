import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const api = process.env.TWIGGY_API ?? 'http://localhost:3001';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // Fonts stay separate files, so the server's content security policy needs no exception for them.
  build: { assetsInlineLimit: 0 },
  server: { port: 5173, proxy: { '/api': api, '/mcp': api } },
});
