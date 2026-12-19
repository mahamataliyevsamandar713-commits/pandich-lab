#!/usr/bin/env node
// Seconds timeframes: node tests/seconds/run.mjs
// MT5 side: the stand-in bridge (tests/broker/fake-bridge.mjs, broker A = UTC+2) answers `secbars` with 1-second bars for the last
// 1.2 days (no ticks in every 7th second). Binance side: the real public 1s klines (needs the internet).
import { spawn } from 'node:child_process'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
const HERE = path.dirname(fileURLToPath(import.meta.url)), ROOT = path.resolve(HERE, '..', '..');
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ql-sec-')), stateF = path.join(home, 'fake_mt5.json'), logF = path.join(home, 'bridge.log'), port = 39800 + Math.floor(Math.random() * 90);
fs.writeFileSync(stateF, JSON.stringify({ account: 'A' }));
const srv = spawn(process.execPath, ['server.mjs'], { cwd: ROOT, env: { ...process.env, PORT: String(port), QL_HOME: home, MT5: '1', MOCK: '0', QL_PYTHON: `${process.execPath} ${path.join(ROOT, 'tests', 'broker', 'fake-bridge.mjs')}`, FAKE_MT5_STATE: stateF, FAKE_LOG: logF, FAKE_TICK_DAYS: '1.2' }, stdio: 'ignore' });
const U = `http://127.0.0.1:${port}`, rows = [];
const check = (name, ok, msg = '') => { rows.push(!!ok); console.log(`${ok ? '✓' : '✗'} ${name} — ${msg}`); };
const get = p => fetch(U + p).then(r => r.json()), post = (p, b) => fetch(U + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b || {}) }).then(r => r.json());
const wait = ms => new Promise(r => setTimeout(r, ms));
const calls = () => { try { return fs.readFileSync(logF, 'utf8').trim().split('\n').filter(Boolean).length; } catch { return 0; } };
try {
  for (let i = 0; i < 60; i++) { try { if ((await fetch(U + '/api/config')).ok) break; } catch { /* starting */ } await wait(300); }
  for (let i = 0; i < 30; i++) { if ((await get('/api/mt5/state')).ready) break; await wait(300); }
  // timeframe grammar
  const tf = async x => (await get(`/api/klines?symbol=XAUUSDm&interval=${encodeURIComponent(x)}&limit=60`)).interval || null;
  const g = { '30s': await tf('30s'), '1S': await tf('1S'), '60s': await tf('60s'), '7s': await tf('7s'), '90s': await tf('90s') };
  check('seconds grammar: 30s, 1S → 1s, 60s → 1m; 7s and 90s refused (a second step must divide a minute)', g['30s'] === '30s' && g['1S'] === '1s' && g['60s'] === '1m' && !g['7s'] && !g['90s'], JSON.stringify(g));
  // 1s bars from ticks
  const c0 = calls();
  const k1 = await get('/api/klines?symbol=XAUUSDm&interval=1s&limit=600');
  const b1 = k1.bars || [], gaps = b1.filter(b => (b.time + 7200) % 7 === 3).length, steps = b1.slice(1).map((b, i) => b.time - b1[i].time);
  check('1s bars from the terminal ticks: UTC times (server UTC+2 removed), no bar in seconds without ticks', b1.length === 600 && gaps === 0 && steps.every(s => s >= 1) && steps.some(s => s === 2) && Math.abs(b1.at(-1).time - Date.now() / 1000) < 5, `${b1.length} bars, last ${b1.length && new Date(b1.at(-1).time * 1000).toISOString().slice(11, 19)}, ${k1.srcLabel}`);
  // 30s = aggregate of 1s
  const k30 = await get('/api/klines?symbol=XAUUSDm&interval=30s&limit=200'), b30 = k30.bars || [];
  const big = (await get('/api/klines?symbol=XAUUSDm&interval=1s&limit=7000')).bars || [];
  const x = b30.at(-5), part = big.filter(b => b.time >= x.time && b.time < x.time + 30);
  const same = part.length && x.open === part[0].open && x.close === part.at(-1).close && x.high === Math.max(...part.map(b => b.high)) && x.low === Math.min(...part.map(b => b.low)) && x.volume === part.reduce((s, b) => s + b.volume, 0);
  check('30s bar = its 1-second bars (open, high, low, close, tick volume); bars start on :00 / :30', same && b30.every(b => b.time % 30 === 0), `30s ${new Date(x.time * 1000).toISOString().slice(11, 19)}: O ${x.open} H ${x.high} L ${x.low} C ${x.close} V ${x.volume} from ${part.length} seconds`);
  // walking back through days, disk cache, the start of the tick history
  const c1 = calls(), kAll = await get('/api/klines?symbol=XAUUSDm&interval=30s&limit=5000'), bAll = kAll.bars || [];
  const dir = path.join(home, 'data', 'ticks', 'BrokerA-Demo', 'XAUUSDm'), files = fs.readdirSync(dir).filter(f => f.endsWith('.json.gz'));
  const span = bAll.length ? (bAll.at(-1).time - bAll[0].time) / 86400 : 0;
  check('more bars than one day: past days read day by day; it stops at the start of the tick history (1.2 days), not an error', bAll.length > 3000 && bAll.length < 5000 && span > 1.1 && span < 1.25 && !kAll.error, `${bAll.length} of 5000 bars over ${span.toFixed(2)} days, ${files.length} finished day(s) cached`);
  const c2 = calls(); await get('/api/klines?symbol=XAUUSDm&interval=30s&limit=4999');
  const asked = fs.readFileSync(logF, 'utf8').trim().split('\n').slice(c2).map(l => new Date(+l.split(' ')[1] * 1000).toISOString().slice(0, 10));
  check('finished days with ticks come from the disk cache, the bridge is asked only for today and empty days', files.length >= 1 && asked.length >= 1 && !asked.some(d => files.includes(d + '.json.gz')), `first walk ${c2 - c1} calls, again ${asked.length}: ${asked.join(', ')}; files ${files.join(', ')}`);
  // live: SSE every ~250 ms
  const ac = new AbortController(), msgs = [];
  fetch(`${U}/api/stream?subs=${encodeURIComponent('XAUUSDm|1s')}`, { signal: ac.signal }).then(async r => { const rd = r.body.getReader(), dec = new TextDecoder(); let buf = ''; for (;;) { const { value, done } = await rd.read(); if (done) break; buf += dec.decode(value); let i; while ((i = buf.indexOf('\n\n')) >= 0) { const ev = buf.slice(0, i); buf = buf.slice(i + 2); const d = ev.split('\n').find(l => l.startsWith('data: ')); if (d && !ev.startsWith('event:')) msgs.push({ at: Date.now(), m: JSON.parse(d.slice(6)) }); } } }).catch(() => {});
  await wait(3200); ac.abort();
  const times = msgs.map(x => x.m.bars.at(-1).time), newer = times.filter((t, i) => i && t > times[i - 1]).length;
  check('live 1s: updates several times a second, new bars every second', msgs.length >= 6 && newer >= 2, `${msgs.length} messages in 3.2 s, bar time advanced ${newer}×`);
  // Pine on seconds
  const code = '//@version=6\nindicator("sec")\nplot(timeframe.in_seconds(), "tf")\nplot(timeframe.isseconds ? 1 : 0, "isSec")\nplot(request.security(syminfo.tickerid, "30S", close), "c30")\n';
  const run = await post('/api/run', { code, symbol: 'XAUUSDm', interval: '5s', limit: 400 });
  const ser = (run.result && run.result.series) || [], last = k => { const d = (ser.find(x => x.title === k) || {}).data; return d && d.length ? d[d.length - 1].v : undefined; };
  check('Pine on 5s: timeframe.in_seconds() = 5, timeframe.isseconds, request.security("30S") works', run.ok !== false && last('tf') === 5 && last('isSec') === 1 && Number.isFinite(last('c30')), run.error || JSON.stringify({ tf: last('tf'), isSec: last('isSec'), c30: last('c30') }));
  // Binance: native 1s klines, other seconds built from them
  const kb = await get('/api/klines?symbol=BTCUSDT&interval=5s&limit=300'), bb = kb.bars || [];
  check('Binance 5s from native 1s klines', bb.length >= 250 && bb.every(b => b.time % 5 === 0) && Math.abs(bb.at(-1).time - Date.now() / 1000) < 30, kb.error || `${bb.length} bars, last ${bb.length && new Date(bb.at(-1).time * 1000).toISOString().slice(11, 19)}`);
} catch (e) { check('test ran', false, e.stack); }
finally { srv.kill(); }
console.log(`\n${rows.filter(Boolean).length}/${rows.length} passed`); process.exitCode = rows.every(Boolean) ? 0 : 1;
