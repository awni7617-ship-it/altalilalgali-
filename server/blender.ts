// Serves the Blender page and Blender itself (dist/client/blender-runtime, from scripts/blender-runtime.mjs).
// Blender uses threads, which browsers only allow on a page that is cut off from other websites, so
// that page gets its own rules. Blender's own code is somebody else's: it gets no network at all, so it
// can't reach anyone's games. On Cloudflare the same rules are in scripts/build-cloudflare.mjs.

import path from 'node:path';
import express, { type Express } from 'express';

const CODE = "default-src 'none'; script-src 'self' 'unsafe-eval' 'wasm-unsafe-eval'; worker-src 'self'; connect-src 'none'";

export function blenderFiles(app: Express, dist: string, csp: string): void {
  app.get('/blender', (_req, res) => {
    res.setHeader('Content-Security-Policy', csp.replace("script-src 'self'", "script-src 'self' 'wasm-unsafe-eval'"));
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    res.setHeader('Cross-Origin-Embedder-Policy', 'require-corp');
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(path.join(dist, 'blender.html'));
  });
  app.use('/blender-runtime', (_req, res, next) => {
    res.setHeader('Content-Security-Policy', CODE);
    res.setHeader('Cross-Origin-Embedder-Policy', 'require-corp');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    next();
  }, express.static(path.join(dist, 'blender-runtime'), { index: false, immutable: true, maxAge: '1y', setHeaders: (res, f) => void (path.basename(f) === 'current.json' && res.setHeader('Cache-Control', 'no-cache')) }));
}
