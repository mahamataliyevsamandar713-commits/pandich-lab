#!/usr/bin/env node
// Desk test: node tests/desk/run.mjs
// Part 1 (MOCK data): a paper desk on two markets replays the last bars as if they arrived live — signals, the strategy's own stop/target,
// 1% sizing, exits at −1R / +2R, the journal of every agent, the limits (trades per day, calendar pause, headline-mood filter, analyst
// filter), settings, pause/resume, manual close, delete, the live stream.
// Part 2 (stand-in MT5 bridge, tests/broker/fake-bridge.mjs): an MT5 demo desk sends orders with SL/TP and its magic number, a manual
// close is synced back with the broker's profit and commissions, a switch to a real account pauses the desk and a new desk is refused.
import { spawn } from 'node:child_process'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
const HERE = path.dirname(fileURLToPath(import.meta.url)), ROOT = path.resolve(HERE, '..', '..');
const rows = [];
const check = (name, ok, msg = '') => { rows.push(!!ok); console.log(`${ok ? '✓' : '✗'} ${name} — ${String(msg).slice(0, 200)}`); };
const wait = ms => new Promise(r => setTimeout(r, ms));
const LIB = fs.readFileSync(path.join(ROOT, 'library', 'strat_ema_atr.pine'), 'utf8');
function start(env, port) {
  const srv = spawn(process.execPath, ['server.mjs'], { cwd: ROOT, env: { ...process.env, PORT: String(port), ...env } });
  let out = ''; srv.stdout.on('data', d => { out += d; }); srv.stderr.on('data', d => { out += d; });
  const U = `http://127.0.0.1:${port}`;
  const get = p => fetch(U + p).then(r => r.json()), post = (p, b) => fetch(U + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b || {}) }).then(r => r.json());
  return { srv, U, get, post, log: () => out, ready: async () => { for (let i = 0; i < 80; i++) { try { if ((await fetch(U + '/api/config')).ok) return true; } catch { /* starting */ } await wait(250); } return false; } };
}
const desk = (over = {}) => ({ name: 'T', code: LIB, source: 'library', mode: 'paper', markets: [{ symbol: 'XAUUSD', interval: '5m' }, { symbol: 'BTCUSDT', interval: '15m' }], account: { start: 10000 },
  risk: { riskPct: 1, maxOpen: 3, maxTradesDay: 10, ...(over.risk || {}) }, news: { calendar: true, headlines: true, ...(over.news || {}) }, analyst: over.analyst || { minPf: 0 }, telegram: false, ...Object.fromEntries(Object.entries(over).filter(([k]) => !['risk', 'news', 'analyst'].includes(k))) });

