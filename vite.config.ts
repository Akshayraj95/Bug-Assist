import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { crx } from '@crxjs/vite-plugin';
import { resolve } from 'node:path';
import manifest from './manifest.config';

export default defineConfig(({ mode }) => ({
  plugins: [react(), crx({ manifest })],
  resolve: { alias: { '@': resolve(__dirname, 'src') } },
  build: {
    outDir: mode === 'e2e' ? 'dist-e2e' : 'dist',
    emptyOutDir: true,
    sourcemap: false,
    rollupOptions: {
      // Content scripts are registered at runtime (chrome.scripting.registerContentScripts),
      // so they are added as explicit inputs rather than via manifest.content_scripts.
      input: {
        contentIsolated: resolve(__dirname, 'src/content/index.ts'),
        contentMain: resolve(__dirname, 'src/content/main-world.ts'),
        // Opened in a tab once to grant microphone access (permission prompts cannot show in a side panel).
        micPermission: resolve(__dirname, 'src/permission/mic.html'),
        // Side panel, enabled per tab at runtime (not in the manifest, so it doesn't show on every tab).
        sidepanel: resolve(__dirname, 'src/sidepanel/index.html'),
        // Recorder window that owns the MediaRecorder while the side panel is hidden.
        recorder: resolve(__dirname, 'src/recorder/recorder.html'),
      },
      output: {
        entryFileNames: (chunk) =>
          chunk.name === 'contentIsolated'
            ? 'content/index.js'
            : chunk.name === 'contentMain'
              ? 'content/main-world.js'
              : 'assets/[name]-[hash].js',
        manualChunks: (id) =>
          id.includes('node_modules/konva') || id.includes('node_modules/react-konva')
            ? 'vendor-konva'
            : id.includes('node_modules/react') || id.includes('node_modules/scheduler')
              ? 'vendor-react'
              : undefined,
      },
    },
  },
  server: { port: 5173, strictPort: true, hmr: { port: 5173 } },
}));
