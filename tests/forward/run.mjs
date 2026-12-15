#!/usr/bin/env node
// Forward test post-mortem on MOCK data: node tests/forward/run.mjs
// A strategy goes on a paper forward; a test hook pretends it started 400 bars ago and steps once. Every closed trade must carry
// MFE / MAE in ATR and a post-mortem category, every trade the regime of the bar before entry; the backtest category shares exist.
import { spawn } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
const HERE = path.dirname(fileURLToPath(import.meta.url)), ROOT = path.resolve(HERE, '..', '..');
const rows = []; const check = (name, ok, msg = '') => { rows.push(!!ok); console.log(`${ok ? '✓' : '✗'} ${name} — ${msg}`); };
const wait = ms => new Promise(r => setTimeout(r, ms));
const STRAT = '//@version=6\nstrategy("PM test", overlay = true, initial_capital = 10000, default_qty_type = strategy.percent_of_equity, default_qty_value = 10)\na = ta.atr(14)\nif ta.crossover(ta.ema(close, 5), ta.ema(close, 20)) and strategy.position_size == 0\n    strategy.entry("L", strategy.long)\nif strategy.position_size > 0\n    strategy.exit("X", "L", limit = strategy.position_avg_price + 2 * a, stop = strategy.position_avg_price - a)\n';
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ql-fw-')), port = 39600 + Math.floor(Math.random() * 90);
const srv = spawn(process.execPath, ['server.mjs'], { cwd: ROOT, env: { ...process.env, PORT: String(port), QL_HOME: home, MT5: '0', MOCK: '1', QL_PYTHON: '/bin/false' }, stdio: 'ignore' });
const U = `http://127.0.0.1:${port}`, get = p => fetch(U + p).then(r => r.json()), post = (p, b) => fetch(U + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b || {}) }).then(r => r.json());
try {
  for (let i = 0; i < 60; i++) { try { if ((await fetch(U + '/api/config')).ok) break; } catch { /* starting */ } await wait(300); }
  const st = await post('/api/forward/start', { code: STRAT, symbol: 'XAUUSD', interval: '15m', name: 'pm', telegram: false });
  check('forward started; backtest trades sorted into post-mortem categories', st.ok && Array.isArray(st.test.base.cats) && Math.abs(st.test.base.cats.reduce((s, c) => s + c.share, 0) - 1) < 1e-9, st.ok ? st.test.base.cats.map(c => `${c.k} ${(c.share * 100).toFixed(0)}%`).join(', ') : st.error);
  const rw = await post('/api/debug/forward-rewind', { id: st.test.id, bars: 400 });
  const J = rw.test.journal, closed = J.filter(j => j.xt && !j.vanished);
  check('forward trades recorded', closed.length >= 3, `${J.length} entries, ${closed.length} closed`);
  check('every closed trade: MFE / MAE in ATR, category, exit id', closed.every(j => Number.isFinite(j.mfe) && Number.isFinite(j.mae) && j.cat && j.exitId === 'X'), closed.slice(0, 3).map(j => `${j.cat} +${j.mfe}/−${j.mae}`).join(', '));
  check('every trade: regime of the bar before entry', J.every(j => j.reg && j.reg.sess), JSON.stringify(J[0] && J[0].reg));
  check('view: post-mortem shares and results by regime', rw.test.cats && rw.test.cats.reduce((s, c) => s + c.n, 0) === closed.length && rw.test.regs && rw.test.regs.sess, rw.test.cats.filter(c => c.n).map(c => `${c.k} ${c.n}`).join(', '));
} catch (e) { check('test ran', false, e.stack); }
finally { srv.kill(); }
console.log(`\n${rows.filter(Boolean).length}/${rows.length} passed`); process.exitCode = rows.every(Boolean) ? 0 : 1;