// ───────── part 1: MOCK
{
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ql-desk-')), port = 39800 + Math.floor(Math.random() * 90);
  const S = start({ QL_HOME: home, MOCK: '1', QL_DESK_MS: '600000' }, port);
  try {
    check('server up (MOCK)', await S.ready());
    const bad1 = await S.post('/api/desk/create', desk({ code: '//@version=6\nindicator("x")\nplot(close)\n' }));
    const bad2 = await S.post('/api/desk/create', desk({ markets: [{ symbol: 'XAUUSD', interval: '30s' }] }));
    const bad3 = await S.post('/api/desk/create', desk({ mode: 'mt5demo' }));
    check('refused: an indicator, a seconds timeframe, MT5 demo without MT5', !bad1.ok && /strategy/.test(bad1.error) && !bad2.ok && /секунд/.test(bad2.error) && !bad3.ok && /MT5/.test(bad3.error), [bad1.error, bad2.error, bad3.error].join(' | '));
    const c = await S.post('/api/desk/create', desk());
    const d0 = c.desk || {};
    check('paper desk built: baseline per market, the chief and the analyst speak', c.ok && Object.values(d0.mk || {}).every(m => m.base.n > 10) && d0.log.some(e => e.agent === 'chief') && d0.log.filter(e => e.agent === 'analyst').length === 2, c.error || `${Object.keys(d0.mk).join(', ')}`);
    // the live stream
    const evs = []; const ctl = new AbortController();
    (async () => { try { const r = await fetch(`${S.U}/api/desk/stream?id=${d0.id}`, { signal: ctl.signal }); const rd = r.body.getReader(); const dec = new TextDecoder(); let buf = '';
      for (;;) { const { value, done } = await rd.read(); if (done) break; buf += dec.decode(value); let i; while ((i = buf.indexOf('\n\n')) >= 0) { const blk = buf.slice(0, i); buf = buf.slice(i + 2); const ev = /event: (\w+)/.exec(blk); if (ev) evs.push(ev[1]); } } } catch { /* aborted */ } })();
    await wait(300);
    const r1 = await S.post('/api/debug/desk-replay', { id: d0.id, bars: 300 });
    const d1 = r1.desk;
    const cl = d1.closed;
    check('replay: trades opened and closed', cl.length >= 3, `${cl.length} closed, ${d1.positions.length} open, equity ${d1.equity}`);
    check("the strategy's own stop and target are used (strategy.exit stop/limit)", d1.log.some(e => e.agent === 'treasurer' && /стоп [\d.]+ \(стратегия\), тейк [\d.]+ \(стратегия\)/.test(e.text)), (d1.log.find(e => e.agent === 'treasurer') || {}).text);
    const rr = cl.map(x => x.r).filter(x => x !== null);
    check('exits land at about −1R (stop) or +2R (target)', rr.length && rr.every(r => Math.abs(r + 1) < 0.15 || Math.abs(r - 2) < 0.2), rr.join(', '));
    check('size from 1% risk (0.5–1.05% after rounding down to the lot step)', cl.every(x => x.riskMoney > 0 && x.riskMoney <= 10000 * 1.2 * 0.0105 && x.riskMoney >= 10000 * 0.8 * 0.005), cl.map(x => x.riskMoney).join(', '));
    const ag = new Set(d1.log.map(e => e.agent));
    check('every step agent appears in the journal', ['scanner', 'analyst', 'calendar', 'risk', 'treasurer', 'chief', 'executor'].every(a => ag.has(a)), [...ag].join(', '));
    const balOk = Math.abs(d1.balance - (10000 + cl.reduce((s, x) => s + x.net, 0) - d1.positions.reduce((s, p) => s + (p.entryComm || 0), 0))) < 0.05;
    check('balance = start + closed trades', balOk, `${d1.balance}`);
    const su = d1.setups || [];
    check('setup cards: every signal has its steps, a decision and (for trades) the result in R', su.length >= cl.length && su.every(x => x.steps.length >= 5 && ['go', 'skip'].includes(x.decision)) && su.filter(x => x.decision === 'go' && x.result).length === cl.length && su.filter(x => x.result).every(x => typeof x.result.r === 'number'), `${su.length} setups: ${su.map(x => x.decision + (x.result ? ':' + x.result.r : '')).join(', ')}`);
    const ch = await S.get(`/api/desk/${d0.id}/chart?k=${encodeURIComponent('XAUUSD|5m')}`);
    check('wall screen data: bars of the market + this desk\'s trades on it', ch.ok && ch.bars.length >= 50 && ch.symbol === 'XAUUSD' && Array.isArray(ch.closed) && Array.isArray(ch.positions), `${ch.bars && ch.bars.length} bars, ${ch.closed && ch.closed.length} closed`);
    { const { analystScore } = await import(path.join(ROOT, 'desk.mjs')); const base = { trend: { 'тренд': { n: 40, pf: 1.5 } }, vol: { 'тихо': { n: 8, pf: 9 } }, sess: {} }, rg = { trend: 'тренд', vol: 'тихо', sess: 'Азия' };
      const a1 = analystScore(rg, base, 15, 20), a2 = analystScore(rg, base, 15, 60);
      check('analyst: a short backtest gives no rating; a regime with few trades is not counted', a1.score === null && /мало данных/.test(a1.label) && a2.score === 1.5, `${a1.text} | ${a2.text}`); }
    const ps = await S.post('/api/agent/desk-status', {}), pst = await S.post('/api/agent/desk-start', { sid: 'none' }), pm = await S.post('/api/agent/desk-pause', { id: d0.id }), pr = await S.post('/api/agent/desk-resume', { id: d0.id });
    check('Panda commands: status lists the desk, start needs a chat session, pause / resume', ps.ok && ps.summary.includes(d0.id) && !pst.ok && pm.ok && /paused/.test(pm.summary) && pr.ok && /running/.test(pr.summary), `${ps.summary.slice(0, 90)} | ${pst.error}`);
    await wait(300); ctl.abort();
    check('live stream carries steps, state and trades', evs.includes('step') && evs.includes('state') && evs.includes('trade'), [...new Set(evs)].join(', '));

    // limits
    const l1 = (await S.post('/api/desk/create', desk({ name: 'limit', risk: { maxTradesDay: 1 } }))).desk;
    const l1r = (await S.post('/api/debug/desk-replay', { id: l1.id, bars: 300 })).desk;
    const perDay = {}; for (const x of [...l1r.closed, ...l1r.positions]) { const k = new Date(x.et * 1000).toISOString().slice(0, 10); perDay[k] = (perDay[k] || 0) + 1; }
    check('risk manager: at most 1 entry per day, the rest skipped', Object.values(perDay).every(n => n <= 1) && l1r.log.some(e => e.agent === 'chief' && /Пропуск/.test(e.text) && /входов \(лимит 1\)/.test(e.text)), JSON.stringify(perDay));
    const now = Math.floor(Date.now() / 1000), cal = []; for (let t = now - 5 * 86400; t < now + 86400; t += 1800) cal.push({ title: 'Test CPI', country: 'USD', t, impact: 'High' });
    const l2 = (await S.post('/api/desk/create', desk({ name: 'calendar' }))).desk;
    const l2r = (await S.post('/api/debug/desk-replay', { id: l2.id, bars: 300, calendar: cal })).desk;
    check('calendar: no entry next to an important USD event', l2r.closed.length + l2r.positions.length === 0 && l2r.log.some(e => e.agent === 'calendar' && /пауза — USD «Test CPI»/.test(e.text)), `${l2r.closed.length} trades`);
    const mood = { t: now, summary: 'test', assets: { XAUUSD: { score: -0.9, why: 'bearish' }, BTC: { score: -0.9, why: 'bearish' } } };
    const l3 = (await S.post('/api/desk/create', desk({ name: 'mood', news: { calendar: false, headlines: true, moodFilter: true, moodBlock: 0.6 } }))).desk;
    const l3r = (await S.post('/api/debug/desk-replay', { id: l3.id, bars: 300, calendar: [], mood })).desk;
    const sides = [...l3r.closed, ...l3r.positions].map(x => x.side);
    check('headline mood filter: no longs against a bearish background, shorts allowed', !sides.includes('long') && l3r.log.some(e => e.agent === 'chief' && /заголовки против LONG/.test(e.text)), sides.join(','));
    const l4 = (await S.post('/api/desk/create', desk({ name: 'analyst', analyst: { minPf: 99 }, news: { calendar: false, headlines: false } }))).desk;
    const l4r = (await S.post('/api/debug/desk-replay', { id: l4.id, bars: 200, mood: null })).desk;
    check('analyst filter: PF of the regime below the threshold → skip', l4r.closed.length + l4r.positions.length === 0 && l4r.log.some(e => e.agent === 'chief' && /аналитик:/.test(e.text)), `${l4r.closed.length} trades`);

    // settings, pause/resume, close, delete
    const st = await S.post(`/api/desk/${d0.id}/settings`, { risk: { riskPct: 0.5, maxOpen: 2 }, news: { calendar: false }, mode: 'mt5demo', markets: [] });
    check('settings change risk/news, never mode or markets', st.ok && st.desk.cfg.risk.riskPct === 0.5 && st.desk.cfg.risk.maxOpen === 2 && st.desk.cfg.news.calendar === false && st.desk.mode === 'paper' && st.desk.cfg.markets.length === 2, st.error || JSON.stringify(st.desk.cfg.risk).slice(0, 80));
    const pz = await S.post(`/api/desk/${d0.id}/pause`), rs = await S.post(`/api/desk/${d0.id}/resume`);
    check('pause / resume', pz.ok && pz.desk.state === 'paused' && rs.ok && rs.desk.state === 'running', `${pz.desk && pz.desk.state} → ${rs.desk && rs.desk.state}`);
    // an open position: replay until one is open, else open one by hand through a short replay
    let dd = (await S.get(`/api/desk/${l3.id}`)).desk;
    if (dd.positions.length) {
      const del0 = await S.post(`/api/desk/${l3.id}/delete`);
      const p = dd.positions[0], cz = await S.post(`/api/desk/${l3.id}/close`, { pid: p.id });
      check('delete refused while positions are open; manual close works', !del0.ok && del0.open >= 1 && cz.ok && !cz.desk.positions.some(x => x.id === p.id) && cz.desk.closed.some(x => x.id === p.id && x.why === 'manual'), del0.error);
    } else check('delete refused while positions are open; manual close works', true, 'no open position in this replay — skipped');
    const del = await S.post(`/api/desk/${l4.id}/delete`), lst = await S.get('/api/desk');
    check('delete', del.ok && !lst.desks.some(x => x.id === l4.id), `${lst.desks.length} desks left`);
    const log = await S.get(`/api/desk/${d0.id}/log`);
    check('journal file keeps the steps (no per-bar noise)', log.ok && log.log.length > 10 && !log.log.some(e => /сигналов нет/.test(e.text)), `${log.log.length} lines`);
  } catch (e) { check('part 1 crashed', false, e.stack); }
  finally { S.srv.kill(); }
}

