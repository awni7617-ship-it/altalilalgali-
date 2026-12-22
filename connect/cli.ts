// zest-connect: links the Claude Code on this computer to your account on a Zest website, so games
// you build there (from any device) are built by your own Claude, on your own plan.
//
// It opens one connection to the website and waits. When you send a message there, it runs
// `claude -p` here with that message and the website's game tools, and passes the answer back.
// Claude gets none of its own tools (no files, no commands), and your Claude sign-in stays inside
// Claude Code: this program never reads or sends it.

import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline/promises';
import { spawn as spawnPlain } from 'node:child_process';
import { spawn } from 'cross-spawn';
import WebSocket from 'ws';
import { cliLine, CONNECT_VERSION, lighten, PROTOCOL, validRun, type FromComputer, type ToComputer } from '../shared/connect';
import { findClaude, INSTALL_CLAUDE, keepAwake, startClaude, type ClaudeStatus, type RunHandle } from '../server/claudecode';

const HOME = process.env.ZEST_CONNECT_HOME || path.join(os.homedir(), '.zest-connect');
const WORKSPACE = path.join(HOME, 'workspace');
const CONFIG = path.join(HOME, 'config.json');
const MAX_RUNS = 4;
/** Give up on builds when the website can't be reached for this long (it has put them aside by then). */
const GIVE_UP_MS = 150_000;
const MAX_WAITING = 64 * 1024 * 1024;

const color = process.stdout.isTTY && !process.env.NO_COLOR;
const paint = (n: number) => (s: string) => (color ? `\x1b[${n}m${s}\x1b[0m` : s);
const bold = paint(1);
const dim = paint(2);
const green = paint(32);
const yellow = paint(33);
const red = paint(31);
const say = (s = '') => console.log(s ? `  ${s}` : '');
const stamp = () => dim(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
/** Text from the website, safe to print. */
const clean = (s: unknown, max = 90) => {
  const t = String(s ?? '').replace(/[\p{Cc}\p{Cf}]/gu, ' ').replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
};

// ---- what we remember ------------------------------------------------------------------------

interface Linked {
  token: string;
  username: string;
}
interface Config {
  site?: string;
  sites: Record<string, Linked>;
}

function readConfig(): Config {
  try {
    const c = JSON.parse(fs.readFileSync(CONFIG, 'utf8')) as Config;
    return { site: c.site, sites: c.sites && typeof c.sites === 'object' ? c.sites : {} };
  } catch {
    return { sites: {} };
  }
}

function writeConfig(c: Config) {
  fs.mkdirSync(HOME, { recursive: true, mode: 0o700 });
  fs.writeFileSync(CONFIG, JSON.stringify(c, null, 2), { mode: 0o600 });
}

function forget(site: string) {
  const c = readConfig();
  delete c.sites[site];
  writeConfig(c);
}

/** The website this copy was made for (it is downloaded from there). */
function siteFromPackage(): string | undefined {
  try {
    return (JSON.parse(fs.readFileSync(path.join(__dirname, 'package.json'), 'utf8')) as { zestSite?: string }).zestSite;
  } catch {
    return undefined;
  }
}

function checkSite(v: string | undefined): string {
  let u: URL;
  try {
    u = new URL(v ?? '');
  } catch {
    throw new Error('Which website? Start this with the command shown on its Connect page, or add --site https://…');
  }
  const here = ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname);
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && here)) throw new Error('The website address has to start with https://');
  return u.origin;
}

// ---- Claude Code on this computer ---------------------------------------------------------------

function claudeEnv(): NodeJS.ProcessEnv {
  // As you have it. (CLAUDECODE only says "started from inside Claude Code", which would stop it.)
  const env = { ...process.env };
  delete env.CLAUDECODE;
  return env;
}

function bins(): string[] {
  if (process.env.CLAUDE_BIN) return [process.env.CLAUDE_BIN];
  const exe = process.platform === 'win32' ? 'claude.exe' : 'claude';
  return ['claude', path.join(os.homedir(), '.local', 'bin', exe)];
}

