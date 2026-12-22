// The Blender test page (/blender): makes a model with real Blender in this browser and says plainly
// whether this device can do it. Nothing here is sent anywhere.

import '../styles.css';
import './page.css';
import { MODELS, job } from './models';
import { BlenderError, canRun, downloadMb, runBlender, type Step } from './runtime';
import { clear, show } from './show';

const MARK = 'zest.blender.running';
const root = document.getElementById('root')!;
root.innerHTML = `
  <header><a href="/" class="bt-back">‹ Zest</a></header>
  <h1>Can this phone run Blender?</h1>
  <p class="bt-lead">Pick one. Real Blender starts inside this page and makes it here, with nothing to install.</p>
  <div class="bt-picks">${MODELS.map((m) => `<button type="button" data-id="${m.id}">${m.name}</button>`).join('')}</div>
  <div class="bt-stage"><div class="bt-view"></div><div class="bt-note" role="status"><small>It shows up here</small></div></div>
  <section class="bt-result" hidden></section>
  <p class="bt-fine">The first time downloads ${downloadMb} MB, so use Wi-Fi if you can. Keep this page open while it works. Blender is free software: <a class="bt-licence" href="#" target="_blank" rel="noopener">licence</a>.</p>`;

const $ = <T extends HTMLElement>(q: string) => root.querySelector<T>(q)!;
const note = $('.bt-note');
const result = $('.bt-result');
const buttons = [...root.querySelectorAll<HTMLButtonElement>('.bt-picks button')];
const store = {
  get: () => {
    try {
      return localStorage.getItem(MARK);
    } catch {
      return null;
    }
  },
  set: (v: string | null) => {
    try {
      if (v === null) localStorage.removeItem(MARK);
      else localStorage.setItem(MARK, v);
    } catch {
      /* private browsing: only means a crash isn't noticed afterwards */
    }
  },
};

function device(): string {
  const ua = navigator.userAgent;
  const ios = /(?:iPhone )?OS (\d+)[_.](\d+)/.exec(ua);
  const safari = /Version\/([\d.]+)/.exec(ua);
  const what = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Mac/.test(ua) ? 'Mac or iPad' : /Windows/.test(ua) ? 'Windows' : 'Computer';
  return [what, ios && /iPhone|iPad/.test(ua) ? `iOS ${ios[1]}.${ios[2]}` : '', safari ? `Safari ${safari[1]}` : ''].filter(Boolean).join(' · ');
}

function say(good: boolean, title: string, words: string, small = '') {
  result.hidden = false;
  result.className = `bt-result ${good ? 'good' : 'bad'}`;
  result.replaceChildren(...(['h2', 'p', 'small'] as const).map((t, i) => Object.assign(document.createElement(t), { textContent: [title, words, small][i] })).filter((e) => e.textContent));
  result.scrollIntoView({ block: 'end', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
}

const clock = (ms: number) => `${Math.max(1, Math.round(ms / 1000))} s`;
let busy = false;

async function make(id: string) {
  const model = MODELS.find((m) => m.id === id);
  if (!model || busy) return;
  busy = true;
  result.hidden = true;
  buttons.forEach((b) => ((b.disabled = true), b.classList.toggle('on', b.dataset.id === id)));
  clear();
  $('.bt-view').replaceChildren();
  const began = performance.now();
  let words = 'Getting Blender ready';
  let bar = 0;
  const draw = () => {
    note.innerHTML = '<span class="bt-words"></span><i><b></b></i><small></small>';
    note.querySelector('.bt-words')!.textContent = words;
    note.querySelector<HTMLElement>('b')!.style.width = `${Math.round(bar * 100)}%`;
    note.querySelector('small')!.textContent = clock(performance.now() - began);
  };
  const tick = setInterval(() => (note.querySelector('small')!.textContent = clock(performance.now() - began)), 1000);
  let steps = 0;
  const all = (model.script.match(/^step\(/gm)?.length ?? 1) + 1;
  const tell = (s: Step) => {
    if (s.phase === 'download') ((words = `Downloading Blender: ${Math.round((s.fraction ?? 0) * downloadMb)} of ${downloadMb} MB`), (bar = 0.4 * (s.fraction ?? 0)));
    else if (s.phase === 'start') ((words = 'Starting Blender'), (bar = 0.45));
    else ((words = s.text ?? words), (bar = 0.55 + (0.4 * steps++) / all));
    store.set(words);
    draw();
  };
  store.set(words);
  draw();
  try {
    const made = await runBlender(job(model.script), tell);
    words = 'Drawing it';
    bar = 0.98;
    store.set(words);
    draw();
    const triangles = await show($('.bt-view'), made.glb);
    note.replaceChildren();
    say(true, 'Yes, it works on this device', `Blender made the ${model.name.toLowerCase()} in ${clock(made.ms)}. Drag it to look around. Try another one to be sure.`, `${device()} · ${triangles.toLocaleString('en')} triangles · ${made.heapMb} MB · ${clock(performance.now() - began)} in all`);
  } catch (e) {
    note.replaceChildren();
    const lines = e instanceof BlenderError ? e.lines.filter((l) => !l.startsWith('@@')).slice(-3) : [];
    // Browsers each have their own words for a lost connection.
    const why = /fetch|network|load failed/i.test((e as Error).message) ? 'Check your internet connection and try again.' : (e as Error).message;
    say(false, 'It didn’t work this time', `It stopped at “${words}”. ${why}`, [device(), ...lines].join(' · '));
    console.error(e);
  } finally {
    clearInterval(tick);
    store.set(null);
    busy = false;
    buttons.forEach((b) => (b.disabled = false));
  }
}

buttons.forEach((b) => b.addEventListener('click', () => void make(b.dataset.id!)));
fetch('/blender-runtime/current.json')
  .then((r) => r.json())
  .then((c: { dir: string }) => ($<HTMLAnchorElement>('.bt-licence').href = `/blender-runtime/${c.dir}/LICENSE`))
  .catch(() => {});

const left = store.get();
store.set(null);
if (!canRun()) {
  buttons.forEach((b) => (b.disabled = true));
  say(false, 'This browser can’t run Blender', 'Open this page in Safari (not inside another app) and make sure your iPhone is up to date.', device());
} else if (left) say(false, 'The page closed while Blender was working', `It got as far as “${left}”. If you didn’t close it yourself, this device ran out of memory. Close your other apps and tabs and try once more.`, device());
