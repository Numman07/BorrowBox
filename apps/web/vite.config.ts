import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    host: '127.0.0.1',
    port: 5173,
  },
  preview: {
    host: '127.0.0.1',
    port: 5173,
    // Content-Security-Policy for the preview server (correction
    // C; see docs/decisions/security-headers.md). The app serves
    // no inline scripts or styles and loads its images and API
    // calls from its own origin plus the API origin, so a strict
    // policy fits. `style-src 'unsafe-inline'` stays because
    // Tailwind v4 injects a small inline <style> at runtime and
    // some components set inline styles. The dev server is
    // intentionally left without the header (hot-module-reload
    // uses inline scripts and websockets).
    headers: {
      'Content-Security-Policy':
        "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: http://localhost:3000; connect-src 'self' http://localhost:3000; font-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
    },
  },
});