let claude: ClaudeStatus = { installed: false };
const usable = () => claude.installed && claude.loggedIn !== false;
async function lookAtClaude() {
  claude = await findClaude(bins(), claudeEnv());
  return claude;
}
const forSite = ({ installed, version, loggedIn, authMethod }: ClaudeStatus) => ({ installed, version, loggedIn, authMethod });

async function yes(question: string): Promise<boolean> {
  if (!process.stdin.isTTY) return false;
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const a = (await rl.question(`  ${question} ${dim('[Y/n]')} `)).trim().toLowerCase();
  rl.close();
  return !a || a.startsWith('y');
}

const runHere = (bin: string, args: string[]) =>
  new Promise<boolean>((resolve) => {
    const child = spawn(bin, args, { stdio: 'inherit', env: claudeEnv() });
    child.on('error', () => resolve(false));
    child.on('close', (code) => resolve(code === 0));
  });

/** Make sure Claude Code is here and signed in, asking before doing anything about it. */
async function prepareClaude() {
  await lookAtClaude();
  if (!claude.installed) {
    say(`${yellow('Claude Code isn’t installed on this computer yet.')}`);
    if (await yes(`Install it now with "${INSTALL_CLAUDE}"?`)) {
      await runHere('npm', ['install', '-g', '@anthropic-ai/claude-code']);
      await lookAtClaude();
    }
    if (!claude.installed) say(`Install it with ${bold(INSTALL_CLAUDE)}. I’ll notice when it’s there.`);
  }
  if (claude.installed && claude.loggedIn === false) {
    say(`${yellow('Claude Code isn’t signed in yet.')} You sign in with Claude itself, not with Zest.`);
    if (await yes('Open Claude Code’s own sign-in now?')) {
      await runHere(claude.bin!, ['auth', 'login']);
      await lookAtClaude();
    }
    if (claude.loggedIn === false) say(`Sign in with ${bold('claude auth login')}. I’ll notice when it’s done.`);
  }
  if (usable()) {
    say(`${green('✓')} Claude Code ${dim(claude.version ?? '')}`);
    if (process.env.ANTHROPIC_API_KEY) say(yellow('! ANTHROPIC_API_KEY is set, so Claude Code may bill that key instead of your Claude plan. Unset it to use your plan.'));
  }
}

// ---- linking -------------------------------------------------------------------------------------

async function post<T>(url: string, body: unknown): Promise<T> {
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(20_000) });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(data.error || `The website answered ${res.status}.`);
  return data;
}

function openBrowser(url: string) {
  if (process.env.ZEST_NO_BROWSER || process.env.SSH_CONNECTION) return;
  const [cmd, args] = process.platform === 'darwin' ? ['open', [url]] : process.platform === 'win32' ? ['cmd', ['/c', 'start', '""', url.replace(/&/g, '^&')]] : ['xdg-open', [url]];
  try {
    const c = spawnPlain(cmd as string, args as string[], { stdio: 'ignore', detached: true });
    c.on('error', () => undefined);
    c.unref();
  } catch {
    /* the address is on the screen */
  }
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const platform = () => ({ darwin: 'Mac', win32: 'Windows', linux: 'Linux' })[process.platform as string] ?? 'computer';

async function link(site: string): Promise<Linked> {
  for (;;) {
    const p = await post<{ secret: string; code: string; url: string; page: string; expiresIn: number; interval: number }>(`${site}/connect/start`, {
      name: os.hostname().replace(/\.(local|lan|home)$/i, '') || 'My computer',
      platform: platform(),
    });
    // The address to open has to be the website itself.
    const url = new URL(p.url).origin === site ? p.url : `${site}/connect`;
    say();
    say(`Link this computer to your account on ${bold(new URL(site).host)}:`);
    say();
    say(`   1. Open  ${bold(`${site}/connect`)}  ${dim('(on this computer or your phone)')}`);
    say(`   2. Check that it shows this code:  ${bold(green(p.code))}`);
    say();
    say(dim('Waiting for you to approve it there…'));
    openBrowser(url);
    const until = Date.now() + p.expiresIn * 1000;
    let misses = 0;
    while (Date.now() < until) {
      await wait(Math.max(1, p.interval) * 1000);
      let r: { state: string; token?: string; user?: { username: string } };
      try {
        r = await post(`${site}/connect/poll`, { secret: p.secret });
        misses = 0;
      } catch (e) {
        if (++misses > 20) throw e;
        continue;
      }
      if (r.state === 'denied') throw new Error('You said no on the website, so nothing was linked.');
      if (r.state === 'expired') break;
      if (r.state === 'linked' && r.token) {
        const linked = { token: r.token, username: clean(r.user?.username, 40) };
        const c = readConfig();
        c.site = site;
        c.sites[site] = linked;
        writeConfig(c);
        say(`${green('✓')} Linked to ${bold('@' + linked.username)}`);
        return linked;
      }
    }
    say(yellow('That code ran out. Here’s a new one.'));
  }
}

// ---- builds ----------------------------------------------------------------------------------------

interface Build {
  id: string;
  label: string;
  handle?: RunHandle;
  seq: number;
  /** Sent but not confirmed: sent again if the connection drops. */
  waiting: { seq: number; data: string }[];
  bytes: number;
  startedAt: number;
  over?: boolean;
}

const builds = new Map<string, Build>();
const active = () => [...builds.values()].filter((b) => !b.over);
let socket: WebSocket | undefined;
let welcomed = false;

const send = (m: FromComputer) => {
  if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(m));
};

