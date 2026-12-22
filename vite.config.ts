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

/** Website only: home screen icons, and what a shared link looks like. */
const siteHead = {
  name: 'site-head',
  transformIndexHtml: () => [
    { tag: 'link', attrs: { rel: 'manifest', href: '/site.webmanifest' }, injectTo: 'head' as const },
    { tag: 'link', attrs: { rel: 'apple-touch-icon', href: '/apple-touch-icon.png' }, injectTo: 'head' as const },
    { tag: 'meta', attrs: { name: 'description', content: 'Describe a Roblox game and walk around in it while your own Claude builds it.' }, injectTo: 'head' as const },
    { tag: 'meta', attrs: { property: 'og:title', content: 'Zest Studio' }, injectTo: 'head' as const },
    { tag: 'meta', attrs: { property: 'og:description', content: 'Describe a Roblox game. Walk around in it while it’s built.' }, injectTo: 'head' as const },
    { tag: 'meta', attrs: { property: 'og:image', content: '/share.jpg' }, injectTo: 'head' as const },
    { tag: 'meta', attrs: { name: 'twitter:card', content: 'summary_large_image' }, injectTo: 'head' as const },
  ],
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
    plugins: [react(), base64Files, ...(artifact ? [] : [siteHead])],
    define: { __ARTIFACT__: JSON.stringify(artifact) },
    resolve: {
      alias: { '@shared': path.resolve(import.meta.dirname, 'shared') },
    },
    build: {
      outDir: path.resolve(import.meta.dirname, artifact ? 'dist/artifact' : 'dist/client'),
      emptyOutDir: true,
      chunkSizeWarningLimit: 1500,
      rollupOptions: {
        // The Blender page is its own document: the browser rules Blender needs would get in the way of the rest.
        input: artifact ? undefined : { main: path.resolve(import.meta.dirname, 'client/index.html'), blender: path.resolve(import.meta.dirname, 'client/blender.html') },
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
