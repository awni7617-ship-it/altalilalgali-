import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';

// `vite build --mode artifact` builds the claude.ai artifact (no server; see client/src/local)
// into dist/artifact.
export default defineConfig(({ mode }) => {
  const artifact = mode === 'artifact';
  return {
    root: path.resolve(import.meta.dirname, 'client'),
    base: artifact ? './' : '/',
    plugins: [react()],
    define: { __ARTIFACT__: JSON.stringify(artifact) },
    resolve: {
      alias: { '@shared': path.resolve(import.meta.dirname, 'shared') },
    },
    build: {
      outDir: path.resolve(import.meta.dirname, artifact ? 'dist/artifact' : 'dist/client'),
      emptyOutDir: true,
      chunkSizeWarningLimit: 1500,
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (id.includes('node_modules/three')) return 'three';
            if (id.includes('node_modules/@codemirror') || id.includes('node_modules/@lezer') || id.includes('node_modules/codemirror')) return 'codemirror';
            if (id.includes('node_modules/react')) return 'react';
          },
        },
      },
    },
    server: { fs: { allow: [path.resolve(import.meta.dirname)] } },
  };
});