function out(b: Build, make: (seq: number) => FromComputer) {
  const seq = ++b.seq;
  const data = JSON.stringify(make(seq));
  b.waiting.push({ seq, data });
  b.bytes += data.length;
  if (welcomed && socket?.readyState === WebSocket.OPEN) socket.send(data);
  if (b.bytes > MAX_WAITING && !b.over) b.handle?.stop(true);
}

function startBuild(m: Extract<ToComputer, { t: 'run' }>, site: string) {
  const label = clean(m.label) || 'a message';
  const refuse = (why: string) => {
    const b: Build = { id: String((m.run as { id?: unknown })?.id ?? '').slice(0, 80), label, seq: 0, waiting: [], bytes: 0, startedAt: Date.now(), over: true };
    builds.set(b.id, b);
    out(b, (seq) => ({ t: 'end', id: b.id, seq, code: null, stderr: '', error: why }));
  };
  // The website can ask for a message to be answered, and nothing else.
  if (!validRun(m.run) || (m.token !== undefined && !/^run-[0-9a-f]{48}$/.test(m.token)) || (m.run.build && !m.token)) return refuse('zest-connect didn’t understand that request. Start it again to update it.');
  if (builds.has(m.run.id)) return;
  if (active().length >= MAX_RUNS) return refuse('This computer is already running several builds. Wait for one to finish.');
  if (!claude.installed || !claude.bin) return refuse('Claude Code is not installed on your computer.');

  const { run } = m;
  const b: Build = { id: run.id, label, seq: 0, waiting: [], bytes: 0, startedAt: Date.now() };
  builds.set(b.id, b);
  // In a file only you can read, so the key isn't visible in the list of running programs.
  const mcpFile = path.join(WORKSPACE, `mcp-${crypto.randomBytes(6).toString('hex')}.json`);
  const mcpServers = m.token ? { studio: { type: 'http', url: `${site}/mcp`, headers: { Authorization: `Bearer ${m.token}` } } } : {};
  const finish = (error: string | undefined, code: number | null, stderr: string) => {
    b.over = true;
    fs.rmSync(mcpFile, { force: true });
    out(b, (seq) => ({ t: 'end', id: b.id, seq, code, stderr, error }));
    say(`${stamp()} ${error || code ? yellow('■ Ended early') : green('✓ Finished')}  ${label} ${dim(`(${Math.max(1, Math.round((Date.now() - b.startedAt) / 1000))}s)`)}`);
    if (error || code) void lookAtClaude().then(() => send({ t: 'claude', claude: forSite(claude) }));
  };
  say(`${stamp()} ${bold('▶ ' + (run.build ? 'Building' : 'Answering'))}  ${label}`);
  try {
    fs.mkdirSync(WORKSPACE, { recursive: true });
    fs.writeFileSync(mcpFile, JSON.stringify({ mcpServers }), { mode: 0o600 });
    b.handle = startClaude(
      claude.bin,
      run,
      { workspace: WORKSPACE, env: claudeEnv(), mcpConfig: mcpFile },
      { line: (line) => out(b, (seq) => ({ t: 'line', id: b.id, seq, line: lighten(line) })), end: (r) => finish(r.error, r.code, r.stderr) },
    );
    keepAwake(b.handle.pid);
  } catch (e) {
    finish((e as Error).message, null, '');
  }
}

