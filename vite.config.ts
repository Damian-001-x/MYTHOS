import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  // Notes are lazy-loaded while users may have an unsaved draft open. Prime
  // their Markdown dependencies at dev-server startup to avoid a late reload.
  optimizeDeps: { include: ['react-markdown', 'remark-gfm', 'unist-util-visit'] },
  server: { host: '0.0.0.0', allowedHosts: ['.e2b.app'] },
  preview: { host: '0.0.0.0', allowedHosts: ['.e2b.app'] },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('/node_modules/@supabase/')) return 'supabase';
        },
      },
    },
  },
});