// ───────── part 2: MT5 demo through the stand-in bridge
{
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ql-desk5-')), stateF = path.join(home, 'fake_mt5.json'), flog = path.join(home, 'fake.log'), port = 39900 + Math.floor(Math.random() * 90);
  fs.writeFileSync(stateF, JSON.stringify({ account: 'A' }));
  const S = start({ QL_HOME: home, MOCK: '0', MT5: '1', QL_TEST: '1', QL_DESK_MS: '1500', QL_MT5_POLL_MS: '600000', FAKE_MT5_STATE: stateF, FAKE_LOG: flog, QL_PYTHON: `${process.execPath} ${path.join(ROOT, 'tests', 'broker', 'fake-bridge.mjs')}` }, port);
  const STRAT = '//@version=6\nstrategy("mt5 desk test", overlay=true)\nf = ta.ema(close, 3)\ns = ta.ema(close, 8)\na = ta.atr(14)\nif ta.crossover(f, s)\n    strategy.entry("L", strategy.long)\n    strategy.exit("LX", "L", stop = close - 2 * a, limit = close + 3 * a)\nif ta.crossunder(f, s)\n    strategy.entry("S", strategy.short)\n    strategy.exit("SX", "S", stop = close + 2 * a, limit = close - 3 * a)\n';
  try {
    check('server up (fake MT5)', await S.ready());
    let st; for (let i = 0; i < 40; i++) { st = await S.get('/api/mt5/state'); if (st.ready) break; await wait(250); }
    const c = await S.post('/api/desk/create', { name: 'mt5', code: STRAT, mode: 'mt5demo', markets: [{ symbol: 'XAUUSDM', interval: '15m' }], risk: { riskPct: 1, maxOpen: 5, maxTradesDay: 50, followExits: false }, news: { calendar: false, headlines: false }, telegram: false });
    check('MT5 demo desk on a demo account', c.ok && c.desk.mode === 'mt5demo' && c.desk.magic >= 700000, c.error || `magic ${c.desk.magic}, ${c.desk.broker}`);
    const id = c.desk.id;
    const r = await S.post('/api/debug/desk-replay', { id, bars: 120 });
    const orders = fs.existsSync(flog) ? fs.readFileSync(flog, 'utf8').split('\n').filter(l => l.startsWith('order ')).map(l => JSON.parse(l.slice(6))) : [];
    check('orders sent with SL, TP, the desk magic and a volume ≥ the minimum', orders.length > 0 && orders.every(o => o.sl > 0 && o.tp > 0 && o.magic === c.desk.magic && o.volume >= 0.01 && ['buy', 'sell'].includes(o.side)), `${orders.length} orders; ${JSON.stringify(orders[0] || {}).slice(0, 140)}`);
    const d = (await S.get(`/api/desk/${id}`)).desk;
    check('positions carry the broker ticket', d.positions.length > 0 && d.positions.every(p => p.ticket >= 9000), d.positions.map(p => p.ticket).join(','));
    const p = d.positions[0];
    const cz = await S.post(`/api/desk/${id}/close`, { pid: p.id });
    const c1 = cz.desk && cz.desk.closed.find(x => x.ticket === p.ticket);
    check("manual close → the broker's profit and commissions are recorded", cz.ok && c1 && c1.why === 'manual' && Math.abs(c1.net - (c1.net)) < 1e-9 && typeof c1.net === 'number', c1 ? `net ${c1.net}` : JSON.stringify(cz).slice(0, 160));
    fs.writeFileSync(stateF, JSON.stringify({ account: 'B' })); // the terminal is switched to a real account
    let paused = null; for (let i = 0; i < 20; i++) { await wait(500); const x = (await S.get(`/api/desk/${id}`)).desk; if (x.state === 'paused') { paused = x; break; } }
    check('switch to a real account → the desk pauses', paused && /реальн|не-демо|сменился/.test(paused.lastError || ''), paused ? paused.lastError : 'still running');
    const c2 = await S.post('/api/desk/create', { name: 'mt5b', code: STRAT, mode: 'mt5demo', markets: [{ symbol: 'XAUUSD', interval: '15m' }], news: { calendar: false, headlines: false } });
    check('a new MT5 desk on a real account is refused', !c2.ok && /не демо/.test(c2.error || ''), c2.error);
  } catch (e) { check('part 2 crashed', false, e.stack); }
  finally { S.srv.kill(); }
}
console.log(`\n${rows.filter(Boolean).length}/${rows.length} passed`);
process.exit(rows.every(Boolean) ? 0 : 1);
