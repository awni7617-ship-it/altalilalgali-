// Drives WebKitGTK, the closest thing to iPhone Safari that runs on Linux.
// Needs: apt-get install webkit2gtk-driver xvfb
import { spawn } from 'child_process'; import fs from 'fs';
export async function start(port = 4455, size = [390, 844], display = ':77') {
  const xv = spawn('Xvfb', [display, '-screen', '0', '1400x1000x24', '-ac'], { stdio: 'ignore' }); await new Promise(r => setTimeout(r, 900));
  const env = { ...process.env, DISPLAY: display, LIBGL_ALWAYS_SOFTWARE: '1', WEBKIT_DISABLE_SANDBOX_THIS_IS_DANGEROUS: '1' };
  const d = spawn('WebKitWebDriver', ['--port=' + port], { env, stdio: ['ignore', 'pipe', 'pipe'] }); let err = ''; d.stderr.on('data', x => err += x); await new Promise(r => setTimeout(r, 700));
  const call = async (m, p, b) => { const r = await fetch(`http://127.0.0.1:${port}${p}`, { method: m, body: b === undefined ? undefined : JSON.stringify(b) }); const j = await r.json(); if (j.value?.error) throw new Error(j.value.error + ': ' + j.value.message); return j.value; };
  const px = new URL(process.env.HTTPS_PROXY);
  const s = await call('POST', '/session', { capabilities: { alwaysMatch: { acceptInsecureCerts: true, proxy: { proxyType: 'manual', sslProxy: px.host, httpProxy: px.host, noProxy: ['localhost', '127.0.0.1'] }, 'webkitgtk:browserOptions': { binary: '/usr/lib/x86_64-linux-gnu/webkit2gtk-4.1/MiniBrowser', args: ['--automation', `--geometry=${size[0]}x${size[1] + 80}`] } } } });
  const b = '/session/' + s.sessionId;
  await call('POST', b + '/window/rect', { width: size[0], height: size[1] + 80 }).catch(() => {}); await call('POST', b + '/timeouts', { script: 60000, pageLoad: 60000 }).catch(() => {});
  const js = (src, ...args) => call('POST', b + '/execute/async', { script: `const cb=arguments[arguments.length-1];(async()=>{${src}})().then(r=>cb(r===undefined?null:r),e=>cb('JSERR '+(e&&(e.name+' '+e.message+' '+e.stack)||e)))`, args });
  return { caps: s.capabilities, js, go: u => call('POST', b + '/url', { url: u }), shot: async f => fs.writeFileSync(f, Buffer.from(await call('GET', b + '/screenshot'), 'base64')), stop: async () => { await call('DELETE', b).catch(() => {}); d.kill(); xv.kill(); }, err: () => err };
}
export const sleep = ms => new Promise(r => setTimeout(r, ms));
