import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

/**
 * Writes dist/manifest.json and limits host_permissions to the ONE Supabase
 * project in VITE_SUPABASE_URL (no broad *.supabase.co access).
 */
function extensionManifest(supabaseUrl: string): Plugin {
  return {
    name: 'mrt-extension-manifest',
    generateBundle() {
      const manifest = JSON.parse(fs.readFileSync(path.join(here, 'manifest.json'), 'utf8'));
      if (supabaseUrl) {
        manifest.host_permissions = [`${new URL(supabaseUrl).origin}/*`];
      }
      this.emitFile({
        type: 'asset',
        fileName: 'manifest.json',
        source: JSON.stringify(manifest, null, 2),
      });
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, here, '');

  return {
    root: here,
    plugins: [react(), extensionManifest(env.VITE_SUPABASE_URL ?? '')],
    build: {
      outDir: 'dist',
      emptyOutDir: true,
      // Extension pages must not contain inline scripts (MV3 CSP), so no polyfill.
      modulePreload: { polyfill: false },
      rollupOptions: {
        input: {
          popup: path.join(here, 'popup.html'),
          dashboard: path.join(here, 'dashboard.html'),
          'service-worker': path.join(here, 'src/background/service-worker.ts'),
        },
        output: {
          // The background script must have a fixed name listed in manifest.json.
          entryFileNames: (chunk) =>
            chunk.name === 'service-worker' ? 'service-worker.js' : 'assets/[name]-[hash].js',
          chunkFileNames: 'assets/[name]-[hash].js',
          assetFileNames: 'assets/[name]-[hash][extname]',
        },
      },
    },
  };
});
