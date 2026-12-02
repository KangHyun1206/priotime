import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
const buildVersion = process.env.COMMIT_REF || new Date().toISOString();

export default defineConfig({
  define: { __APP_BUILD_ID__: JSON.stringify(buildVersion) },
  plugins: [
    react(),
    tailwindcss(),
    {
      name: 'app-version',
      generateBundle() {
        this.emitFile({
          type: 'asset',
          fileName: 'app-version.json',
          source: JSON.stringify({ version: buildVersion }),
        });
      },
    },
  ],
  server: {
    port: 5173,
    strictPort: true,
    proxy: { '/api': 'http://127.0.0.1:4000' },
  },
});
