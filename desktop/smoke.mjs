// Smoke test of a PACKAGED build: starts the bundled server the way the app does (the app's own executable in node mode)
// and checks that it answers, serves bars, runs Pine and has every file Panda needs.
// CI:  ELECTRON_RUN_AS_NODE=1 "<app executable>" desktop/smoke.mjs "<resources/server>"
// Local: node desktop/smoke.mjs .
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const SERVER_DIR = path.resolve(process.argv[2] || '.');
const PORT = 38000 + Math.floor(Math.random() * 900);
const base = `http://127.0.0.1:${PORT}`;
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ql-smoke-'));
const fails = [];
const ok = (cond, what) => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${what}`); if (!cond) fails.push(what); };
const sleep = ms => new Promise(r => setTimeout(r, ms));

// 1. files the packaged server and Panda need (a missing one broke a real release before: "Cannot find package 'pinets'")
for (const f of ['server.mjs', 'validate.mjs', 'repaint.mjs', 'forward.mjs', 'search.mjs', 'desk.mjs', 'history.mjs', 'lzma.mjs', 'public/index.html', 'public/app.js', 'public/shell.js', 'public/fonts/inter-latin-wght-normal.woff2',
  'agent/system.md', 'agent/video.md', 'agent/research.md', 'agent/autosearch.md', 'agent/ql.mjs', 'agent/commands.mjs', 'library', 'node_modules/pinets/package.json']) {
  ok(fs.existsSync(path.join(SERVER_DIR, f)), `file ${f}`);
}

const env = { ...process.env, ELECTRON_RUN_AS_NODE: '1', PORT: String(PORT), QL_HOME: home, MOCK: '1', MT5: '0', QL_PYTHON: 'none-smoke', CLAUDE_BIN: 'none-smoke' };
const srv = spawn(process.execPath, [path.join(SERVER_DIR, 'server.mjs')], { cwd: SERVER_DIR, env, stdio: ['ignore', 'pipe', 'pipe'] });
let log = '';
srv.stdout.on('data', d => { log += d; }); srv.stderr.on('data', d => { log += d; });
let exited = null; srv.on('exit', c => { exited = c; });

const get = async p => (await fetch(base + p)).json();
const post = async (p, b) => (await fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) })).json();
try {
  // 2. the server comes up
  let cfg = null;
  for (let i = 0; i < 90 && !cfg && exited === null; i++) { try { cfg = await get('/api/config'); } catch { await sleep(1000); } }
  ok(!!cfg, `server answers /api/config${exited !== null ? ` (exited with ${exited})` : ''}`);
  if (cfg) {
    // 3. bars
    const k = await get('/api/klines?symbol=BTCUSDT&interval=15m&limit=500');
    const n = (k.bars || []).length;
    ok(n >= 100, `bars served (${n})`);
    // 4. Pine runs (indicator and strategy)
    const ind = await post('/api/run', { code: '//@version=6\nindicator("EMA", overlay=true)\nplot(ta.ema(close, 20))\n', symbol: 'BTCUSDT', interval: '15m' });
    ok(ind.ok, `Pine indicator runs${ind.ok ? '' : ': ' + ind.error}`);
    const str = await post('/api/run', { code: '//@version=6\nstrategy("X", overlay=true)\nf = ta.ema(close, 10)\ns = ta.ema(close, 30)\nif ta.crossover(f, s)\n    strategy.entry("L", strategy.long)\nif ta.crossunder(f, s)\n    strategy.close("L")\n', symbol: 'BTCUSDT', interval: '15m' });
    ok(str.ok, `Pine strategy runs${str.ok ? '' : ': ' + str.error}`);
  }
} catch (e) {
  ok(false, `unexpected: ${e.message}`);
} finally {
  srv.kill();
  await sleep(500);
  try { fs.rmSync(home, { recursive: true, force: true }); } catch { /* temp */ }
}
if (fails.length) { console.log('\n--- server output ---\n' + log.slice(-4000)); console.log(`\n${fails.length} check(s) failed`); process.exit(1); }
console.log('\nsmoke test passed');
process.exit(0);
