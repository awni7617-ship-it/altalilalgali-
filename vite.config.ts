import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import fs from 'node:fs/promises';
import path from 'node:path';

/** `import data from './x.glb?b64'`: the file as a base64 string, inside the bundle (the artifact can't fetch it). */
const base64Files = {
  name: 'base64-files',
  enforce: 'pre' as const,
  async load(id: string) {
    if (!id.endsWith('?b64')) return null;
    const data = await fs.readFile(id.slice(0, -4));
    return `export default ${JSON.stringify(data.toString('base64'))};`;
  },
};

// `vite build --mode artifact` builds the claude.ai artifact (no server; see client/src/local)
// into dist/artifact.
export default defineConfig(({ mode }) => {
  const artifact = mode === 'artifact';
  return {
    root: path.resolve(import.meta.dirname, 'client'),
    base: artifact ? './' : '/',
    // Pictures for the website's front page; the artifact has no use for them.
    publicDir: artifact ? false : 'public',
    plugins: [react(), base64Files],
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
