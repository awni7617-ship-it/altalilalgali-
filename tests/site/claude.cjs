#!/usr/bin/env node
// A stand-in for Claude Code: answers --version and auth status, and for a message builds one part
// with the game tools it was given, then says so. "slow" in the message makes it take its time.
const fs = require('fs');
const a = process.argv.slice(2);
if (a[0] === '--version') { console.log('2.1.400 (Claude Code)'); process.exit(0); }
if (a[0] === 'auth') { console.log(JSON.stringify({ loggedIn: !fs.existsSync(process.env.FAKE_SIGNED_OUT || '/nope'), authMethod: 'claude.ai' })); process.exit(0); }
let input = '';
const out = (o) => process.stdout.write(JSON.stringify(o) + '\n');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
process.stdin.on('data', (c) => (input += c));
process.stdin.on('end', async () => {
  const text = JSON.parse(input.trim()).message.content.filter((c) => c.type === 'text').map((c) => c.text).join('\n');
  const cfg = JSON.parse(fs.readFileSync(a[a.indexOf('--mcp-config') + 1], 'utf8'));
  if (process.env.FAKE_LOG) fs.appendFileSync(process.env.FAKE_LOG, JSON.stringify({ args: a, cfg, cwd: process.cwd() }) + '\n');
  const studio = cfg.mcpServers.studio;
  out({ type: 'system', subtype: 'init', session_id: 'sess-1', mcp_servers: studio ? [{ name: 'studio', status: 'connected' }] : [] });
  out({ type: 'rate_limit_event', rate_limit_info: { status: 'allowed', resetsAt: Math.floor(Date.now() / 1000) + 3600, rateLimitType: 'five_hour', utilization: 0.2 } });
  const steps = /slow/.test(text) ? 12 : 1;
  for (let i = 0; studio && i < steps; i++) {
    const args = { items: [{ class: 'Part', parent: 'Workspace', name: `Built${i}`, props: { Anchored: true } }] };
    out({ type: 'assistant', message: { content: [{ type: 'tool_use', id: `t${i}`, name: 'mcp__studio__create_instances', input: args }] } });
    let res;
    try {
      const r = await fetch(studio.url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...studio.headers },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'create_instances', arguments: args } }),
      });
      res = (await r.json()).result;
    } catch (e) {
      res = { isError: true, content: [{ type: 'text', text: String(e) }] };
    }
    out({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: `t${i}`, content: res.content, is_error: !!res.isError }] } });
    if (steps > 1) await wait(250);
  }
  const reply = studio ? 'Your part is in.' : '{"ok":true}';
  out({ type: 'assistant', message: { content: [{ type: 'text', text: reply }] } });
  out({ type: 'result', subtype: 'success', is_error: false, result: reply, session_id: 'sess-1', duration_ms: 10, num_turns: 1 });
});