function onMessage(m: ToComputer, site: string) {
  switch (m.t) {
    case 'welcome':
      welcomed = true;
      say(`${stamp()} ${green('● Connected')} as ${bold('@' + clean(m.user?.username, 40))}`);
      if (typeof m.latest === 'string' && m.latest !== CONNECT_VERSION) say(dim(`A newer zest-connect is ready: ${cliLine(site, clean(m.latest, 12))}`));
      if (!active().length) say(`${dim('Leave this window open and build from any device. Press Ctrl+C to disconnect.')}`);
      break;
    case 'run':
      startBuild(m, site);
      break;
    case 'stop':
      builds.get(m.id)?.handle?.stop(m.force);
      if (m.force && builds.get(m.id)?.over) builds.delete(m.id);
      break;
    case 'from': {
      const b = builds.get(m.id);
      if (b) for (const w of b.waiting) if (w.seq > m.seq) socket?.send(w.data);
      break;
    }
    case 'ack': {
      const b = builds.get(m.id);
      if (!b) break;
      while (b.waiting.length && b.waiting[0].seq <= m.seq) b.bytes -= b.waiting.shift()!.data.length;
      if (b.over && !b.waiting.length) builds.delete(b.id);
      break;
    }
    case 'ping':
      send({ t: 'pong' });
      break;
    case 'check':
      void lookAtClaude().then(() => send({ t: 'claude', claude: forSite(claude) }));
      break;
    case 'bye':
      say(`${stamp()} ${yellow(clean(m.why, 200) || 'The website closed the connection.')}`);
      if (m.unlinked) forget(site);
      quit(0);
  }
}

let leaving = false;
function quit(code: number): never {
  leaving = true;
  for (const b of active()) b.handle?.stop(true);
  try {
    socket?.close(4000, 'quit');
  } catch {
    /* going anyway */
  }
  setTimeout(() => process.exit(code), 300);
  // Stop everything else from carrying on meanwhile.
  throw new Quit();
}
class Quit extends Error {}

/** Stay connected until told otherwise. */
async function stay(site: string, linked: Linked) {
  let lostAt = 0;
  let tries = 0;
  // Installed or signed in a moment later: the website hears about it by itself.
  setInterval(async () => {
    if (usable() || !welcomed) return;
    await lookAtClaude();
    if (!usable()) return;
    say(`${stamp()} ${green('✓')} Claude Code is ready ${dim(claude.version ?? '')}`);
    send({ t: 'claude', claude: forSite(claude) });
  }, 8000);
  setInterval(() => {
    if (!lostAt || Date.now() - lostAt < GIVE_UP_MS || !builds.size) return;
    say(`${stamp()} ${yellow('Still offline, so the build was put aside.')} Tap “Keep building” on the website later.`);
    for (const b of active()) b.handle?.stop(true);
    builds.clear();
  }, 5000);

  for (;;) {
    const why = await new Promise<'closed' | 'unlinked' | 'refused'>((resolve) => {
      const ws = new WebSocket(`${site.replace(/^http/, 'ws')}/connect/ws`, { headers: { Authorization: `Bearer ${linked.token}` }, handshakeTimeout: 15_000, maxPayload: 32 * 1024 * 1024 });
      socket = ws;
      welcomed = false;
      let alive = Date.now();
      const watch = setInterval(() => {
        if (Date.now() - alive > 50_000) ws.terminate(); // the network went away without a word
      }, 5000);
      ws.on('ping', () => (alive = Date.now()));
      ws.on('unexpected-response', (_req, res) => {
        res.resume();
        clearInterval(watch);
        resolve(res.statusCode === 401 ? 'unlinked' : 'refused');
      });
      ws.on('open', () => {
        lostAt = 0;
        tries = 0;
        alive = Date.now();
        send({ t: 'hello', protocol: PROTOCOL, version: CONNECT_VERSION, claude: forSite(claude), runs: [...builds.values()].map((b) => ({ id: b.id, seq: b.seq })) });
      });
      ws.on('message', (raw) => {
        alive = Date.now();
        if (socket !== ws) return;
        try {
          onMessage(JSON.parse(raw.toString()) as ToComputer, site);
        } catch (e) {
          if (!(e instanceof Quit)) say(red(`Couldn’t read a message from the website: ${(e as Error).message}`));
        }
      });
      ws.on('error', () => undefined);
      ws.on('close', () => {
        clearInterval(watch);
        resolve('closed');
      });
    });
    if (why === 'unlinked') {
      forget(site);
      say(yellow('This computer isn’t linked any more. Start zest-connect again to link it.'));
      return quit(1);
    }
    if (leaving) return;
    if (!lostAt) {
      lostAt = Date.now();
      say(`${stamp()} ${yellow('○ Lost the connection.')} Trying again…`);
    }
    await wait(Math.min(30_000, 1000 * 2 ** Math.min(tries++, 5)) * (0.7 + Math.random() * 0.6));
  }
}

// ---- start ---------------------------------------------------------------------------------------

const HELP = `
  zest-connect ${CONNECT_VERSION}
  Lets a Zest website build your games with the Claude Code on this computer, on your own Claude plan.

    zest-connect            link this computer (first time) and stay connected
    zest-connect status     what is linked, and whether Claude Code is ready
    zest-connect logout     unlink this computer from the website

    --site https://…        the website (only needed if you didn’t get this from its Connect page)
`;

async function main() {
  const args = process.argv.slice(2);
  const at = args.indexOf('--site');
  const given = at >= 0 ? args.splice(at, 2)[1] : undefined;
  const command = args[0] ?? '';
  if (['help', '--help', '-h'].includes(command)) return console.log(HELP);
  if (['--version', '-v'].includes(command)) return console.log(CONNECT_VERSION);
  if (!['', 'login', 'status', 'logout'].includes(command)) throw new Error(`I don’t know “${clean(command, 30)}”. Try: zest-connect help`);
  if (Number(process.versions.node.split('.')[0]) < 18) throw new Error(`This needs Node.js 18 or newer (you have ${process.versions.node}). Get it at https://nodejs.org`);

  const config = readConfig();
  const site = checkSite(given ?? siteFromPackage() ?? config.site);
  say();
  say(`${bold('🍋 zest-connect')}  ${dim(new URL(site).host)}`);

  if (command === 'status') {
    await lookAtClaude();
    say(config.sites[site] ? `Linked to @${config.sites[site].username}` : 'Not linked yet.');
    return say(usable() ? `Claude Code is ready (${claude.version})` : (claude.message ?? 'Claude Code isn’t ready.'));
  }
  if (command === 'logout') {
    const linked = config.sites[site];
    if (!linked) return say('This computer isn’t linked.');
    await fetch(`${site}/connect/unlink`, { method: 'POST', headers: { Authorization: `Bearer ${linked.token}` }, signal: AbortSignal.timeout(15_000) }).catch(() => undefined);
    forget(site);
    return say('Unlinked. The website can’t use Claude on this computer any more.');
  }

  await prepareClaude();
  const linked = config.sites[site] ?? (await link(site));
  if (command === 'login') return say('Start it with: zest-connect');
  process.on('SIGINT', () => {
    say();
    say(active().length ? 'Disconnected. The build was put aside; tap “Keep building” on the website when you’re back.' : 'Disconnected.');
    try {
      quit(0);
    } catch {
      /* on the way out */
    }
  });
  process.on('SIGTERM', () => {
    try {
      quit(0);
    } catch {
      /* on the way out */
    }
  });
  await stay(site, linked);
}

main().catch((e) => {
  if (e instanceof Quit) return;
  say(red((e as Error).message.includes('fetch failed') ? 'Couldn’t reach the website. Check your internet connection and try again.' : (e as Error).message));
  process.exit(1);
});
