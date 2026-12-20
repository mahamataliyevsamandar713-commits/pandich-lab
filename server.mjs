// Pandich Lab — local charting workbench: chart + AI agent that writes Pine v6 and runs it via PineTS.
// Run:  set ANTHROPIC_API_KEY=sk-ant-...   then   node server.mjs   → http://localhost:3777
import http from 'node:http';
import { commandIndex, skillMd } from './agent/commands.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import os from 'node:os';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { PineTS, Indicator, BaseProvider } from 'pinets';
import { buildReport, tradeCost, pnlScale, metrics as valMetrics } from './validate.mjs';
import { baseline as fwBaseline, compare as fwCompare, summarizeForward, RULES as FW_RULES, atrAt, tradeAutopsy, catSummary, regSummary } from './forward.mjs';
import { normConfig as deskNormConfig, stats as deskStats, dayKey as deskDayKey, equityOf as deskEquityOf, pnlOf as deskPnlOf, commOf as deskCommOf, dailyHalt as deskDailyHalt, EXIT_RU as DESK_EXIT_RU, quoteExit as deskQuoteExit, barExit as deskBarExit, stubBar as deskStubBar, stubActions as deskStubActions, missedEntries as deskMissed, exitsSince as deskExitsSince, strategyBracket as deskStrategyBracket, atrLast as deskAtrLast, resolveBracket as deskResolveBracket, analystScore as deskAnalystScore, currenciesOf as deskCurrenciesOf, calendarBlock as deskCalendarBlock, nextEvents as deskNextEvents, assetKey as deskAssetKey, moodBlock as deskMoodBlock, riskCheck as deskRiskCheck, sizePosition as deskSize, unitSpec as deskUnitSpec, parseCalendar as deskParseCalendar, parseRss as deskParseRss, moodPrompt as deskMoodPrompt, parseMood as deskParseMood } from './desk.mjs';
import { makeRepaintTracker, lintRepaint, summarizeRepaint, compareWarmup } from './repaint.mjs';
import { archiveInstrument, archiveBars, archiveRange } from './history.mjs';
import { DEV_SHARE, HOLD_MAX, PER_TURN, CRITERIA, PRESETS, GRID_MAX, normCriteria, holdCriteria, splitBars, evaluate, gates, closeness, firstFail, brief, familyOf, guardFails, gridCells, regimeIndex, byRegime } from './search.mjs';
import { createRequire } from 'node:module';
const PCore = createRequire(import.meta.url)('./public/profile-core.js'); // Market Profile (shared with the chart)

// ── recent server log lines (Settings → «Скопировать диагностику»)
const LOGBUF = [];
for (const lvl of ['log', 'warn', 'error']) {
  const orig = console[lvl].bind(console);
  console[lvl] = (...a) => {
    orig(...a);
    try {
      const s = a.map(x => x instanceof Error ? (x.stack || x.message) : typeof x === 'string' ? x : JSON.stringify(x)).join(' ');
      LOGBUF.push(`${new Date().toISOString().slice(11, 19)} ${lvl === 'log' ? '' : lvl.toUpperCase() + ' '}${s}`.slice(0, 2000));
      if (LOGBUF.length > 400) LOGBUF.splice(0, LOGBUF.length - 400);
    } catch { /* never break logging */ }
  };
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// Writable home for user data. Dev/zip install: the app folder itself. Desktop app: QL_HOME (the app bundle is read-only).
const HOME = process.env.QL_HOME ? path.resolve(process.env.QL_HOME) : __dirname;
const DESKTOP = process.env.QL_DESKTOP === '1';
if (HOME !== __dirname) { // agent workspace lives in HOME; refresh the shipped agent files + library on every start (app updates)
  fs.mkdirSync(path.join(HOME, 'agent', 'work'), { recursive: true });
  for (const f of ['ql.mjs', 'commands.mjs', 'system.md', 'video.md', 'research.md', 'autosearch.md']) {
    try {
      const src = path.join(__dirname, 'agent', f), dst = path.join(HOME, 'agent', f);
      // system.md gets the command index from agent/commands.mjs — the one place commands are described
      if (f === 'system.md') fs.writeFileSync(dst, fs.readFileSync(src, 'utf8').replace('{{COMMANDS}}', commandIndex()));
      else fs.copyFileSync(src, dst);
    } catch (e) { console.error(`copy agent/${f}: ${e.message}`); }
  }
  try { fs.cpSync(path.join(__dirname, 'library'), path.join(HOME, 'library'), { recursive: true, force: true }); } catch (e) { console.error(`copy library: ${e.message}`); }
}

// SKILL.md for external agents (Claude Code/Codex on this PC) — generated from agent/commands.mjs, local only
function writeSkill(port) {
  try {
    const dir = path.join(HOME, 'agent', 'skills', 'pandich-lab'); fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'SKILL.md'), skillMd({ ql: path.join(HOME, 'agent', 'ql.mjs'), port }));
  } catch (e) { console.error(`write SKILL.md: ${e.message}`); }
}

// ───────────────────────── CONFIG (single block) ─────────────────────────
const CFG = {
  port: Number(process.env.PORT || 3777),
  // 'claude-code' = your Claude Pro/Max subscription via the local `claude` CLI (default, no API cost)
  // 'api'         = Anthropic API key (pay per token)
  backend: process.env.BACKEND || 'claude-code',
  claudeBin: process.env.CLAUDE_BIN || 'claude',
  apiKey: process.env.ANTHROPIC_API_KEY || '',
  defaultModel: process.env.MODEL || 'sonnet',
  // claude-code backend accepts aliases; api backend needs full ids (mapped below)
  models: ['sonnet', 'opus', 'haiku'],
  apiModelIds: { sonnet: 'claude-sonnet-5-5', opus: 'claude-opus-5-5', haiku: 'claude-haiku-5-5' },
  agentTimeoutMs: 10 * 60 * 1000,
  maxAgentSteps: 8,           // max tool round-trips per user message
  maxTokens: 16000,
  defaultBars: 1500,
  maxBars: 5000,              // Binance spot klines: max 1000 per request → paged
  mock: process.env.MOCK === '1',
  scriptsDir: path.join(HOME, 'scripts'),
  libraryDir: path.join(__dirname, 'library'),
  watchBars: Number(process.env.QL_WATCH_BARS || 1000), // bars per Watch-mode evaluation
  // MT5 bridge (read-only quotes from the running terminal via the official MetaTrader5 Python package)
  mt5Enabled: process.env.MT5 !== '0',
  pythonCmd: process.env.QL_PYTHON || '',          // e.g. "py -3" or full path to python.exe; auto-detect if empty
  mt5Path: process.env.MT5_PATH || '',             // optional terminal64.exe path (only if several terminals)
  mt5UtcOffsetHours: null,                         // force server-time offset (hours); null = auto-detect
  livePollMs: { mt5: 1000, binance: 2000, mt5Sec: 250, binanceSec: 1000 }, // seconds charts: new ticks every 250 ms
};
// Try to load key/model from config.json (optional, not required)
try {
  const j = JSON.parse(fs.readFileSync(path.join(HOME, 'config.json'), 'utf8'));
  if (j.anthropicApiKey && !CFG.apiKey) CFG.apiKey = j.anthropicApiKey;
  if (j.model) CFG.defaultModel = j.model;
  if (j.backend) CFG.backend = j.backend;
  if (j.claudeBin) CFG.claudeBin = j.claudeBin;
  if (j.python) CFG.pythonCmd = j.python;
  if (j.mt5Path) CFG.mt5Path = j.mt5Path;
  if (j.mt5Enabled === false) CFG.mt5Enabled = false;
  if (typeof j.mt5UtcOffsetHours === 'number') CFG.mt5UtcOffsetHours = j.mt5UtcOffsetHours;
} catch { /* no config.json — fine */ }
fs.mkdirSync(path.join(HOME, 'agent', 'work'), { recursive: true });
fs.mkdirSync(CFG.scriptsDir, { recursive: true });
fs.mkdirSync(CFG.scriptsDir, { recursive: true });

// ── Timeframes: any "<n><unit>" — s (seconds: 1–30, dividing a minute), m (minutes), h (hours), d (days), w (weeks), M (months).
// Bare number = minutes. Canonical form: 30s, 15m, 3h, 2d, 1w, 1M. Native ones come straight from the source, the rest are aggregated;
// seconds on MT5 are built from the terminal's ticks.
const TF_PRESETS = ['1m', '5m', '15m', '30m', '1h', '4h', '1d', '1w', '1M'];
const UNIT_SEC = { s: 1, m: 60, h: 3600, d: 86400, w: 604800, M: 2592000 };
function normTf(x) {
  if (x === undefined || x === null) return null;
  const m = /^\s*(\d*)\s*(s|S|sec|m|min|h|H|d|D|w|W|M)?\s*$/.exec(String(x));
  if (!m || (!m[1] && !m[2])) return null;
  let n = m[1] ? parseInt(m[1], 10) : 1, u = m[2] || 'm';
  if (u === 'min') u = 'm'; else if (u === 'H') u = 'h'; else if (u === 'D') u = 'd'; else if (u === 'W') u = 'w'; else if (u === 'S' || u === 'sec') u = 's';
  if (!(n > 0) || n > 100000) return null;
  if (u === 's') { if (n % 60 === 0) { n /= 60; u = 'm'; } else if (n > 60 || 60 % n) return null; else return `${n}s`; }
  if (u === 'm' && n % 60 === 0 && n < 1440) { n /= 60; u = 'h'; }
  if (u === 'm' && n === 1440) { n = 1; u = 'd'; }
  if (u === 'h' && n % 24 === 0) { n /= 24; u = 'd'; }
  if (u === 'd' && n % 7 === 0 && n >= 7) { n /= 7; u = 'w'; }
  const sec = n * UNIT_SEC[u];
  if (sec < 60 || sec > 12 * UNIT_SEC.M) return null;
  return `${n}${u}`;
}
const isSecTf = tf => typeof tf === 'string' && tf.endsWith('s');
function tfSec(x) { const t = normTf(x); return t ? parseInt(t, 10) * UNIT_SEC[t.slice(-1)] : undefined; }
function intToPine(x) { const t = normTf(x); if (!t) return undefined; const n = parseInt(t, 10), u = t.slice(-1);
  return u === 's' ? `${n}S` : u === 'm' ? String(n) : u === 'h' ? String(n * 60) : (n === 1 ? '' : String(n)) + ({ d: 'D', w: 'W', M: 'M' }[u]); }
function pineToInt(x) { const s = String(x).trim();
  if (/^\d+$/.test(s)) return normTf(s + 'm');
  const sm = /^(\d*)S$/.exec(s); if (sm) return normTf((sm[1] || '1') + 's');
  const m = /^(\d*)([DWM])$/.exec(s); if (m) return normTf((m[1] || '1') + ({ D: 'd', W: 'w', M: 'M' }[m[2]]));
  return undefined; }
// Back-compat lookups used across the file: INTERVALS[tf] → seconds, PINE_TF[tf] → Pine tf, PINE2INT[pine] → tf
const INTERVALS = new Proxy({}, { get: (_, k) => typeof k === 'string' ? tfSec(k) : undefined });
const PINE_TF = new Proxy({}, { get: (_, k) => typeof k === 'string' ? intToPine(k) : undefined });
const PINE2INT = new Proxy({}, { get: (_, k) => typeof k === 'string' ? pineToInt(k) : undefined });
const NATIVE = {
  mt5: new Set(['1m', '2m', '3m', '4m', '5m', '6m', '10m', '12m', '15m', '20m', '30m', '1h', '2h', '3h', '4h', '6h', '8h', '12h', '1d', '1w', '1M']),
  binance: new Set(['1s', '1m', '3m', '5m', '15m', '30m', '1h', '2h', '4h', '6h', '8h', '12h', '1d', '3d', '1w', '1M']),
};
// pick the largest native timeframe that divides the requested one
function planTf(src, tf) {
  if (src === 'mock' || NATIVE[src].has(tf)) return { native: true };
  const sec = tfSec(tf), u = tf.slice(-1);
  if (u === 'w') return { base: '1w', ratio: sec / UNIT_SEC.w };
  if (u === 'M') return { base: '1M', ratio: parseInt(tf, 10) };
  let best = null;
  for (const b of NATIVE[src]) { const bs = tfSec(b); if (b.endsWith('w') || b.endsWith('M')) continue; if (bs <= sec && sec % bs === 0 && (!best || bs > tfSec(best))) best = b; }
  return { base: best || '1m', ratio: sec / tfSec(best || '1m') };
}
function bucketStart(tSec, tf) {
  const n = parseInt(tf, 10), u = tf.slice(-1);
  if (u === 'w') { const W = UNIT_SEC.w * n, MON = 4 * 86400; return Math.floor((tSec - MON) / W) * W + MON; }
  if (u === 'M') { const d = new Date(tSec * 1000); const k = d.getUTCFullYear() * 12 + d.getUTCMonth(); const b = k - (k % n); return Date.UTC(Math.floor(b / 12), b % 12, 1) / 1000; }
  const S = tfSec(tf); return Math.floor(tSec / S) * S;
}
function aggregate(bars, tf) {
  const out = []; let cur = null;
  for (const b of bars) {
    const k = bucketStart(b.openTime / 1000, tf) * 1000;
    if (!cur || cur.openTime !== k) { cur && out.push(cur); cur = { openTime: k, open: b.open, high: b.high, low: b.low, close: b.close, volume: b.volume, closeTime: k + tfSec(tf) * 1000 - 1, _first: b.openTime }; if (b.spread !== undefined) cur.spread = b.spread; }
    else { cur.high = Math.max(cur.high, b.high); cur.low = Math.min(cur.low, b.low); cur.close = b.close; cur.volume += b.volume; if (b.spread !== undefined) cur.spread = Math.max(cur.spread ?? 0, b.spread); }
  }
  cur && out.push(cur);
  if (out.length > 1 && out[0]._first !== out[0].openTime) out.shift(); // first bucket is incomplete
  for (const o of out) delete o._first;
  return out;
}

// ───────────────────────── MT5 BRIDGE ─────────────────────────
const MT5 = {
  proc: null, ready: false, starting: null, pending: new Map(), seq: 0, buf: '',
  symbols: new Map(), offset: 0, offsetKnown: false, info: null, error: null, lastStartTry: 0,
  epoch: 0, change: null, // broker/account switches seen this run; change = the last one with its symbol remap
};
function pythonCandidates() {
  if (CFG.pythonCmd) { const parts = CFG.pythonCmd.match(/"[^"]+"|\S+/g).map(s => s.replace(/^"|"$/g, '')); return [[parts[0], parts.slice(1)]]; }
  if (process.platform !== 'win32') return [['python3', []], ['python', []]];
  return [...winPythonDirs().map(d => [path.join(d, 'python.exe'), []]), ['py', ['-3']], ['python', []]];
}
// %LOCALAPPDATA%\Programs\Python\Python3xx (per-user python.org installer); versions with MetaTrader5 wheels first
function winPythonDirs() {
  const root = path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'Programs', 'Python');
  const pref = n => { const m = Number(n.slice(7)); const i = [313, 314, 312, 311, 310].indexOf(m); return i >= 0 ? i : 100 - m / 1000; };
  try { return fs.readdirSync(root).filter(n => /^Python3\d+$/.test(n)).sort((a, b) => pref(a) - pref(b)).map(n => path.join(root, n)).filter(d => fs.existsSync(path.join(d, 'python.exe'))); }
  catch { return []; }
}
function mt5Call(cmd, args = {}, timeoutMs = 20000) {
  return new Promise((resolve, reject) => {
    if (!MT5.proc) return reject(new Error('MT5 bridge not running'));
    const id = ++MT5.seq;
    const timer = setTimeout(() => { MT5.pending.delete(id); reject(new Error(`MT5 ${cmd} timeout`)); }, timeoutMs);
    MT5.pending.set(id, { resolve, reject, timer });
    MT5.proc.stdin.write(JSON.stringify({ id, cmd, ...args }) + '\n');
  });
}
function spawnBridge(bin, args) {
  return new Promise((resolve, reject) => {
    let p;
    try { p = spawn(bin, [...args, path.join(__dirname, 'mt5bridge.py')], { cwd: __dirname, windowsHide: true }); }
    catch (e) { return reject(e); }
    let settled = false, errTxt = '';
    p.on('error', e => { if (!settled) { settled = true; reject(e); } });
    p.stderr.on('data', c => { errTxt += c.toString('utf8'); });
    p.stdout.on('data', chunk => {
      MT5.buf += chunk.toString('utf8');
      let i;
      while ((i = MT5.buf.indexOf('\n')) >= 0) {
        const line = MT5.buf.slice(0, i).trim(); MT5.buf = MT5.buf.slice(i + 1);
        if (!line) continue;
        let msg; try { msg = JSON.parse(line); } catch { continue; }
        if (msg.fatal) { MT5.error = msg.fatal; continue; }
        const pend = MT5.pending.get(msg.id);
        if (pend) { clearTimeout(pend.timer); MT5.pending.delete(msg.id); msg.ok ? pend.resolve(msg.data) : pend.reject(new Error(msg.error)); }
      }
    });
    p.on('exit', code => {
      if (MT5.proc === p) { MT5.proc = null; MT5.ready = false; }
      for (const [, pend] of MT5.pending) { clearTimeout(pend.timer); pend.reject(new Error('MT5 bridge exited')); }
      MT5.pending.clear();
      if (!settled) { settled = true; reject(new Error(MT5.error || `exit code ${code}: ${errTxt.slice(0, 300)}`)); }
    });
    MT5.proc = p;
    // first command proves the interpreter + package work
    mt5Call('init', CFG.mt5Path ? { path: CFG.mt5Path } : {}, 30000)
      .then(info => { settled = true; resolve(info); })
      .catch(e => { if (!settled) { settled = true; try { p.kill(); } catch { /* gone */ } reject(e); } });
  });
}
async function startMT5() {
  if (!CFG.mt5Enabled || CFG.mock) return false;
  if (MT5.ready) return true;
  if (MT5.starting) return MT5.starting;
  if (Date.now() - MT5.lastStartTry < 30000) return false; // backoff
  MT5.lastStartTry = Date.now();
  MT5.starting = (async () => {
    let lastErr = null;
    for (const [bin, args] of pythonCandidates()) {
      try {
        MT5.error = null;
        let info;
        try { info = await spawnBridge(bin, args); }
        catch (e) { // fresh terminal builds sometimes time out the first IPC handshake (-10005): one more try after a pause
          if (!/-10005|IPC|timeout/i.test(e.message)) throw e;
          await new Promise(r => setTimeout(r, 5000)); info = await spawnBridge(bin, args);
        }
        // the account may have changed while the bridge was down — or while the app was closed (last account is kept on disk)
        const prev = MT5.info || savedAccount(); MT5.info = info; MT5.ready = true; MT5.error = null;
        if (prev && prev.server && info.server && (prev.server !== info.server || prev.login !== info.login)) await brokerChanged(prev, info);
        saveAccount(info);
        applyOffset(info.offset);
        await refreshMT5Symbols();
        console.log(`MT5 bridge: ${info.company || ''} ${info.server || ''} #${info.login || ''}, ${MT5.symbols.size} symbols, server offset ${MT5.offset / 3600}h${MT5.offsetKnown ? '' : ' (not detected yet — market closed?)'}`);
        return true;
      } catch (e) { lastErr = e; MT5.proc = null; }
    }
    MT5.error = lastErr ? lastErr.message : 'python not found';
    console.log(`MT5 bridge unavailable: ${MT5.error}`);
    return false;
  })().finally(() => { MT5.starting = null; });
  return MT5.starting;
}
function applyOffset(off) {
  if (typeof CFG.mt5UtcOffsetHours === 'number') { MT5.offset = CFG.mt5UtcOffsetHours * 3600; MT5.offsetKnown = true; return; }
  const f = path.join(HOME, 'mt5_offset.json');
  if (typeof off === 'number') {
    if (MT5.offsetKnown && off !== MT5.offset) { // offset changed (DST, reconnect): bars cached with the old one would be shifted
      console.log(`MT5: server offset ${MT5.offset / 3600}h → ${off / 3600}h, clearing cached MT5 bars`);
      for (const [k, e] of barCache) if (e.src === 'mt5') barCache.delete(k);
    }
    MT5.offset = off; MT5.offsetKnown = true;
    try { fs.writeFileSync(f, JSON.stringify({ offset: off, at: new Date().toISOString(), server: MT5.info?.server || null })); } catch { /* ignore */ }
  } else if (!MT5.offsetKnown) {
    // market closed: reuse the last offset seen — only if it was measured on this same trade server
    try { const j = JSON.parse(fs.readFileSync(f, 'utf8')); if ((!j.server && !MT5.epoch) || j.server === MT5.info?.server) { MT5.offset = j.offset; MT5.offsetKnown = true; } } catch { /* keep 0 */ }
  }
}
async function refreshMT5Symbols() {
  const list = await mt5Call('symbols');
  MT5.symbols = new Map(list.map(s => [s.name.toUpperCase(), s]));
}
setInterval(async () => {
  if (!MT5.ready) return;
  try { await refreshMT5Symbols(); const o = await mt5Call('offset'); applyOffset(o.offset); } catch { /* bridge will restart on next use */ }
}, 60000);
// the user can switch the terminal to another account / broker at any moment: the Python API has no event for it, so poll
setInterval(async () => {
  if (!MT5.ready || MT5.switching) return;
  try {
    const a = await mt5Call('account', {}, 10000);
    if (!a.server || !MT5.info) return; // terminal between accounts (logging in) — wait for the next poll
    if (a.server !== MT5.info.server || a.login !== MT5.info.login) await brokerChanged(MT5.info, { ...MT5.info, ...a });
  } catch { /* bridge will restart on next use */ }
}, CFG.mock ? 3600000 : (Number(process.env.QL_MT5_POLL_MS) || 30000));

// ── broker / account switch: drop everything tied to the old account, move symbols to the same instrument at the new broker ──
const brokerName = i => (i && i.server) || 'MT5';
const ACCOUNT_FILE = path.join(HOME, 'mt5_account.json');
function savedAccount() { try { const j = JSON.parse(fs.readFileSync(ACCOUNT_FILE, 'utf8')); return j && j.server ? j : null; } catch { return null; } }
function saveAccount(i) { if (!i || !i.server) return; try { fs.writeFileSync(ACCOUNT_FILE, JSON.stringify({ server: i.server, login: i.login, at: new Date().toISOString() })); } catch { /* ignore */ } }
async function brokerChanged(prev, info) {
  MT5.switching = true;
  try {
    MT5.info = { ...info, offset: undefined };
    MT5.epoch++;
    MT5.alias.clear(); MT5.maxbars = null;
    for (const [k, e] of barCache) if (e.src === 'mt5') barCache.delete(k);
    MT5.offsetKnown = false; // the new server can have another time zone: detect again, never reuse the old one
    try { await refreshMT5Symbols(); } catch { /* next poll */ }
    try { const o = await mt5Call('offset'); applyOffset(o.offset); } catch { /* next poll */ }
    if (!MT5.offsetKnown) applyOffset(undefined);
    const ch = { epoch: MT5.epoch, at: Date.now(), from: { server: prev.server, login: prev.login }, to: { server: info.server, login: info.login }, mapped: [], ambiguous: [], missing: [], forwards: [] };
    // server-side things that name a symbol: price alerts, script signals
    const where = new Map();
    for (const a of AL.list) if (a.symbol) (where.get(a.symbol) || where.set(a.symbol, []).get(a.symbol)).push('alert');
    for (const w of W.list) if (w.symbol) (where.get(w.symbol) || where.set(w.symbol, []).get(w.symbol)).push('signal');
    for (const [sym, kinds] of where) {
      const m = await mapSymbol(sym);
      if (m.status === 'mapped') { applySymbolMove(sym, m.to); ch.mapped.push({ from: sym, to: m.to, where: [...new Set(kinds)] }); }
      else if (m.status === 'ambiguous') ch.ambiguous.push({ symbol: sym, candidates: m.candidates, where: [...new Set(kinds)] });
      else if (m.status === 'missing') ch.missing.push({ symbol: sym, where: [...new Set(kinds)] });
    }
    // desks on MT5: positions of two accounts must never mix — pause and let the user decide
    for (const d of DK.desks.values()) if (d.state === 'running' && Object.values(d.mk).some(x => x.src === 'mt5')) {
      d.state = 'paused'; d.lastError = `счёт сменился: ${d.broker} → ${info.server}`; dkEmit(d, 'chief', 'bad', `Пауза: ${d.lastError}.`); dkSave(d);
    }
    // forward tests: trades of two brokers must never mix in one journal
    for (const t of FW.tests.values()) if (t.state === 'running' && t.src === 'mt5' && t.broker && t.broker !== info.server) {
      t.state = 'stopped'; t.stopReason = 'broker'; t.lastError = `прерван сменой брокера: ${t.broker} → ${info.server}`; fwSave(t); ch.forwards.push(t.name);
    }
    MT5.change = ch; saveAccount(info);
    console.log(`MT5: account changed ${brokerName(prev)} #…${String(prev.login || '').slice(-3)} → ${brokerName(info)} #…${String(info.login || '').slice(-3)}; caches cleared; moved ${ch.mapped.map(x => `${x.from}→${x.to}`).join(', ') || 'nothing'}${ch.ambiguous.length ? `; ask: ${ch.ambiguous.map(x => x.symbol).join(', ')}` : ''}${ch.forwards.length ? `; forward tests stopped: ${ch.forwards.length}` : ''}`);
    return ch;
  } finally { MT5.switching = false; }
}
// one symbol → the same instrument at the current broker. Never guesses between several real candidates.
async function mapSymbol(sym) {
  const S = String(sym || '').toUpperCase(); if (!S) return { symbol: sym, status: 'missing' };
  if (MT5.symbols.has(S)) return { symbol: sym, status: 'same', to: MT5.symbols.get(S).name };
  if (MT5.alias.has(S)) return { symbol: sym, status: 'mapped', to: MT5.alias.get(S) };
  if (CRYPTO_RE.test(S)) return { symbol: sym, status: 'same', to: S }; // Binance pair, not a broker symbol
  if (!MT5.ready) return { symbol: sym, status: 'missing' };
  const n = symNorm(S), base = n.replace(/(?:PRO|ECN|RAW|STD|M|R|S|P|C|Z)$/, '').length >= 6 ? n.replace(/(?:PRO|ECN|RAW|STD|M|R|S|P|C|Z)$/, '') : n;
  const pool = new Map();
  for (const f of [...await mt5Find(S, 20), ...(base !== n ? await mt5Find(base, 20) : [])]) pool.set(f.name, f);
  const all = [...pool.values()];
  const exact = all.filter(f => symNorm(f.name) === n);
  if (exact.length === 1) return { symbol: sym, status: 'mapped', to: exact[0].name };
  const group = SYM_ALIASES.find(g => g.includes(base)) || [base];
  const near = all.filter(f => { const fn = symNorm(f.name); return group.some(b => fn === b || ((fn.startsWith(b) || fn.endsWith(b)) && fn.length - b.length <= 4 && b.length >= 4)); });
  if (!near.length) return { symbol: sym, status: 'missing' };
  const vis = near.filter(f => f.visible);
  if (near.length === 1) return { symbol: sym, status: 'mapped', to: near[0].name };
  if (vis.length === 1) return { symbol: sym, status: 'mapped', to: vis[0].name }; // the one the user keeps in Market Watch
  const cands = near.sort((a, b) => (b.visible - a.visible) || a.name.length - b.name.length).slice(0, 8).map(f => ({ name: f.name, desc: f.desc || '', visible: !!f.visible }));
  return { symbol: sym, status: 'ambiguous', candidates: cands };
}
// the user's (or the auto) choice: remember it and move server-side items
function applySymbolMove(from, to) {
  const F = String(from).toUpperCase(), Tn = String(to);
  MT5.alias.set(F, Tn);
  let a = 0, w = 0;
  for (const x of AL.list) if (x.symbol === F || x.symbol === from) { x.symbol = Tn.toUpperCase(); a++; }
  for (const x of W.list) if (x.symbol === F || x.symbol === from) { x.symbol = Tn.toUpperCase(); w++; }
  if (a) saveAlerts(); if (w) saveWatches();
  if (MT5.change) { for (const k of ['ambiguous', 'missing']) MT5.change[k] = MT5.change[k].filter(x => x.symbol !== from && x.symbol !== F); }
  return { alerts: a, signals: w };
}

const CRYPTO_RE = /(USDT|USDC|FDUSD|BUSD|TUSD|BTC|ETH|BNB)$/;
function sourceFor(symbol) {
  if (CFG.mock) return 'mock';
  if (MT5.ready && MT5.symbols.has(symbol)) return 'mt5';
  if (CRYPTO_RE.test(symbol)) return 'binance';
  return MT5.ready ? 'mt5' : 'binance';
}

// Broker symbol names differ (NAS100 / USTEC / US100, XAUUSD / XAUUSDm / GOLD…): search the whole server list with aliases
const SYM_ALIASES = [
  ['NAS100', 'USTEC', 'US100', 'NDX', 'NASDAQ', 'USTECH', 'NAS'], ['US30', 'DJ30', 'DJI', 'WS30', 'DOW', 'USA30'],
  ['US500', 'SPX500', 'SP500', 'SPX', 'USA500'], ['GER40', 'DE40', 'DAX', 'GER30', 'DE30'], ['UK100', 'FTSE', 'FTSE100'],
  ['JP225', 'JPN225', 'NIKKEI', 'N225'], ['XAUUSD', 'GOLD', 'XAU'], ['XAGUSD', 'SILVER', 'XAG'],
  ['USOIL', 'WTI', 'XTIUSD', 'OIL'], ['UKOIL', 'BRENT', 'XBRUSD'], ['BTCUSD', 'BTC', 'BITCOIN'], ['ETHUSD', 'ETH'],
];
const symNorm = x => String(x || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
function symTerms(q) {
  const n = symNorm(q), terms = n ? [n] : [];
  for (const g of SYM_ALIASES) if (g.some(a => a === n || (n.length >= 3 && a.startsWith(n)))) for (const a of g) if (!terms.includes(a)) terms.push(a);
  return terms;
}
async function mt5Find(q, limit = 20) {
  if (!symNorm(q) || (!MT5.ready && !(await startMT5()))) return [];
  try { return await mt5Call('find', { terms: symTerms(q), limit }, 20000); } catch { return []; }
}
MT5.alias = new Map(); // what the user typed → the broker's real name (suffix-only differences)
async function fetchMT5(symbol, interval, count) {
  if (!MT5.ready && !(await startMT5())) throw new Error(`MT5 недоступен: ${MT5.error || 'bridge not started'}`);
  let real = MT5.symbols.get(symbol)?.name || MT5.alias.get(symbol) || symbol, r;
  try { r = await mt5Call('rates', { symbol: real, tf: interval, count }); }
  catch (e) {
    if (!/^NOSYM/.test(e.message)) throw e;
    const found = await mt5Find(symbol, 8), n = symNorm(symbol), broker = MT5.info?.server || 'MT5';
    // same name in another letter case (NAS100M → NAS100m), or with a broker prefix/suffix (XAUUSD → XAUUSDm) — opened automatically
    let auto = found.find(f => symNorm(f.name) === n) || found.find(f => { const fn = symNorm(f.name); return fn.length - n.length <= 4 && (fn.startsWith(n) || fn.endsWith(n)) && n.length >= 4; });
    // a name saved with another broker's suffix (XAUUSDm after switching to a broker with XAUUSDr): same instrument, this broker's suffix
    const base = n.replace(/(?:PRO|ECN|RAW|STD|M|R|S|P|C|Z)$/, '');
    if (!auto && base !== n && base.length >= 6) {
      const m = await mapSymbol(symbol);
      if (m.status === 'mapped') { auto = { name: m.to }; console.log(`symbol: ${symbol} is not at ${broker} → ${auto.name}`); }
      else if (m.status === 'ambiguous') throw new Error(`Символа «${symbol}» у брокера ${broker} нет, похожих несколько: ${m.candidates.map(c => c.name).join(', ')}. Выберите нужный в поиске символа.`);
    }
    if (!auto) throw new Error(found.length ? `Символа «${symbol}» у брокера ${broker} нет. Похожие: ${found.slice(0, 5).map(f => f.name).join(', ')}. Выберите нужный в поиске символа.` : `Символа «${symbol}» у брокера ${broker} нет.`);
    real = auto.name; MT5.alias.set(symbol, real);
    if (!MT5.symbols.has(real.toUpperCase())) MT5.symbols.set(real.toUpperCase(), { name: real, desc: auto.desc, digits: auto.digits, path: auto.path || '' });
    console.log(`MT5: ${symbol} → ${real}`);
    r = await mt5Call('rates', { symbol: real, tf: interval, count });
  }
  if (r.maxbars) MT5.maxbars = r.maxbars; // terminal's Tools → Options → Charts → Max bars in chart
  const off = MT5.offset, stepMs = INTERVALS[interval] * 1000, out = new Array(r.t.length);
  for (let i = 0; i < r.t.length; i++) {
    const openTime = (r.t[i] - off) * 1000;
    out[i] = { openTime, open: r.o[i], high: r.h[i], low: r.l[i], close: r.c[i], volume: r.rv[i] > 0 ? r.rv[i] : r.tv[i], closeTime: openTime + stepMs - 1 };
    if (r.sp && r.pt) out[i].spread = r.sp[i] * r.pt; // price units
  }
  return out;
}

// ── seconds timeframes on MT5: 1-second Bid bars from the terminal's ticks, one terminal-clock day per bridge call.
// Finished days are cached on disk (gzip, per broker server) — they never change; today is always read fresh.
const SEC_DAY = 86400, SEC_MAX_DAYS = 120;
const fsSafe = x => String(x || '').replace(/[^\w.-]+/g, '_').slice(0, 60) || '_';
async function mt5Real(symbol) { // the broker's real name, resolved the same way as for bars (XAUUSD → XAUUSDm…)
  let real = MT5.symbols.get(symbol)?.name || MT5.alias.get(symbol);
  if (!real) { await fetchMT5(symbol, '1m', 2); real = MT5.symbols.get(symbol)?.name || MT5.alias.get(symbol) || symbol; }
  return real;
}
async function secDay(real, day, termNow) {
  const from = day * SEC_DAY, to = Math.min(from + SEC_DAY, termNow + 2), past = from + SEC_DAY < termNow - 600;
  const dir = path.join(DATA_DIR, 'ticks', fsSafe(MT5.info?.server || 'mt5'), fsSafe(real)), file = path.join(dir, new Date(from * 1000).toISOString().slice(0, 10) + '.json.gz');
  if (past) { try { return JSON.parse(zlib.gunzipSync(fs.readFileSync(file))); } catch { /* not cached yet */ } }
  const x = await mt5Call('secbars', { symbol: real, from, to, retry: past }, 180000);
  // an empty weekday may only mean the terminal has not downloaded it yet → cached only when it has ticks (or it is a Saturday)
  if (past && (x.t.length || new Date(from * 1000).getUTCDay() === 6)) { try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(file, zlib.gzipSync(JSON.stringify(x))); } catch { /* disk full / read-only: works without the cache */ } }
  return x;
}
// 1-second arrays (terminal clock) → bars of tf in UTC; volume = tick count, spread = the widest Ask − Bid in the bar (price units)
function secToBars(x, tf, off) {
  const S = tfSec(tf), out = []; let b = null;
  for (let i = 0; i < x.t.length; i++) {
    const k = Math.floor((x.t[i] - off) / S) * S * 1000;
    if (!b || b.openTime !== k) { b && out.push(b); b = { openTime: k, open: x.o[i], high: x.h[i], low: x.l[i], close: x.c[i], volume: x.n[i], closeTime: k + S * 1000 - 1, spread: x.sp[i] }; }
    else { if (x.h[i] > b.high) b.high = x.h[i]; if (x.l[i] < b.low) b.low = x.l[i]; b.close = x.c[i]; b.volume += x.n[i]; if (x.sp[i] > b.spread) b.spread = x.sp[i]; }
  }
  b && out.push(b);
  return out;
}
async function fetchMT5Seconds(symbol, tf, limit) {
  if (!MT5.ready && !(await startMT5())) throw new Error(`MT5 недоступен: ${MT5.error || 'bridge not started'}`);
  const real = await mt5Real(symbol), off = MT5.offset || 0, termNow = Math.floor(Date.now() / 1000) + off;
  const parts = []; let n = 0, empty = 0, days = 0;
  // walk back day by day until there are enough bars; 5 empty days in a row = the start of the terminal's tick history
  for (let day = Math.floor(termNow / SEC_DAY); n < limit && empty < 5 && days < SEC_MAX_DAYS; day--, days++) {
    const x = await secDay(real, day, termNow);
    if (x.t.length) { const b = secToBars(x, tf, off); parts.unshift(b); n += b.length; empty = 0; } else empty++;
  }
  const out = parts.flat();
  if (!out.length) throw new Error(`MT5 не отдал тики ${real}: тиковая история терминала пуста`);
  return out.slice(-limit);
}
// live: re-read the ticks from the start of the last known bar (and the one before it, for late ticks)
async function mt5SecTail(symbol, tf, lastOpenMs) {
  const real = await mt5Real(symbol), off = MT5.offset || 0, S = tfSec(tf), nowT = Math.floor(Date.now() / 1000) + off;
  const from = lastOpenMs ? Math.floor(lastOpenMs / 1000) + off - S : nowT - 2 * S;
  const x = await mt5Call('secbars', { symbol: real, from, to: nowT + 2, retry: false }, 20000);
  return secToBars(x, tf, off).slice(-3);
}

// ───────────────────────── MARKET DATA ─────────────────────────
const barCache = new Map(); // key → {ts, bars}

function mockBars(symbol, interval, limit) {
  const step = INTERVALS[interval] * 1000;
  let seed = [...symbol].reduce((a, c) => a + c.charCodeAt(0), 0);
  const rnd = () => ((seed = (seed * 9301 + 49297) % 233280) / 233280);
  const now = Math.floor(Date.now() / step) * step;
  let p = symbol.startsWith('XAU') ? 2650 : 60000;
  const out = [];
  for (let i = limit - 1; i >= 0; i--) {
    const t = now - i * step;
    const o = p;
    p = p * (1 + (rnd() - 0.5) * 0.006 + Math.sin(i / 40) * 0.0008);
    const c = p;
    const h = Math.max(o, c) * (1 + rnd() * 0.002), l = Math.min(o, c) * (1 - rnd() * 0.002);
    out.push({ openTime: t, open: o, high: h, low: l, close: c, volume: 10 + rnd() * 100, closeTime: t + step - 1 });
  }
  return out;
}

async function fetchBinance(symbol, interval, limit) {
  // Spot first, then USDT-M futures (e.g. symbols that exist only as perpetuals)
  // data-api.binance.vision = Binance's public market-data mirror (reachable where api.binance.com is blocked)
  const hosts = [
    { base: 'https://data-api.binance.vision/api/v3/klines', max: 1000 },
    { base: 'https://api.binance.com/api/v3/klines', max: 1000 },
    { base: 'https://fapi.binance.com/fapi/v1/klines', max: 1500 },
  ];
  let lastErr = null, badSymbol = false;
  for (const h of hosts) {
    try {
      const all = [];
      let endTime = undefined;
      while (all.length < limit) {
        const n = Math.min(h.max, limit - all.length);
        const url = `${h.base}?symbol=${encodeURIComponent(symbol)}&interval=${interval}&limit=${n}` + (endTime ? `&endTime=${endTime}` : '');
        const r = await fetch(url, { signal: AbortSignal.timeout(10000) });
        if (!r.ok) throw new Error(`${h.base} → HTTP ${r.status}: ${(await r.text()).slice(0, 200)}`);
        const rows = await r.json();
        if (!Array.isArray(rows) || rows.length === 0) break;
        all.unshift(...rows);
        endTime = rows[0][0] - 1;
        if (rows.length < n) break;
      }
      if (!all.length) throw new Error('empty response');
      return all.map(k => ({ openTime: k[0], open: +k[1], high: +k[2], low: +k[3], close: +k[4], volume: +k[5], closeTime: k[6] }));
    } catch (e) { lastErr = new Error(`${h.base}: ${e.message}`); if (/Invalid symbol|-1121/.test(e.message)) badSymbol = true; }
  }
  if (badSymbol) throw new Error(`Символ ${symbol} не найден на Binance`); // a plain answer instead of the last host's HTTP error
  throw lastErr;
}

async function getBars(symbol, interval, limit, fresh = false, cap = CFG.maxBars) {
  interval = normTf(interval);
  if (!interval) throw new Error('Unsupported interval');
  // app start: the page asks for a broker symbol (XAUUSDm) while the MT5 bridge is still connecting → wait for it instead of failing on Binance
  if (MT5.starting && !CRYPTO_RE.test(symbol)) { try { await Promise.race([MT5.starting, new Promise(r => setTimeout(r, 15000))]); } catch { /* falls back below */ } }
  limit = Math.max(50, Math.min(cap, Number(limit) || CFG.defaultBars));
  const key = `${symbol}|${interval}|${limit}`;
  const hit = barCache.get(key);
  const ttl = Math.min(INTERVALS[interval] * 1000, 30000);
  if (hit && !fresh && Date.now() - hit.ts < ttl) return hit.bars;
  const src = sourceFor(symbol);
  const bars = await fetchAny(src, symbol, interval, limit);
  Object.defineProperty(bars, 'src', { value: src, enumerable: false, configurable: true });
  barCache.set(key, { ts: Date.now(), bars, src });
  return bars;
}
async function fetchNative(src, symbol, tf, limit) {
  return src === 'mock' ? mockBars(symbol, tf, limit) : src === 'mt5' ? fetchMT5(symbol, tf, limit) : fetchBinance(symbol, tf, limit);
}
async function fetchAny(src, symbol, tf, limit) {
  if (src === 'mt5' && isSecTf(tf)) return fetchMT5Seconds(symbol, tf, limit);
  const plan = planTf(src, tf);
  if (plan.native) return fetchNative(src, symbol, tf, limit);
  const cap = src === 'mt5' ? 30000 : isSecTf(tf) ? 60000 : 10000; // Binance seconds come from 1s bars, 1000 per request
  const baseCount = Math.min(cap, Math.ceil(limit * plan.ratio + plan.ratio * 2));
  const base = await fetchNative(src, symbol, plan.base, baseCount);
  return aggregate(base, tf).slice(-limit);
}

// Merge freshly polled tail bars into every cached series of this symbol/interval (keeps PineTS runs current)
function mergeTail(symbol, interval, tail) {
  const prefix = `${symbol}|${interval}|`;
  for (const [k, entry] of barCache) {
    if (!k.startsWith(prefix)) continue;
    const arr = entry.bars;
    for (const b of tail) {
      const last = arr[arr.length - 1]; if (!last) continue;
      if (b.openTime === last.openTime) arr[arr.length - 1] = b;
      else if (b.openTime > last.openTime) { arr.push(b); arr.shift(); }
      else for (let i = arr.length - 2; i >= Math.max(0, arr.length - 6); i--) if (arr[i].openTime === b.openTime) { arr[i] = b; break; }
    }
    entry.ts = Date.now();
  }
}

// ───────────────────────── LIVE STREAM (SSE) ─────────────────────────
const streams = new Map(); // "SYM|tf" → { clients:Set<res>, timer, busy, lastOpen }
function toClientBar(b) { return { time: sec(b.openTime), open: b.open, high: b.high, low: b.low, close: b.close, volume: b.volume }; }
async function pollStream(key) {
  const st = streams.get(key); if (!st || st.busy) return;
  st.busy = true;
  const [symbol, interval] = key.split('|');
  try {
    const src = sourceFor(symbol);
    let tail;
    if (src === 'mock') { const last = (await getBars(symbol, interval, 50)).slice(-1)[0]; const c = last.close * (1 + (Math.random() - 0.5) * 0.0008); tail = [{ ...last, close: c, high: Math.max(last.high, c), low: Math.min(last.low, c) }]; }
    else {
      const plan = src === 'mt5' && isSecTf(interval) ? null : planTf(src, interval);
      tail = !plan ? await mt5SecTail(symbol, interval, st.lastOpen)
        : plan.native ? await fetchNative(src, symbol, interval, 3)
        : aggregate(await fetchNative(src, symbol, plan.base, Math.ceil(plan.ratio * 2) + 2), interval).slice(-2);
    }
    if (!tail.length) return; // no new ticks since the last poll
    mergeTail(symbol, interval, tail);
    const newBar = st.lastOpen !== null && tail[tail.length - 1].openTime > st.lastOpen;
    st.lastOpen = tail[tail.length - 1].openTime;
    const msg = { key, bars: tail.map(toClientBar), newBar, src };
    for (const sink of st.clients) sink('message', msg);
    st.errors = 0;
  } catch (e) {
    st.errors = (st.errors || 0) + 1;
    if (st.errors === 1 || st.errors % 30 === 0) for (const sink of st.clients) sink('error', { key, error: e.message });
  } finally { st.busy = false; }
}
// sink(event, obj) receives every update for SYM|tf; returns an unsubscribe function
function subscribe(symbol, interval, sink) {
  const key = `${symbol}|${interval}`;
  let st = streams.get(key);
  if (!st) {
    const mt = sourceFor(symbol) === 'mt5', ms = isSecTf(interval) ? (mt ? CFG.livePollMs.mt5Sec : CFG.livePollMs.binanceSec) : mt ? CFG.livePollMs.mt5 : CFG.livePollMs.binance;
    st = { clients: new Set(), busy: false, lastOpen: null, errors: 0 };
    st.timer = setInterval(() => pollStream(key), ms);
    streams.set(key, st);
  }
  st.clients.add(sink);
  return () => { st.clients.delete(sink); if (!st.clients.size) { clearInterval(st.timer); streams.delete(key); } };
}
function sseSink(res) { return (event, obj) => res.write(`${event === 'message' ? '' : `event: ${event}\n`}data: ${JSON.stringify(obj)}\n\n`); }

// ───────────────────────── PineTS data provider (main series + request.security MTF) ─────────────────────────
function makeProvider(mainSymbol, mainInterval, mainBars, untilMs = 0) {
  const kl = b => ({ ...b, quoteAssetVolume: 0, numberOfTrades: 0, takerBuyBaseAssetVolume: 0, takerBuyQuoteAssetVolume: 0, ignore: 0 });
  class QLProvider extends BaseProvider {
    constructor() { super({ requiresApiKey: false, providerName: 'PandichLab' }); }
    getSupportedTimeframes() { return new (class extends Set { has(x) { return !!pineToInt(x); } })(); }
    async _getMarketDataNative(tickerId, timeframe, limit, sDate, eDate) {
      const sym = String(tickerId || mainSymbol).split(':').pop().toUpperCase();
      const interval = PINE2INT[String(timeframe)];
      if (!interval) throw new Error(`timeframe "${timeframe}" не поддерживается источником данных`);
      if (sym === mainSymbol && interval === mainInterval && !sDate && !eDate) return mainBars.map(kl);
      const tfMs = INTERVALS[interval] * 1000;
      let count = limit || 500;
      if (sDate) count = Math.ceil(((eDate || Date.now()) - sDate) / tfMs) + 3;
      count = Math.max(10, Math.min(CFG.maxBars, count));
      let bars = await getBars(sym, interval, count);
      if (sDate) bars = bars.filter(b => b.openTime + tfMs > sDate && (!eDate || b.openTime <= eDate));
      if (untilMs) {
        // replay / repaint check: nothing after the cursor. The cursor is the open time of the last revealed (closed) bar.
        const mainMs = (INTERVALS[mainInterval] || 60) * 1000, cutEnd = untilMs + mainMs;
        if (tfMs < mainMs) bars = bars.filter(b => b.openTime < cutEnd); // lower TF: everything inside the revealed bar
        else {
          bars = bars.filter(b => b.openTime <= untilMs);
          const last = bars[bars.length - 1];
          if (last && tfMs > mainMs && last.openTime + tfMs > cutEnd) {
            // the higher-TF bar is still forming at the cursor: rebuild it from revealed lower-TF bars instead of its final OHLC
            const src = sym === mainSymbol ? mainBars : await getBars(sym, mainInterval, Math.min(CFG.maxBars, Math.ceil((Date.now() - last.openTime) / mainMs) + 5));
            const part = src.filter(b => b.openTime >= last.openTime && b.openTime <= untilMs);
            if (part.length) bars[bars.length - 1] = { ...last, open: part[0].open, high: Math.max(...part.map(b => b.high)), low: Math.min(...part.map(b => b.low)), close: part[part.length - 1].close, volume: part.reduce((v, b) => v + (b.volume || 0), 0) };
            else bars.pop();
          }
        }
      }
      return bars.map(kl);
    }
    async getSymbolInfo(tickerId) {
      const sym = String(tickerId || mainSymbol).split(':').pop().toUpperCase();
      const m = MT5.symbols.get(sym);
      const digits = m ? m.digits : 2, mintick = Math.pow(10, -digits);
      return { ticker: sym, tickerid: sym, root: sym, prefix: m ? 'MT5' : 'BINANCE', description: m ? m.desc : sym, type: m ? 'forex' : 'crypto',
        timezone: 'Etc/UTC', session: '24x7', mintick, pricescale: Math.round(1 / mintick), minmove: 1, pointvalue: 1, currency: 'USD', basecurrency: '' };
    }
  }
  return new QLProvider();
}


// ───────────────────────── WATCH MODE (server-side signals → Telegram / browser) ─────────────────────────
// A watch = Pine script + symbol + TF. On every closed bar the server re-runs the script on closed bars only and fires
// when alert()/alertcondition() (and optionally a plotshape/plotarrow marker) lands on that bar. Runs without a browser.
const DATA_DIR = path.join(HOME, 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });
const WATCH_FILE = path.join(DATA_DIR, 'watches.json'), SETTINGS_FILE = path.join(DATA_DIR, 'settings.json'), EVENTS_FILE = path.join(DATA_DIR, 'watch_events.jsonl');
const readJSON = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const writeJSON = (f, v) => { const tmp = f + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(v, null, 2), 'utf8'); fs.renameSync(tmp, f); };
const W = {
  list: readJSON(WATCH_FILE, []),
  settings: readJSON(SETTINGS_FILE, {}),
  events: [],
  busy: false,
};
try { W.events = fs.readFileSync(EVENTS_FILE, 'utf8').trim().split('\n').filter(Boolean).slice(-200).map(l => JSON.parse(l)); } catch { /* none yet */ }
const saveWatches = () => writeJSON(WATCH_FILE, W.list);
const saveSettings = () => writeJSON(SETTINGS_FILE, W.settings);
const tg = () => W.settings.telegram || {};
// How Claude Code signs in is the user's choice (Anthropic's terms: a product must not restrict Claude Code's own auth methods).
// subscription → the user's Claude plan (a stray ANTHROPIC_API_KEY in the environment is not passed, so nothing is billed by surprise);
// apikey → the user's own Anthropic API key (from Settings, config.json or the environment) is passed to Claude Code.
const claudeAuth = () => W.settings.claudeAuth || { mode: 'subscription' };
const claudeKey = () => { const a = claudeAuth(); return a.key || CFG.apiKey || process.env.ANTHROPIC_API_KEY || ''; };
function claudeEnv(base) {
  const env = withGitBash({ ...base });
  if (claudeAuth().mode === 'apikey') { const k = claudeKey(); if (k) env.ANTHROPIC_API_KEY = k; else delete env.ANTHROPIC_API_KEY; }
  else delete env.ANTHROPIC_API_KEY;
  return env;
}
const maskKey = k => k ? `${k.slice(0, 7)}…${k.slice(-4)}` : '';
const htmlEsc = x => String(x).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
const fmtUtc = t => new Date(t * 1000).toISOString().slice(0, 16).replace('T', ' ') + ' UTC';

async function tgCall(method, body, token = tg().token) {
  if (!token) throw new Error('Telegram: токен бота не задан');
  let r;
  try { r = await fetch(`https://api.telegram.org/bot${token}/${method}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body || {}), signal: AbortSignal.timeout(12000) }); }
  catch (e) { throw new Error(`Telegram недоступен: ${e.cause?.code || e.message}`); }
  const j = await r.json().catch(() => ({}));
  if (!j.ok) throw new Error(`Telegram: ${j.description || r.status}`);
  return j.result;
}
async function tgSend(text) {
  const t = tg(); if (!t.token || !t.chatId) throw new Error('Telegram не настроен (нужны токен и чат)');
  return tgCall('sendMessage', { chat_id: t.chatId, text, parse_mode: 'HTML', disable_web_page_preview: true });
}
async function tgFindChat(token) { // the chat of the last message someone sent to the bot
  const ups = await tgCall('getUpdates', { limit: 50, timeout: 0 }, token);
  for (let i = ups.length - 1; i >= 0; i--) { const m = ups[i].message || ups[i].channel_post || ups[i].my_chat_member; if (m && m.chat) return { id: m.chat.id, title: m.chat.title || [m.chat.first_name, m.chat.last_name].filter(Boolean).join(' ') || m.chat.username || String(m.chat.id) }; }
  return null;
}

function watchPublic(w) { const { code, ...rest } = w; return { ...rest, codeLines: String(code || '').split('\n').length }; }
function closedBarIndex(bars, interval) {
  if (!bars.length) return -1;
  const last = bars[bars.length - 1], tf = INTERVALS[interval] * 1000;
  return last.openTime + tf <= Date.now() ? bars.length - 1 : bars.length - 2; // the last bar is still forming
}
async function evalWatch(w, { force = false } = {}) {
  const bars = await getBars(w.symbol, w.interval, CFG.watchBars, true);
  const ci = closedBarIndex(bars, w.interval);
  if (ci < 1) throw new Error('мало данных');
  const closedT = sec(bars[ci].openTime), tfSec = INTERVALS[w.interval];
  if (!force && w.lastBar && closedT <= w.lastBar) return { skipped: true };
  const r = await runPine({ code: w.code, symbol: w.symbol, interval: w.interval, limit: CFG.watchBars, inputs: w.inputs || {}, until: closedT });
  const hits = [];
  if (w.onAlerts !== false) for (const a of r.alerts || []) if (a.time === closedT) hits.push({ kind: a.type === 'alertcondition' ? 'alertcondition' : 'alert', text: a.title && a.message && a.title !== a.message ? `${a.title}: ${a.message}` : (a.message || a.title || 'alert') });
  if (w.onMarkers) for (const m of r.markers || []) if (m.time === closedT) hits.push({ kind: 'marker', text: `${m.shape === 'arrowUp' || m.position === 'belowBar' ? '▲' : '▼'} ${m.text || m.shape || 'маркер'}`.trim() });
  if (w.onStrategy && r.strategy) { // strategy fills on this bar (orders placed on the previous close fill at this bar's open)
    for (const t of [...(r.strategy.closedtrades || []), ...(r.strategy.opentrades || [])]) {
      if (t.entry_time === closedT) hits.push({ kind: 'strategy', text: `вход ${t.size > 0 ? 'Long' : 'Short'} ${t.entry_id || ''} @ ${t.entry_price}`.replace(/\s+/g, ' ') });
      if (t.exit_time === closedT) hits.push({ kind: 'strategy', text: `выход ${t.exit_id || ''} @ ${t.exit_price} (P&L ${Number(t.profit).toFixed(2)})`.replace(/\s+/g, ' ') });
    }
  }
  const isFirst = !w.lastBar;
  const gap = w.lastBar ? (closedT - w.lastBar) / tfSec : 0;
  return { closedT, close: bars[ci].close, hits, title: r.title, isFirst, gap };
}
function recordEvent(ev) {
  W.events.push(ev); if (W.events.length > 200) W.events.splice(0, W.events.length - 200);
  try { fs.appendFileSync(EVENTS_FILE, JSON.stringify(ev) + '\n'); } catch { /* disk issue: keep in memory */ }
}
async function fireWatch(w, res, test = false) {
  const digits = digitsFor(w.symbol, res.close);
  const lines = res.hits.map(h => h.text);
  const ev = { id: 'e' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), t: Date.now(), watchId: w.id, name: w.name, symbol: w.symbol, interval: w.interval, barTime: res.closedT, close: res.close, hits: res.hits, test, telegram: null };
  if (w.telegram !== false && tg().token && tg().chatId) {
    const text = `${test ? '🧪 <b>Тест</b> · ' : '🔔 '}<b>${htmlEsc(w.name)}</b>\n${htmlEsc(w.symbol)} · ${htmlEsc(w.interval)} · бар ${fmtUtc(res.closedT)}\nЦена закрытия: <b>${Number(res.close).toFixed(digits)}</b>\n` + (lines.length ? lines.map(l => '• ' + htmlEsc(l)).join('\n') : '<i>сигналов на этом баре нет</i>') + '\n<i>Pandich Lab</i>';
    try { await tgSend(text); ev.telegram = 'ok'; } catch (e) { ev.telegram = e.message; }
  }
  recordEvent(ev);
  return ev;
}
async function watchTick() {
  if (W.busy) return; W.busy = true;
  try {
    for (const w of W.list) {
      if (!w.enabled) continue;
      const tfSec = INTERVALS[w.interval]; if (!tfSec) continue;
      // nothing to do until the bar after the last processed one has closed
      if (w.lastBar && Date.now() / 1000 < w.lastBar + 2 * tfSec + 1) continue;
      if (w.nextTry && Date.now() < w.nextTry) continue;
      try {
        const r = await evalWatch(w);
        w.lastCheck = Date.now(); w.error = null; w.fails = 0; w.nextTry = 0;
        if (r.skipped) { w.nextTry = Date.now() + 5000; continue; } // market closed / no new bar yet
        w.lastBar = r.closedT;
        // first run after enabling, or a long outage (server off, weekend): sync silently instead of replaying old bars
        if (r.hits.length && !r.isFirst && r.gap <= 2) { const ev = await fireWatch(w, r); w.lastFire = ev.t; w.fired = (w.fired || 0) + 1; }
        saveWatches();
      } catch (e) {
        w.error = e.message; w.fails = (w.fails || 0) + 1; w.lastCheck = Date.now();
        w.nextTry = Date.now() + Math.min(300000, 5000 * 2 ** Math.min(6, w.fails)); // back off on repeated errors
        saveWatches();
      }
    }
  } finally { W.busy = false; }
}
setInterval(watchTick, 5000);


// ───────────────────────── QUOTES (watchlist) + PRICE ALERTS ─────────────────────────
const QCACHE = new Map(); // symbol → { t, q }
const realMT5 = sym => MT5.symbols.get(sym)?.name || MT5.alias.get(sym) || sym;
// last price + change vs the previous daily close; one MT5 call / one Binance call for all symbols
async function getQuotes(symbols, maxAgeMs = 2500) {
  const want = [...new Set(symbols.map(x => String(x || '').toUpperCase().trim()).filter(Boolean))].slice(0, 60);
  const out = {}, need = [];
  for (const s of want) { const c = QCACHE.get(s); if (c && Date.now() - c.t < maxAgeMs) out[s] = c.q; else need.push(s); }
  const bySrc = { mt5: [], binance: [], mock: [] };
  for (const s of need) bySrc[sourceFor(s)].push(s);
  const last = {};
  if (bySrc.mt5.length) {
    try {
      if (!MT5.ready) await startMT5();
      const map = new Map(bySrc.mt5.map(s => [realMT5(s), s]));
      for (const t of await mt5Call('ticks', { symbols: [...map.keys()] }, 10000)) last[map.get(t.name)] = { price: t.bid || t.last, bid: t.bid, ask: t.ask, t: t.time };
    } catch (e) { for (const s of bySrc.mt5) out[s] = { symbol: s, src: 'mt5', error: e.message }; }
  }
  if (bySrc.binance.length) {
    try {
      const r = await fetch(`https://data-api.binance.vision/api/v3/ticker/price?symbols=${encodeURIComponent(JSON.stringify(bySrc.binance))}`, { signal: AbortSignal.timeout(8000) });
      if (r.ok) for (const x of await r.json()) last[x.symbol] = { price: +x.price };
    } catch { /* fall back to bars below */ }
  }
  await Promise.all(need.map(async s => {
    if (out[s]) return;
    try {
      const d = await getBars(s, '1d', 50); // previous daily close (cached ~30 s)
      const n = d.length, l = last[s] || { price: d[n - 1].close };
      const prev = n > 1 ? d[n - 2].close : d[n - 1].open;
      const q = { symbol: s, src: d.src || sourceFor(s), price: l.price, bid: l.bid, ask: l.ask, prevClose: prev, chg: l.price - prev, chgPct: prev ? (l.price / prev - 1) * 100 : 0, digits: digitsFor(s, l.price), t: Date.now() };
      QCACHE.set(s, { t: Date.now(), q }); out[s] = q;
    } catch (e) { out[s] = { symbol: s, error: e.message }; }
  }));
  return want.map(s => out[s]);
}

const ALERTS_FILE = path.join(DATA_DIR, 'alerts.json');
const AL = { list: [], busy: false };
try { AL.list = JSON.parse(fs.readFileSync(ALERTS_FILE, 'utf8')); } catch { /* none yet */ }
const saveAlerts = () => { try { fs.writeFileSync(ALERTS_FILE, JSON.stringify(AL.list, null, 1)); } catch (e) { console.log(`alerts: cannot save: ${e.message}`); } };
const COND_TXT = { above: 'выше', below: 'ниже', cross: 'пересекает', cross_up: 'пересекает вверх', cross_down: 'пересекает вниз' };
// fires on the transition only: the alert remembers on which side of the level the price was
function alertHit(a, price) {
  const side = price >= a.price ? 1 : -1, prev = a.side;
  a.side = side;
  if (prev === undefined || prev === null) return false; // first look after create/enable: just remember the side
  if (prev === side) return false;
  if (a.cond === 'above' || a.cond === 'cross_up') return side > 0;
  if (a.cond === 'below' || a.cond === 'cross_down') return side < 0;
  return true; // cross: either direction
}
async function alertsTick() {
  const act = AL.list.filter(a => a.enabled);
  if (!act.length || AL.busy) return; AL.busy = true;
  try {
    const qs = await getQuotes(act.map(a => a.symbol), 2000);
    const q = Object.fromEntries(qs.filter(Boolean).map(x => [x.symbol, x]));
    let dirty = false;
    for (const a of act) {
      const x = q[a.symbol]; if (!x || x.error || !Number.isFinite(x.price)) continue;
      const before = a.side, hit = alertHit(a, x.price);
      if (a.side !== before) dirty = true;
      a.lastPrice = x.price; a.lastCheck = Date.now();
      if (!hit) continue;
      if (a.firedAt && Date.now() - a.firedAt < 60000) continue; // one per minute at most (price chatter around the level)
      a.firedAt = Date.now(); a.fired = (a.fired || 0) + 1; if (a.once) a.enabled = false; dirty = true;
      const d = digitsFor(a.symbol, x.price), dir = x.price >= a.price ? '↑' : '↓';
      const text = `${a.symbol} ${COND_TXT[a.cond] || a.cond} ${Number(a.price).toFixed(d)} ${dir} · цена ${Number(x.price).toFixed(d)}${a.note ? ' — ' + a.note : ''}`;
      const ev = { id: 'e' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), t: Date.now(), kind: 'price', alertId: a.id, name: 'Алерт цены', symbol: a.symbol, interval: '', close: x.price, hits: [{ kind: 'price', text }], test: false, telegram: null };
      if (a.telegram !== false && tg().token && tg().chatId) { try { await tgSend(`🔔 <b>Алерт цены</b>\n${htmlEsc(text)}\n<i>Pandich Lab</i>`); ev.telegram = 'ok'; } catch (e) { ev.telegram = e.message; } }
      recordEvent(ev); console.log(`alert: ${text}`);
    }
    if (dirty) saveAlerts();
  } catch (e) { console.log(`alerts: ${e.message}`); }
  finally { AL.busy = false; }
}
setInterval(alertsTick, 3000);

// ───────────────────────── STRATEGY VALIDATION (grid → region → deflated Sharpe → walk-forward → Monte Carlo → verdict) ─────────────────────────
const VAL_MAX_CELLS = 400, VAL_MAX_BARS = 50000, VAL_TRIALS_FILE = path.join(DATA_DIR, 'validate_trials.json');
const VJOBS = new Map(); let vjobSeq = 0;
const loadTrials = () => { try { return JSON.parse(fs.readFileSync(VAL_TRIALS_FILE, 'utf8')); } catch { return {}; } };
const pineTitle = code => (String(code).match(/^\s*strategy\s*\(\s*(?:title\s*=\s*)?["']([^"']+)["']/m) || [])[1] || '';
// every grid cell, every rerun after "tweak it" — all count as trials for the deflated Sharpe; keyed by strategy title (survives code edits)
// the method counts every variant, symbol AND timeframe of one idea → one counter per strategy title (older files keyed "title|SYM|tf" are summed)
function trialsKey(code) { return pineTitle(code) || 'Script'; }
function trialsOf(all, title) { let n = 0; for (const [k, v] of Object.entries(all)) if (k === title || k.startsWith(title + '|')) n += (v && v.trials) || 0; return n; }
const annFor = src => (src === 'binance' ? 365 : 252);
function medianOf(a) { const b = a.filter(Number.isFinite).sort((x, y) => x - y); return b.length ? b[b.length >> 1] : NaN; }
async function validationDefaults(symbol, interval, title = '') {
  const bars = await getBars(symbol, interval, CFG.defaultBars);
  const src = bars.src || sourceFor(symbol);
  const sp = medianOf(bars.map(b => b.spread).filter(x => x > 0));
  const last = bars[bars.length - 1]?.close || 0;
  const suggest = src === 'binance' ? { spread: 0, slip: 0, commPct: 0.1 }
    : Number.isFinite(sp) ? { spread: null, slip: +(sp * 0.25).toPrecision(2), commPct: 0 } // spread: per bar from the broker
    : { spread: +(last * 0.0001).toPrecision(2), slip: +(last * 0.00003).toPrecision(2), commPct: 0 };
  const prevTrials = trialsOf(loadTrials(), title || 'Script');
  return { src, ann: annFor(src), barSpread: Number.isFinite(sp), medianSpread: Number.isFinite(sp) ? sp : null, lastClose: last, suggest, maxCells: VAL_MAX_CELLS, maxBars: src === 'mock' ? 5000 : VAL_MAX_BARS, prevTrials };
}
// spread / slippage / commission for a test on these bars (c: what the user or validationDefaults() set)
function buildCosts(bars, c = {}) {
  const spreadBy = new Map(); for (const b of bars) if (b.spread > 0) spreadBy.set(Math.floor(b.openTime / 1000), b.spread);
  // per-bar broker spread: MT5 history often stores 0 (or the bar's minimum) on older bars, especially on raw/ECN accounts →
  // never charge less than the median non-zero spread; spikes above it (news, rollover) are charged as recorded
  const wantPerBar = c.spread === null || c.spread === undefined || c.spread === '';
  const med = medianOf([...spreadBy.values()]), cover = bars.length ? spreadBy.size / bars.length : 0;
  let costs;
  if (wantPerBar && Number.isFinite(med)) costs = { spread: med, spreadAt: t => Math.max(spreadBy.get(t) || 0, med), source: 'спред брокера по барам', coverage: cover };
  else if (wantPerBar) costs = { spread: +(bars[bars.length - 1].close * 0.0001).toPrecision(2), spreadAt: null, source: 'оценка: у брокера нет спреда в истории' };
  else costs = { spread: Math.max(0, Number(c.spread) || 0), spreadAt: null, source: 'заданы вручную' };
  return Object.assign(costs, { slip: Math.max(0, Number(c.slip) || 0), commPct: Math.max(0, Number(c.commPct) || 0) });
}
function startValidation(spec, onProgress) {
  const axes = (spec.axes || []).filter(a => a && a.key && Array.isArray(a.values) && a.values.length).map(a => ({ key: String(a.key), label: String(a.label || a.key), values: a.values.slice(0, 60), numeric: a.values.every(v => typeof v === 'number') }));
  const total = axes.reduce((p, a) => p * a.values.length, 1);
  if (!axes.length) throw new Error('Выберите хотя бы один параметр для сетки');
  if (total > VAL_MAX_CELLS) throw new Error(`Слишком большая сетка: ${total} прогонов (максимум ${VAL_MAX_CELLS}). Уменьшите шаг или число параметров.`);
  const id = 'v' + (++vjobSeq) + Date.now().toString(36);
  const job = { id, state: 'running', done: 0, total, startedAt: Date.now(), error: null, report: null, cancel: false, onProgress };
  VJOBS.set(id, job); for (const k of [...VJOBS.keys()].slice(0, -6)) VJOBS.delete(k);
  runValidation(job, { ...spec, axes }).catch(e => { job.state = 'error'; job.error = e.message || String(e); job.onProgress && job.onProgress(job); });
  return job;
}
async function runValidation(job, spec) {
  const symbol = String(spec.symbol || '').toUpperCase(), interval = normTf(spec.interval);
  if (!symbol || !interval) throw new Error('Нет символа или таймфрейма');
  const code = String(spec.code || '');
  if (!/^\s*strategy\s*\(/m.test(code)) throw new Error('Проверка работает со strategy(): в скрипте нет strategy(…). Попросите Panda переделать индикатор в стратегию.');
  const wantBars = Math.max(300, Math.min(VAL_MAX_BARS, Number(spec.bars) || 5000));
  let bars = await getBars(symbol, interval, wantBars, true, VAL_MAX_BARS).catch(e => { if (spec.deep === false || !archiveInstrument(symbol)) throw e; return []; });
  // the broker keeps only weeks of intraday history → years from the public quote archive (forex, metals, indices)
  if ((bars.src || sourceFor(symbol)) !== 'binance' && bars.length < wantBars * 0.9 && spec.deep !== false) {
    try { const deep = await deepBars(symbol, interval, wantBars, bars, spec.onStatus); if (deep) bars = deep; }
    catch (e) { console.log(`history: ${e.message}`); spec.deepError = e.message; }
  }
  const src = bars.src || sourceFor(symbol);
  if (bars.length < 300) throw new Error(`Мало истории: ${bars.length} баров${spec.deepError ? ` (архив котировок: ${spec.deepError})` : ''}`);
  const cells = [], base = spec.baseInputs && typeof spec.baseInputs === 'object' ? spec.baseInputs : {};
  const dims = spec.axes.map(a => a.values.length);
  let capital = 0, title = '';
  for (let i = 0; i < job.total; i++) {
    if (job.cancel) { job.state = 'cancelled'; job.onProgress && job.onProgress(job); return; }
    let r = i; const v = new Array(dims.length), inputs = {};
    for (let k = dims.length - 1; k >= 0; k--) { v[k] = r % dims[k]; r = Math.floor(r / dims[k]); }
    spec.axes.forEach((a, k) => { inputs[a.key] = a.values[v[k]]; });
    try {
      const res = await runPine({ code, symbol, interval, inputs: { ...base, ...inputs }, barsIn: bars });
      if (!res.strategy) throw new Error('скрипт не вернул сделок strategy()');
      capital = capital || res.strategy.initial_capital || 0; title = title || res.title;
      cells.push({ inputs, trades: res.strategy.closedtrades.filter(t => t.exit_time).map(t => ({ et: t.entry_time, xt: t.exit_time, size: t.size, ep: t.entry_price, xp: t.exit_price, profit: t.profit })) });
    } catch (e) { cells.push({ inputs, trades: [], error: String(e.message || e).slice(0, 200) }); }
    job.done = i + 1;
    if (job.onProgress && (i % 3 === 0 || i === job.total - 1)) job.onProgress(job);
  }
  if (cells.every(c => c.error)) throw new Error(`Скрипт падает на всех наборах: ${cells[0].error}`);
  const costs = buildCosts(bars, spec.costs || {});
  const days = [...new Set(bars.map(b => Math.floor(b.openTime / 86400000)))];
  const all = loadTrials(), key = trialsKey(code), prev = all[key] || { trials: 0, runs: [] };
  // inside a research session the deflation counts every idea tested so far + this strategy's own earlier runs outside the session
  const rs = spec.research ? rsLoad(spec.research) : null;
  const before = (rs ? rs.trials + Math.max(0, trialsOf(all, key) - (rs.byTitle[key] || 0)) : trialsOf(all, key)) + Math.max(0, Number(spec.trialsExtra) || 0); // an auto-search adds every attempt it made
  const report = buildReport({ axes: spec.axes, cells, costs, trialsBefore: before, minTrades: 10, regimeOf: regimeIndex(bars), byRegime,
    bars: { from: Math.floor(bars[0].openTime / 1000), to: Math.floor(bars[bars.length - 1].closeTime / 1000), days, ann: annFor(src), capital: capital || 10000, count: bars.length } });
  report.meta = { title: title || pineTitle(code), symbol, interval, src, dataNote: bars.note || '', broker: src === 'mt5' ? (MT5.info?.server || '') : src === 'archive' ? 'архив Dukascopy' : src, baseInputs: base, prevTrials: before, barsRequested: wantBars, ms: Date.now() - job.startedAt, at: new Date().toISOString() };
  prev.trials += job.total; prev.runs = [...(prev.runs || []), { at: report.meta.at, symbol, interval, cells: job.total, verdict: report.verdict.code }].slice(-50);
  all[key] = prev; try { fs.writeFileSync(VAL_TRIALS_FILE, JSON.stringify(all, null, 1)); } catch { /* read-only — counter stays in memory for this run */ }
  job.report = report;
  if (rs && spec.idea) rsRecord(rs, rsSafe(spec.idea), { ...job, report }, key);
  job.state = 'done'; job.onProgress && job.onProgress(job);
}
// ───────────────────────── AUTO-SEARCH: Panda writes strategies for hours, the app scores them; held-out data opened ≤ HOLD_MAX times ─────────────────────────
const SEARCH_DIR = path.join(DATA_DIR, 'search');
const SR = { map: new Map(), running: new Set(), turnSid: new Map() };
const srSafe = x => String(x || '').replace(/[^a-z0-9]/gi, '').slice(0, 24);
const srDir = id => path.join(SEARCH_DIR, srSafe(id));
function srSave(S) {
  try { fs.mkdirSync(srDir(S.id), { recursive: true }); const { _bars, _dev, _costs, _ctx, _queue, _regOf, ...rest } = S; fs.writeFileSync(path.join(srDir(S.id), 'search.json'), JSON.stringify(rest)); } catch (e) { console.log(`search: save ${e.message}`); }
}
function srLoad(id) {
  id = srSafe(id); if (SR.map.has(id)) return SR.map.get(id);
  try { const S = JSON.parse(fs.readFileSync(path.join(srDir(id), 'search.json'), 'utf8')); if (S.state === 'running' || S.state === 'starting') S.state = 'paused'; SR.map.set(id, S); return S; } catch { return null; }
}
function srList() {
  let ids = []; try { ids = fs.readdirSync(SEARCH_DIR); } catch { /* none yet */ }
  return ids.map(srLoad).filter(Boolean).sort((a, b) => b.created - a.created);
}
const srElapsed = S => (S.elapsedMs || 0) + (S.state === 'running' && S.runStart ? Date.now() - S.runStart : 0);
function srView(S, full = false) {
  const A = S.attempts || [], cnt = st => A.filter(a => a.stage === st).length;
  const funnel = { attempts: A.length, errors: cnt('error'), devFail: cnt('dev-fail'), devPass: A.filter(a => a.devPass).length, repaint: cnt('repaint'), holdFail: cnt('hold-fail'), holdSpent: cnt('hold-spent'), holdPass: A.filter(a => a.holdPass).length, passed: A.filter(a => a.passed).length };
  const failBy = {}; for (const a of A) if (a.stage === 'dev-fail' && a.failKey) failBy[a.failKey] = (failBy[a.failKey] || 0) + 1;
  const v = { id: S.id, task: S.task, preset: S.preset || 'normal', base: S.base ? { kind: S.base.kind, name: S.base.name, isStrategy: S.base.isStrategy } : null, trials: S.trials || 0, symbol: S.symbol, interval: S.interval, direction: S.direction, style: S.style, model: S.model, limits: S.limits, criteria: S.criteria, holdCriteria: S.holdCriteria,
    state: S.state, note: S.note || '', stopReason: S.stopReason || '', created: S.created, elapsedMs: srElapsed(S), holdLooks: S.holdLooks, holdMax: HOLD_MAX, devShare: S.devShare, bars: S.bars, broker: S.broker, costsNote: S.costsNote,
    funnel, failBy, turns: S.turns || 0, feed: (S.feed || []).slice(-12) };
  v.attempts = A.map(a => ({ n: a.n, title: a.title, logic: a.logic, inputs: a.inputs, cellsN: a.cells ? a.cells.length : 1, stage: a.stage, fail: a.fail, holdTwin: a.holdTwin, score: a.score, dev: a.dev, hold: a.hold, regDev: a.regDev, regHold: a.regHold, devPass: a.devPass, holdPass: a.holdPass, passed: a.passed, validation: a.validation, error: a.error, at: a.at,
    ...(full || a.holdPass ? { eqDev: a.eqDev, eqHold: a.eqHold, gates: a.gates, holdGates: a.holdGates } : {}) }));
  return v;
}
function srFeed(S, text) { (S.feed ||= []).push({ t: Date.now(), text: String(text).slice(0, 300) }); if (S.feed.length > 60) S.feed = S.feed.slice(-60); }
const srDown = (eq, n = 160) => { if (eq.length <= n) return eq; const out = []; for (let i = 0; i < n; i++) out.push(eq[Math.round(i * (eq.length - 1) / (n - 1))]); return out; };
const r2 = (v, d = 2) => (Number.isFinite(v) ? +(+v).toFixed(d) : null);
const srRound = m => ({ n: m.n, net: +(+m.net).toFixed(2), pf: Number.isFinite(m.pf) ? +m.pf.toFixed(3) : (m.pf === Infinity ? 'inf' : null), ddPct: r2(m.ddPct), sharpe: r2(m.sharpe, 3), win: Number.isFinite(m.win) ? +(m.win * 100).toFixed(1) : null, years: +(+m.years).toFixed(2),
  avgWin: r2(m.avgWin), avgLoss: r2(m.avgLoss), payoff: m.payoff === Infinity ? 'inf' : r2(m.payoff), expectancy: r2(m.expectancy, 3), expR: r2(m.expR, 3), worst: r2(m.worst) });
// a permission-rule path: //abs/path (POSIX), //c/Users/... on Windows (Claude Code normalises drive paths that way)
const denyPath = d => { const p = path.resolve(d).replace(/\\/g, '/'); const m = p.match(/^([A-Za-z]):\/(.*)$/); return m ? `//${m[1].toLowerCase()}/${m[2]}` : `/${p}`; };
// a trade set's fingerprint: entry/exit times and prices to the cent, side and size
const tradePrint = ts => crypto.createHash('sha1').update(ts.map(t => `${t.et}|${t.xt}|${(+t.ep).toFixed(2)}|${(+t.xp).toFixed(2)}|${t.size}`).join(';')).digest('hex').slice(0, 16);
const tradesOf = res => res.strategy.closedtrades.filter(t => t.exit_time).map(t => ({ et: t.entry_time, xt: t.exit_time, size: t.size, ep: t.entry_price, xp: t.exit_price, profit: t.profit }));

// bars, the 70/30 split and the costs — once per run (and again after a restart: the split stays at the stored date)
async function srPrepare(S) {
  if (S._bars) return;
  const d = await validationDefaults(S.symbol, S.interval);
  const want = Math.min(d.maxBars, S.wantBars || 20000);
  let bars = await getBars(S.symbol, S.interval, want, true, VAL_MAX_BARS).catch(() => []);
  if ((bars.src || sourceFor(S.symbol)) !== 'binance' && bars.length < want * 0.9 && archiveInstrument((MT5.symbols.get(S.symbol) || {}).name || S.symbol)) {
    try { srFeed(S, 'Загружаю длинную историю из архива котировок…'); const deep = await deepBars(S.symbol, S.interval, want, bars, null); if (deep) bars = deep; } catch (e) { srFeed(S, `архив котировок: ${e.message}`); }
  }
  if (bars.length < 1000) throw new Error(`Мало истории для автопоиска: ${bars.length} баров (нужно ≥ 1000)`);
  const src = bars.src || sourceFor(S.symbol);
  if (!S.bars) {
    const sp = splitBars(bars, S.devShare);
    S.bars = { ...sp, devBars: sp.cut, holdBars: bars.length - sp.cut, src };
  }
  S._bars = bars.filter(b => b.openTime / 1000 < S.bars.holdTo);
  S._dev = S._bars.filter(b => b.openTime / 1000 < S.bars.holdFrom);
  S._regOf = regimeIndex(S._bars); // labels use only bars before each entry, so one index over all bars serves both parts
  S._costs = buildCosts(S._bars, d.suggest);
  S.costsNote = `${S._costs.source}${S._costs.slip ? `, проскальзывание ${S._costs.slip}` : ''}${S._costs.commPct ? `, комиссия ${S._costs.commPct}%` : ''}`;
  S.broker = src === 'mt5' ? (MT5.info?.server || 'MT5') : src === 'archive' ? 'архив котировок' : src;
  S._ctx = { days: [...new Set(S._bars.map(b => Math.floor(b.openTime / 86400000)))], ann: annFor(src) };
}

async function srAttempt(S, st, code, logic, grid) {
  const n = S.attempts.length + 1, title = pineTitle(code) || `A${n}`;
  const a = { n, at: Date.now(), title, logic: String(logic || '').slice(0, 240), family: familyOf(title, logic), stage: 'running', score: 0 };
  try { fs.mkdirSync(srDir(S.id), { recursive: true }); fs.writeFileSync(path.join(srDir(S.id), `A${n}.pine`), code, 'utf8'); } catch { /* keep going */ }
  S.attempts.push(a);
  try {
    // grid: input titles / variable names → the script's input ids; ≤ GRID_MAX sets, every set is a trial
    let cells = [{}];
    if (grid && Object.keys(grid).length) {
      let meta = []; try { meta = new Indicator(code).getInputsMeta(); } catch (e) { throw new Error(`compile: ${e.message}`); }
      const g = {};
      for (const [k, vs] of Object.entries(grid)) {
        const m = meta.find(x => x.varId === k || x.title === k || x.name === k);
        if (!m) throw new Error(`grid: no input "${k}". Inputs: ${meta.map(x => x.title || x.name).join('; ')}`);
        g[m.title || m.name || k] = { id: m.varId || m.id || m.title, values: (Array.isArray(vs) ? vs : [vs]).map(v => (m.type === 'int' ? Math.round(Number(v)) : v)) };
      }
      cells = gridCells(Object.fromEntries(Object.entries(g).map(([k, x]) => [k, x.values])));
      if (cells.length > GRID_MAX) throw new Error(`grid: ${cells.length} sets, the limit is ${GRID_MAX}`);
      a.grid = Object.fromEntries(Object.entries(g).map(([k, x]) => [k, x.values])); a.gridIds = Object.fromEntries(Object.entries(g).map(([k, x]) => [k, x.id]));
    }
    const runs = [];
    for (const cell of cells) {
      const inputs = {}; for (const [k, v] of Object.entries(cell)) inputs[a.gridIds[k]] = v;
      S.trials = (S.trials || 0) + 1;
      try {
        const res = await runPine({ code, symbol: S.symbol, interval: S.interval, barsIn: S._dev, inputs });
        if (!res.strategy) throw new Error('скрипт не вернул сделок strategy()');
        const capital = res.strategy.initial_capital || 10000, trades = tradesOf(res);
        const wrongDir = S.direction === 'long' ? trades.some(t => t.size < 0) : S.direction === 'short' ? trades.some(t => t.size > 0) : false;
        const ev = evaluate(trades, { from: S.bars.devFrom, to: S.bars.holdFrom, costs: S._costs, days: S._ctx.days, ann: S._ctx.ann, capital });
        const gs = gates(ev.val, S.criteria);
        if (S.guards) gs.unshift(...guardFails(ev.trades, S._dev));
        if (wrongDir) gs.unshift({ k: 'dir', ok: false, v: null, need: null, text: `направление: есть сделки ${S.direction === 'long' ? 'в шорт' : 'в лонг'}` });
        runs.push({ cell, inputs, capital, m: ev.m, eq: ev.eq, trades: ev.trades, gates: gs, score: closeness(gs.filter(g => g.k in CRITERIA)) - (gs.some(g => !g.ok && !(g.k in CRITERIA)) ? 50 : 0), pass: gs.every(g => g.ok) });
      } catch (e) { runs.push({ cell, inputs, error: String(e.message || e).slice(0, 200), score: -1, pass: false }); }
    }
    const ok = runs.filter(r => !r.error);
    if (!ok.length) throw new Error(runs[0].error);
    const best = [...ok].sort((x, y) => (y.pass - x.pass) || (y.score - x.score))[0];
    a.inputs = best.cell; a.runInputs = best.inputs; a.capital = best.capital;
    a.dev = srRound(best.m); a.gates = best.gates; a.score = Math.max(0, best.score); a.eqDev = srDown(best.eq);
    a.regDev = byRegime(best.trades, S._regOf);
    if (cells.length > 1) a.cells = runs.map(r => ({ inputs: r.cell, score: r.score, pass: r.pass, fail: r.error ? 'ошибка' : (firstFail(r.gates) || {}).text || '', win: r.m ? r2(r.m.win * 100, 1) : null, pf: r.m && Number.isFinite(r.m.pf) ? r2(r.m.pf, 2) : null, n: r.m ? r.m.n : 0 }));
    const f = firstFail(a.gates);
    if (f) { a.stage = 'dev-fail'; a.fail = f.text; a.failKey = f.k; }
    else { a.stage = 'dev-pass'; a.devPass = true; S._queue = (S._queue || Promise.resolve()).then(() => srFinalist(S, a, code)).catch(e => { a.stage = 'error'; a.error = e.message; srSave(S); }); }
  } catch (e) { a.stage = 'error'; a.error = String(e.message || e).slice(0, 300); }
  srFeed(S, `#${n} ${title}${a.cells ? ` (${a.cells.length} наборов)` : ''}: ${a.error ? 'ошибка — ' + a.error : a.fail ? 'не прошла — ' + a.fail : 'прошла критерии на данных разработки → проверка на отложенных'}`);
  srSave(S);
  const G = (a.gates || []).map(g => `${g.ok ? '✓' : '✗'} ${g.text}`).join('; ');
  const cellsTxt = a.cells ? `\nGrid ${a.cells.length} sets (each a trial): ` + a.cells.map(c => `${JSON.stringify(c.inputs)} → ${c.pass ? 'PASS' : c.fail} [win ${c.win}%, PF ${c.pf}, ${c.n} tr]`).join(' | ') : '';
  return a.error ? `#${n} ${title}: ERROR ${a.error}`
    : `#${n} ${title}${a.cells ? ' best set ' + JSON.stringify(a.inputs) : ''} — development data ${iso(S.bars.devFrom * 1000).slice(0, 10)}…${iso(S.bars.holdFrom * 1000).slice(0, 10)}: ${a.dev.n} trades, win ${a.dev.win}%, avg win ${a.dev.avgWin}, avg loss ${a.dev.avgLoss} (loss/win ${a.dev.payoff}), expectancy ${a.dev.expectancy}/trade, net ${a.dev.net}, PF ${a.dev.pf}, max DD ${a.dev.ddPct}%, Sharpe ${a.dev.sharpe}.\nCriteria: ${G}.${cellsTxt}\n`
      + (a.devPass ? `PASSED every criterion → queued for the repaint check and the held-out check (opening ${S.holdLooks + 1} of ${HOLD_MAX}); you will see pass / fail in the next brief.` : `FAILED: ${a.fail}. Closeness score ${a.score}/100.`)
      + `\nAttempts used: ${S.attempts.length}/${S.limits.attempts}; this turn: ${st.turnAttempts}/${PER_TURN}; trials so far: ${S.trials}.`;
}
const iso = ms => new Date(ms).toISOString().slice(0, 16).replace('T', ' ');

// a candidate that passed on development data: repaint → held-out (pass/fail, ≤ HOLD_MAX openings) → full validation with every attempt counted
async function srFinalist(S, a, code) {
  const wait = async job => { while (job.state === 'running') await new Promise(r => setTimeout(r, 500)); return job; };
  const rj = await wait(startRepaint({ code, symbol: S.symbol, interval: S.interval, check: 120, inputs: a.runInputs || {} }));
  if (rj.state === 'done' && rj.report && ['repaints', 'error'].includes(rj.report.verdict.code)) {
    a.stage = 'repaint'; a.fail = `перерисовка: ${rj.report.verdict.title}`; srFeed(S, `#${a.n}: ${a.fail} — отклонена`); srSave(S); return;
  }
  // the held-out part is scored first and "opened" only if this trade set is new: a copy of an earlier candidate (same trades
  // to the cent) shows nothing new, so it reuses that result and does not spend one of the HOLD_MAX openings
  const res = await runPine({ code, symbol: S.symbol, interval: S.interval, barsIn: S._bars, inputs: a.runInputs || {} });
  const ev = evaluate(tradesOf(res), { from: S.bars.holdFrom, to: S.bars.holdTo, entryFrom: S.bars.holdFrom, costs: S._costs, days: S._ctx.days, ann: S._ctx.ann, capital: res.strategy.initial_capital || 10000 });
  const fp = tradePrint(ev.trades); S.holdPrints = S.holdPrints || {};
  const twin = S.holdPrints[fp] && S.attempts.find(x => x.n === S.holdPrints[fp] && x.hold);
  if (twin) {
    a.hold = twin.hold; a.holdGates = twin.holdGates; a.eqHold = twin.eqHold; a.regHold = twin.regHold; a.holdLook = twin.holdLook; a.holdTwin = twin.n;
    srFeed(S, `#${a.n}: на отложенных те же сделки, что у #${twin.n} — результат повторён, открытие не тратится`);
  } else {
    if (S.holdLooks >= HOLD_MAX) { a.stage = 'hold-spent'; a.fail = 'отложенные данные израсходованы'; srFeed(S, `#${a.n}: прошла критерии, но отложенные данные уже открывались ${HOLD_MAX} раз`); srSave(S); return; }
    S.holdLooks++; a.holdLook = S.holdLooks; S.holdPrints[fp] = a.n;
    a.regHold = byRegime(ev.trades, S._regOf);
    a.hold = srRound(ev.m); a.holdGates = gates(ev.val, S.holdCriteria); if (S.guards) a.holdGates.unshift(...guardFails(ev.trades, S._bars)); a.eqHold = srDown(ev.eq);
  }
  const f = firstFail(a.holdGates);
  if (f) { a.stage = 'hold-fail'; a.fail = `отложенные${a.holdTwin ? ` (как #${a.holdTwin})` : ''}: ${f.text}`; srFeed(S, `#${a.n}: не выдержала отложенные данные (${f.text})`); srSave(S); return; }
  a.stage = 'hold-pass'; a.holdPass = true; srFeed(S, `#${a.n}: выдержала отложенные данные → полная проверка (регион, walk-forward, CPCV, Монте-Карло)`); srSave(S);
  // full validation: a small grid around the defaults (±20% of the first two numeric inputs), every attempt of this search in the deflation
  let meta = []; try { meta = new Indicator(code).getInputsMeta(); } catch { /* compiled above */ }
  const num = meta.filter(m => (m.type === 'int' || m.type === 'float') && Number.isFinite(Number(m.defval))).slice(0, 2);
  const ri = a.runInputs || {};
  const axes = num.length ? num.map(m => { const id = m.varId || m.id || m.title, v = Number(id in ri ? ri[id] : m.defval), vs = [v * 0.8, v, v * 1.2].map(x => (m.type === 'int' ? Math.max(1, Math.round(x)) : +x.toPrecision(4))); return { key: m.varId || m.id || m.title, label: m.title || m.name, values: [...new Set(vs)] }; })
    : [{ key: (meta[0] && (meta[0].varId || meta[0].id || meta[0].title)) || 'x', label: 'по умолчанию', values: [meta[0] ? meta[0].defval : 0] }];
  try {
    const vj = await wait(startValidation({ code, symbol: S.symbol, interval: S.interval, bars: S._bars.length, axes, baseInputs: ri, costs: { spread: null, slip: S._costs.slip, commPct: S._costs.commPct }, trialsExtra: S.trials || S.attempts.length }));
    if (vj.state !== 'done') throw new Error(vj.error || vj.state);
    const r = vj.report; try { fs.writeFileSync(path.join(srDir(S.id), `A${a.n}.report.json`), JSON.stringify(r)); } catch { /* keep in memory */ }
    a.validation = { verdict: r.verdict, regionMean: r.region ? r.region.mean : null, regionSE: r.region ? r.region.se : null, dsr: r.dsr ? r.dsr.deflated : null, trials: r.trials, cpcv: r.cpcv ? { median: r.cpcv.pathMedian, pbo: r.cpcv.pbo } : null };
    a.stage = 'validated'; a.passed = ['forward', 'check'].includes(r.verdict.code);
    srFeed(S, `#${a.n}: полная проверка — ${r.verdict.title} (испытаний с учётом автопоиска: ${r.trials})`);
    if (a.passed && S.stopOnPass && S.state === 'running') { S.state = 'stopping'; S.stopReason = 'passed'; srKillTurn(S); }
  } catch (e) { a.stage = 'error'; a.error = `полная проверка: ${e.message}`; }
  srSave(S);
}
function srKillTurn(S) { const sid = SR.turnSid.get(S.id), st = sid && live.get(sid); try { st && st.child && st.child.kill(); } catch { /* gone */ } }
function srBudgetLeft(S) {
  if (S.attempts.length >= S.limits.attempts) return 'attempts';
  if (srElapsed(S) >= S.limits.minutes * 60000) return 'time';
  return null;
}
async function srNotify(S) {
  const v = srView(S), best = S.attempts.filter(a => a.passed);
  const why = { passed: 'найдена стратегия', attempts: 'исчерпан лимит попыток', time: 'исчерпано время', user: 'остановлен', idle: 'Panda перестала присылать попытки', error: 'ошибка', limit: 'упёрлись в лимит подписки Claude' }[S.stopReason] || S.stopReason;
  const text = `🔎 <b>Автопоиск ${htmlEsc(S.symbol)} ${htmlEsc(S.interval)}</b>: ${htmlEsc(why)}\nПопыток ${v.funnel.attempts}, прошли разработку ${v.funnel.devPass}, выдержали отложенные ${v.funnel.holdPass}, полная проверка ✓ ${v.funnel.passed}.`
    + (best.length ? `\n${best.slice(0, 3).map(a => `• #${a.n} ${htmlEsc(a.title)} — ${htmlEsc(a.validation.verdict.title)}`).join('\n')}` : '') + '\n<i>Pandich Lab</i>';
  if (S.telegram !== false && tg().token && tg().chatId) { try { await tgSend(text); } catch (e) { console.log(`search: telegram ${e.message}`); } }
}
async function srLoop(S) {
  if (SR.running.has(S.id)) return; SR.running.add(S.id);
  S.state = 'running'; S.runStart = Date.now(); S.note = ''; S.stopReason = ''; srSave(S);
  let errs = 0, idle = 0;
  try {
    await srPrepare(S);
    srFeed(S, `Данные: ${S.bars.total} баров, разработка ${S.bars.devBars}, отложено ${S.bars.holdBars}. Издержки: ${S.costsNote}.`);
    while (S.state === 'running') {
      const out = srBudgetLeft(S); if (out) { S.stopReason = out; break; }
      if (S.base && S.base.file) { try { fs.copyFileSync(path.join(srDir(S.id), 'base.pine'), path.join(HOME, 'agent', S.base.file)); } catch (e) { srFeed(S, `основа: ${e.message}`); } }
      const sid = `search-${S.id}-${(S.turns = (S.turns || 0) + 1)}`;
      const st = { search: S.id, turnAttempts: 0, ccSession: null };
      live.set(sid, st); SR.turnSid.set(S.id, sid);
      const keepActive = lastActiveSid; let failed = null;
      try {
        await agentTurnClaudeCode({ sessionId: sid, text: brief(S), mode: 'autosearch', model: S.model, symbol: S.symbol, interval: S.interval, limit: 300 },
          ev => { if (ev.type === 'text' && ev.text) srFeed(S, `Panda: ${ev.text.trim().split('\n')[0]}`); });
      } catch (e) { failed = e; }
      finally { live.delete(sid); SR.turnSid.delete(S.id); lastActiveSid = keepActive; }
      if (S.state !== 'running') break;
      if (failed) {
        const m = failed.message || String(failed);
        if (/usage limit|rate limit|limit reached|quota|5-hour|weekly limit|credit/i.test(m)) { S.state = 'limit'; S.stopReason = 'limit'; S.note = `Лимит подписки Claude: ${m.slice(0, 200)}. Нажмите «Продолжить», когда лимит обновится.`; break; }
        srFeed(S, `ошибка хода: ${m.slice(0, 200)}`);
        if (++errs >= 3) { S.state = 'error'; S.stopReason = 'error'; S.note = m.slice(0, 300); break; }
        continue;
      }
      errs = 0;
      if (!st.turnAttempts) { if (++idle >= 3) { S.stopReason = 'idle'; break; } } else idle = 0;
      srSave(S);
    }
    if (S._queue) { srFeed(S, 'Жду проверку последних кандидатов…'); await S._queue; }
  } catch (e) { S.state = 'error'; S.stopReason = 'error'; S.note = String(e.message || e).slice(0, 300); }
  finally {
    S.elapsedMs = (S.elapsedMs || 0) + (Date.now() - S.runStart); S.runStart = 0;
    if (S.state === 'running' || S.state === 'stopping') S.state = S.stopReason === 'user' ? 'stopped' : 'done';
    SR.running.delete(S.id); srSave(S);
    srNotify(S).catch(() => {});
    console.log(`search ${S.id}: ${S.state} (${S.stopReason || ''}), ${S.attempts.length} attempts, held-out openings ${S.holdLooks}`);
  }
}
function srStart(b) {
  const symbol = String(b.symbol || '').toUpperCase(), interval = normTf(b.interval);
  if (!symbol || !interval) throw new Error('Нет символа или таймфрейма');
  const task = String(b.task || '').trim().slice(0, 600); if (!task) throw new Error('Опишите, что искать');
  const minutes = Math.max(5, Math.min(8 * 60, Number(b.minutes) || 120)), attempts = Math.max(3, Math.min(300, Number(b.attempts) || 60));
  const preset = PRESETS[b.preset] ? b.preset : 'normal';
  // the plan sends every criterion (off = ''); a criterion it leaves out is off — the preset's own list when none is given
  let criteria = normCriteria(b.criteria && typeof b.criteria === 'object' ? b.criteria : PRESETS[preset].criteria, false);
  if (preset === 'winrate') for (const k of PRESETS.winrate.locked) if (!(k in criteria)) criteria[k] = PRESETS.winrate.criteria[k]; // these stay on
  let base = null;
  if (b.base && (b.base.code || b.base.kind === 'idea')) {
    const code = String(b.base.code || '').slice(0, 200000);
    base = { kind: ['script', 'file', 'idea'].includes(b.base.kind) ? b.base.kind : 'file', name: String(b.base.name || 'base').slice(0, 80), isStrategy: /^\s*strategy\s*\(/m.test(code), hasCode: !!code };
    if (code) { if (!/^\s*(indicator|strategy|study)\s*\(/m.test(code)) throw new Error('Основа: это не Pine-скрипт (нет indicator() / strategy())'); base._code = code; }
  }
  const S = { id: 's' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), created: Date.now(), task, symbol, interval,
    direction: ['long', 'short'].includes(b.direction) ? b.direction : 'both', style: String(b.style || '').slice(0, 80),
    model: CFG.models.includes(b.model) ? b.model : (CFG.models.includes('sonnet') ? 'sonnet' : CFG.defaultModel),
    limits: { minutes, attempts }, criteria, holdCriteria: holdCriteria(criteria, DEV_SHARE), preset, guards: preset === 'winrate', devShare: DEV_SHARE, stopOnPass: b.stopOnPass !== false, telegram: b.telegram !== false,
    wantBars: Math.max(2000, Math.min(VAL_MAX_BARS, Number(b.bars) || 20000)),
    state: 'starting', attempts: [], trials: 0, holdLooks: 0, turns: 0, elapsedMs: 0, feed: [] };
  if (base) {
    S.base = { kind: base.kind, name: base.name, isStrategy: base.isStrategy, file: base.hasCode ? `work/base_${S.id}.pine` : null, code: base.hasCode };
    if (base._code) { fs.mkdirSync(srDir(S.id), { recursive: true }); fs.writeFileSync(path.join(srDir(S.id), 'base.pine'), base._code, 'utf8'); }
  }
  SR.map.set(S.id, S); srSave(S);
  srLoop(S).catch(e => console.log(`search: ${e.message}`));
  return S;
}

// ───────── LONG HISTORY: forex / metals / indices from the public quote archive when the broker keeps too little ─────────
const HIST_DIR = path.join(DATA_DIR, 'history');
const HJOBS = new Map();
// brokerBars: what MT5 gave (for the price-scale check and the broker's median spread); returns null when the archive can't do better
async function deepBars(symbol, interval, want, brokerBars, onStatus, budgetMs = 240000) {
  const real = (MT5.symbols.get(String(symbol).toUpperCase()) || {}).name || symbol, ai = archiveInstrument(real);
  if (!ai || isSecTf(interval)) return null; // the archive has minute candles: no seconds
  const have = brokerBars ? brokerBars.length : 0;
  const ref = have ? brokerBars[have - 1].close : NaN;
  const bars = await archiveBars({ ...ai, tfSec: INTERVALS[interval] || 60, want, cacheDir: HIST_DIR, ref, budgetMs,
    onProgress: (d, t) => onStatus && (d % 5 === 0 || d === t) && onStatus(`Загружаю длинную историю ${ai.inst} из архива котировок: ${d}/${t}…`) });
  if (bars.length <= have || bars.length < 300) return null;
  const med = have ? medianOf(brokerBars.filter(b => b.spread > 0).map(b => b.spread)) : NaN;
  if (Number.isFinite(med)) for (const b of bars) b.spread = med;
  bars.src = 'archive';
  bars.note = `котировки: архив Dukascopy (${ai.inst}, bid), ${Number.isFinite(med) ? 'спред — медиана брокера' : 'спред — оценка'}; у брокера было ${have} баров`;
  console.log(`history: ${symbol} ${interval} → archive ${ai.inst}, ${bars.length} bars (broker ${have})`);
  return bars;
}

// ───────── PORTABILITY: the same frozen script on other markets / timeframes ─────────
// No parameter is tuned here: every row is an out-of-sample run of the parameters chosen elsewhere ("works on all markets" — does it?).
const XJOBS = new Map(); let xjobSeq = 0;
const XC_MARKETS = ['EURUSD', 'XAUUSD', 'NAS100', 'BTCUSDT'], XC_TFS = ['5m', '15m', '1h'], XC_MAX = 16;
const XC_ENOUGH = 10000, XC_ARCHIVE_MS = 4 * 60000, XC_CELL_MS = 90000; // broker bars that are enough for a row; archive time per job / per row
async function resolveMarket(q) {
  const s = String(q || '').toUpperCase().trim(); if (!s) return null;
  if (CFG.mock) return { symbol: s, src: 'mock' };
  if (MT5.ready && MT5.symbols.has(s)) return { symbol: s, src: 'mt5' };
  if (CRYPTO_RE.test(s)) return { symbol: s, src: 'binance' };
  if (!MT5.ready && !(await startMT5())) return archiveInstrument(s) ? { symbol: s, src: 'archive' } : null;
  const found = await mt5Find(s, 30); if (!found.length) return archiveInstrument(s) ? { symbol: s, src: 'archive' } : null;
  const terms = symTerms(s);
  const score = f => {
    const fn = symNorm(f.name); let best = 99;
    terms.forEach((t, i) => {
      if (fn === t) best = Math.min(best, i * 10);
      else if (t.length >= 3 && (fn.startsWith(t) || fn.endsWith(t)) && fn.length - t.length <= 4) best = Math.min(best, i * 10 + 1 + fn.length - t.length);
    });
    return best;
  };
  const pick = found.map(f => ({ f, sc: score(f) })).filter(x => x.sc < 99).sort((a, b) => a.sc - b.sc)[0];
  if (!pick) return archiveInstrument(s) ? { symbol: s, src: 'archive' } : null;
  const real = pick.f.name, key = real.toUpperCase();
  if (!MT5.symbols.has(key)) MT5.symbols.set(key, { name: real, desc: pick.f.desc, digits: pick.f.digits, path: pick.f.path || '' });
  return { symbol: key, src: 'mt5', name: real };
}
function startCrosscheck(spec, onProgress) {
  const code = String(spec.code || '');
  if (!/^\s*strategy\s*\(/m.test(code)) throw new Error('Проверка переносимости работает со strategy(): в скрипте нет strategy(…)');
  const markets = [...new Set((Array.isArray(spec.markets) && spec.markets.length ? spec.markets : XC_MARKETS).map(x => String(x).toUpperCase().trim()).filter(Boolean))].slice(0, 8);
  const tfs = [...new Set((Array.isArray(spec.tfs) && spec.tfs.length ? spec.tfs : XC_TFS).map(normTf).filter(Boolean))].slice(0, 4);
  if (!markets.length || !tfs.length) throw new Error('Нет рынков или таймфреймов');
  if (markets.length * tfs.length > XC_MAX) throw new Error(`Слишком много комбинаций: ${markets.length * tfs.length} (максимум ${XC_MAX})`);
  const id = 'x' + (++xjobSeq) + Date.now().toString(36);
  const job = { id, state: 'running', done: 0, total: markets.length * tfs.length, rows: [], error: null, report: null, onProgress, startedAt: Date.now() };
  XJOBS.set(id, job); for (const k of [...XJOBS.keys()].slice(0, -6)) XJOBS.delete(k);
  const inputs = spec.inputs && typeof spec.inputs === 'object' ? spec.inputs : {};
  runCrosscheck(job, { code, inputs, markets, tfs, bars: spec.bars, onStatus: spec.onStatus }).catch(e => { job.state = 'error'; job.error = e.message || String(e); job.onProgress && job.onProgress(job); });
  return job;
}
async function runCrosscheck(job, sp) {
  const want = Math.max(1000, Math.min(VAL_MAX_BARS, Number(sp.bars) || VAL_MAX_BARS));
  const archiveDeadline = Date.now() + XC_ARCHIVE_MS;
  let title = '';
  for (const m of sp.markets) {
    const r = await resolveMarket(m).catch(() => null);
    for (const tf of sp.tfs) {
      const row = { market: m, symbol: r ? (r.name || r.symbol) : null, interval: tf, src: r ? r.src : null };
      try {
        if (!r) throw new Error('нет у брокера (и это не крипта с Binance)');
        let bars = r.src === 'archive' ? [] : closedBars(await getBars(r.symbol, tf, want, true, VAL_MAX_BARS), tf);
        // the archive is slow (minutes per symbol/TF, throttled for some IPs): a portability row only needs enough trades,
        // so the broker's history is used as is once it has XC_ENOUGH bars, and all archive downloads of one job share XC_ARCHIVE_MS
        const left = archiveDeadline - Date.now();
        if (r.src !== 'binance' && r.src !== 'mock' && bars.length < want * 0.9 && (bars.length < XC_ENOUGH || r.src === 'archive')) {
          if (left > 15000) {
            try { const deep = await deepBars(r.symbol, tf, want, bars, sp.onStatus, Math.min(left, XC_CELL_MS)); if (deep) { bars = deep; row.src = 'archive'; row.note = deep.note; } }
            catch (e) { row.deepError = e.message; }
          } else row.deepError = 'archive skipped: the time limit of this check is used up';
        }
        if (bars.length < 300) throw new Error(`мало истории: ${bars.length} баров${row.deepError ? ` (архив: ${row.deepError})` : ''}`);
        const res = await runPine({ code: sp.code, symbol: r.symbol, interval: tf, inputs: sp.inputs, barsIn: bars });
        if (!res.strategy) throw new Error('скрипт не вернул сделок strategy()');
        title = title || res.title;
        const src = bars.src || sourceFor(r.symbol), costs = withSpreadAt(fwCosts(bars, src, null), bars);
        const raw = res.strategy.closedtrades.filter(t => t.exit_time).map(toVT), k = pnlScale(raw);
        const trades = raw.map(t => ({ ...t, net: t.profit - tradeCost(t, costs, k) })).sort((a, b) => a.xt - b.xt);
        const from = Math.floor(bars[0].openTime / 1000), to = Math.floor(bars[bars.length - 1].closeTime / 1000) + 1;
        const days = [...new Set(bars.map(b => Math.floor(b.openTime / 86400000)))];
        const cap = res.strategy.initial_capital || 10000;
        const M = valMetrics(trades, from, to, { days, ann: annFor(src), capital: cap });
        const gp = raw.filter(t => t.profit > 0).reduce((a, t) => a + t.profit, 0), gl = -raw.filter(t => t.profit < 0).reduce((a, t) => a + t.profit, 0);
        Object.assign(row, { bars: bars.length, from, to, years: M.years, n: M.n, win: M.win, pf: M.pf, pfGross: gl > 0 ? gp / gl : null, netPct: M.net / cap * 100, ddPct: M.ddPct, sharpe: M.sharpe, se: M.se, costs: costs.source });
        // per-trade t (daily-Sharpe SE is huge on a few months of bars and would call PF 0.4 "around zero")
        const nets = trades.map(t => t.net), mu = nets.reduce((a, x) => a + x, 0) / (nets.length || 1);
        const sdv = Math.sqrt(nets.reduce((a, x) => a + (x - mu) ** 2, 0) / Math.max(1, nets.length - 1));
        row.t = nets.length > 1 && sdv > 0 ? mu / sdv * Math.sqrt(nets.length) : null;
        row.status = M.n < 30 ? 'few' : row.t > 1 ? 'plus' : row.t < -1 ? 'minus' : 'zero';
      } catch (e) { row.error = String(e.message || e).slice(0, 200); row.status = 'error'; }
      job.rows.push(row); job.done++; job.onProgress && job.onProgress(job);
    }
  }
  const ok = job.rows.filter(r => ['plus', 'zero', 'minus'].includes(r.status)), plus = ok.filter(r => r.status === 'plus').length, minus = ok.filter(r => r.status === 'minus').length;
  const verdict = !ok.length ? { code: 'na', title: 'НЕ ОЦЕНИВАЕТСЯ', text: 'Ни на одном рынке не набралось 30 сделок или не нашлось данных.' }
    : plus >= Math.ceil(ok.length * 0.6) && !minus ? { code: 'yes', title: 'ПЕРЕНОСИТСЯ', text: `В плюсе ${plus} из ${ok.length} рынков/ТФ с теми же параметрами.` }
    : !plus ? { code: 'no', title: 'НЕ ПЕРЕНОСИТСЯ', text: `Ни один из ${ok.length} рынков/ТФ не в плюсе с теми же параметрами${minus ? ` (в минусе ${minus})` : ''}.` }
    : { code: 'mixed', title: 'РАБОТАЕТ НЕ ВЕЗДЕ', text: `В плюсе ${plus} из ${ok.length}, в минусе ${minus}. Похоже на особенность отдельных рынков, а не на общий принцип.` };
  job.report = { title: title || pineTitle(sp.code), inputs: sp.inputs, rows: job.rows, verdict, at: Date.now() };
  job.state = 'done'; job.onProgress && job.onProgress(job);
}
const fmtN = (x, d = 2) => (x === null || x === undefined || !Number.isFinite(+x)) ? '—' : (+x).toFixed(d);
function summarizeCrosscheck(rep) {
  const L = [`PORTABILITY "${rep.title}" — frozen inputs ${JSON.stringify(rep.inputs || {})}, broker costs, no tuning (out-of-sample on every row).`, `VERDICT: ${rep.verdict.title} — ${rep.verdict.text}`];
  for (const r of rep.rows) {
    if (r.error) { L.push(`${r.market} ${r.interval}: ${r.error}`); continue; }
    L.push(`${r.market}${r.symbol && r.symbol.toUpperCase() !== r.market ? ` (${r.symbol})` : ''} ${r.interval} [${r.src === 'archive' ? 'quote archive' : r.src}]: ${r.bars} bars ≈ ${fmtN(r.years, 1)} y, trades ${r.n}, win ${fmtN(r.win * 100, 0)}%, PF ${fmtN(r.pf)} (before costs ${fmtN(r.pfGross)}), net ${fmtN(r.netPct, 1)}%, t ${fmtN(r.t)}, Sharpe ${fmtN(r.sharpe)} ± ${fmtN(r.se)} → ${r.status}`);
  }
  L.push('Status by the per-trade t of net results: plus = t > 1, minus = t < −1, zero = in between, few = < 30 trades. Rows are evidence for/against "works on all markets", not a tuning target.');
  return L.join('\n');
}

// ───────── AUTHOR'S EXAMPLES: does the script take the trades the author shows on screen? ─────────
// A fidelity test of the formalisation (the examples are hand-picked, so they say nothing about the edge).
const EJOBS = new Map(); let ejobSeq = 0;
function parseWhen(s, tz) {
  const m = String(s || '').trim().match(/^(\d{4})-(\d{1,2})(?:-(\d{1,2}))?(?:[ T](\d{1,2}):(\d{2}))?/);
  if (!m) return null;
  const y = +m[1], mo = +m[2] - 1, d = m[3] ? +m[3] : null, hh = m[4] != null ? +m[4] : null, mi = m[5] != null ? +m[5] : 0;
  const precision = d == null ? 'month' : hh == null ? 'day' : 'minute';
  const z = String(tz || '').trim().toUpperCase(), zm = z.match(/^(?:UTC|GMT)\s*([+-])(\d{1,2})(?::?(\d{2}))?$/);
  const off = z === 'UTC' || z === 'GMT' ? 0 : zm ? (zm[1] === '-' ? -1 : 1) * (+zm[2] + (+(zm[3] || 0)) / 60) : null; // author's clock = UTC + off
  const clock = Date.UTC(y, mo, d ?? 1, hh ?? 0, mi), shift = off == null ? 0 : -off * 3.6e6;
  let from = clock, to = clock;
  if (precision === 'month') { from = Date.UTC(y, mo, 1); to = Date.UTC(y, mo + 1, 1); }
  else if (precision === 'day') { from = Date.UTC(y, mo, d); to = from + 864e5; }
  const pad = off == null ? 14 * 3.6e6 : precision === 'minute' ? 1.5 * 3.6e6 : 0; // unknown chart timezone → ±14 h
  return { precision, tz: off, clock, center: precision === 'minute' ? clock + shift : (from + to) / 2 + shift, from: from + shift - pad, to: to + shift + pad };
}
async function fetchRange(r, tf, fromMs, toMs, ref) {
  const tfMs = INTERVALS[tf] * 1000;
  if (r.src === 'binance') {
    for (const base of ['https://data-api.binance.vision/api/v3/klines', 'https://fapi.binance.com/fapi/v1/klines']) {
      try {
        const all = []; let start = fromMs;
        while (start < toMs && all.length < 60000) {
          const rr = await fetch(`${base}?symbol=${encodeURIComponent(r.symbol)}&interval=${tf}&startTime=${start}&endTime=${toMs}&limit=1000`, { signal: AbortSignal.timeout(15000) });
          if (!rr.ok) throw new Error(`HTTP ${rr.status}`);
          const rows = await rr.json(); if (!Array.isArray(rows) || !rows.length) break;
          for (const k of rows) all.push({ openTime: k[0], open: +k[1], high: +k[2], low: +k[3], close: +k[4], volume: +k[5], closeTime: k[6] });
          start = rows[rows.length - 1][0] + tfMs; if (rows.length < 1000) break;
        }
        if (all.length) { all.src = 'binance'; return all; }
      } catch { /* next host */ }
    }
    throw new Error('Binance не отдал свечи за этот период');
  }
  const real = (MT5.symbols.get(r.symbol) || {}).name || r.name || r.symbol;
  if (r.src === 'mt5' && isSecTf(tf)) throw new Error('секундные таймфреймы MT5 — только по тикам терминала (с начала его тиковой истории)');
  if (r.src === 'mt5') {
    try {
      const off = MT5.offset || 0, x = await mt5Call('range', { symbol: real, tf, from: Math.floor(fromMs / 1000) + off, to: Math.ceil(toMs / 1000) + off }, 60000);
      const out = x.t.map((t, i) => ({ openTime: (t - off) * 1000, open: x.o[i], high: x.h[i], low: x.l[i], close: x.c[i], volume: x.rv[i] > 0 ? x.rv[i] : x.tv[i], closeTime: (t - off) * 1000 + tfMs - 1, ...(x.sp && x.pt ? { spread: x.sp[i] * x.pt } : {}) }));
      if (out.length > 50) { out.src = 'mt5'; return out; }
    } catch (e) { if (!archiveInstrument(real)) throw e; }
  }
  const ai = archiveInstrument(real);
  if (ai) { const out = await archiveRange({ ...ai, tfSec: INTERVALS[tf], fromMs, toMs, cacheDir: HIST_DIR, ref }); out.src = 'archive'; return out; }
  throw new Error('нет данных за этот период');
}
function startExamples(spec, onProgress) {
  const code = String(spec.code || '');
  if (!/^\s*strategy\s*\(/m.test(code)) throw new Error('Сверка с примерами работает со strategy(): в скрипте нет strategy(…)');
  const examples = (Array.isArray(spec.examples) ? spec.examples : []).slice(0, 12);
  if (!examples.length) throw new Error('Нет примеров: "examples":[{"id":"E1","frame":"3:41","symbol":"EURUSD","tf":"5m","time":"2025-03-12 14:30","tz":"unknown","dir":"long","entry":1.0842,"sl":1.0831,"tp":1.0864}]');
  const id = 'e' + (++ejobSeq) + Date.now().toString(36);
  const job = { id, state: 'running', done: 0, total: examples.length, error: null, report: null, onProgress };
  EJOBS.set(id, job); for (const k of [...EJOBS.keys()].slice(0, -6)) EJOBS.delete(k);
  runExamples(job, { ...spec, code, examples }).catch(e => { job.state = 'error'; job.error = e.message || String(e); job.onProgress && job.onProgress(job); });
  return job;
}
async function runExamples(job, sp) {
  const rows = [], draws = [];
  for (const ex of sp.examples) {
    const num = x => (x === null || x === undefined || x === '' ? NaN : Number(x));
    const entry = num(ex.entry), sl = num(ex.sl), tp = num(ex.tp), dir = String(ex.dir || '').toLowerCase().startsWith('s') ? 'short' : 'long';
    const row = { id: String(ex.id || `E${rows.length + 1}`), frame: ex.frame || '', symbol: String(ex.symbol || sp.chart.symbol).toUpperCase(), tf: normTf(ex.tf) || sp.chart.interval, time: ex.time || '', tz: ex.tz || 'unknown', dir, entry, sl, tp, status: 'nodata' };
    if (Number.isFinite(entry) && Number.isFinite(sl) && Number.isFinite(tp) && entry !== sl) row.rr = Math.abs(tp - entry) / Math.abs(entry - sl);
    try {
      const W = parseWhen(ex.time, ex.tz);
      if (!W) throw new Error('не понял дату: нужно "2025-03-12 14:30", "2025-03-12" или "2025-03"');
      if (W.from > Date.now()) throw new Error('дата в будущем');
      const tfMs = INTERVALS[row.tf] * 1000;
      if ((W.to - W.from) / tfMs > 40000) throw new Error('окно слишком широкое для этого ТФ — укажите хотя бы день');
      const r = await resolveMarket(row.symbol); if (!r) throw new Error('нет такого рынка у брокера, на Binance и в архиве');
      row.market = r.name || r.symbol;
      const bars = await fetchRange(r, row.tf, W.from - 700 * tfMs, Math.min(Date.now(), W.to + 80 * tfMs), entry);
      if (bars.length < 120) throw new Error(`мало данных за этот период: ${bars.length} баров`);
      row.src = bars.src;
      const res = await runPine({ code: sp.code, symbol: r.symbol, interval: row.tf, inputs: sp.inputs, barsIn: bars });
      if (!res.strategy) throw new Error('скрипт не вернул strategy()');
      const trades = [...res.strategy.closedtrades, ...(res.strategy.opentrades || [])].filter(t => t.entry_time).map(toVT);
      const ci = bars.findIndex(b => b.openTime >= W.center), k = ci < 0 ? bars.length - 1 : ci;
      let atr = 0, n = 0;
      for (let i = Math.max(1, k - 14); i <= k; i++) { const b = bars[i], p = bars[i - 1].close; atr += Math.max(b.high - b.low, Math.abs(b.high - p), Math.abs(b.low - p)); n++; }
      atr = n ? atr / n : NaN; row.atr = atr;
      const want = dir === 'short' ? -1 : 1, inWin = trades.filter(t => t.et * 1000 >= W.from && t.et * 1000 <= W.to);
      const score = t => (Number.isFinite(entry) && atr > 0 ? Math.abs(t.ep - entry) / atr : 0) + Math.abs(t.et * 1000 - W.center) / (14 * 3.6e6);
      const same = inWin.filter(t => Math.sign(t.size) === want).sort((a, b) => score(a) - score(b)), opp = inWin.filter(t => Math.sign(t.size) === -want);
      const best = same[0], dp = best && Number.isFinite(entry) && atr > 0 ? Math.abs(best.ep - entry) / atr : null;
      if (best) {
        row.status = dp === null ? (W.precision === 'minute' && W.tz !== null ? 'match' : 'near') : dp <= 0.5 ? 'match' : dp <= 2 ? 'near' : 'far';
        row.found = { time: best.et, entry: best.ep, exit: best.xp || null, exitTime: best.xt || null, win: best.xt ? (best.xp - best.ep) * want > 0 : null, dAtr: dp };
      } else row.status = opp.length ? 'opposite' : 'missed';
      row.inWindow = inWin.length;
      // the author's chart clock vs UTC (only meaningful for a minute-precise time in an unknown zone): from the matched trade, else from the price touch
      if (W.precision === 'minute' && W.tz === null) {
        const at = best && row.status !== 'far' ? best.et * 1000 : null;
        if (at !== null) row.clockOffsetH = Math.round((W.clock - at) / 3.6e6);
      }
      // when did price actually trade at the author's entry? → the author's chart clock (if the timezone is unknown)
      if (Number.isFinite(entry)) {
        const ref = best ? best.et * 1000 : W.center; // with a matching trade, look for the touch next to it, not next to the author's (unknown-zone) clock
        const touch = bars.filter(b => b.openTime >= W.from && b.openTime <= W.to && b.low <= entry && b.high >= entry).sort((a, b) => Math.abs(a.openTime - ref) - Math.abs(b.openTime - ref))[0];
        if (touch) row.touch = Math.floor(touch.openTime / 1000); else row.noTouch = true;
        if (touch && row.clockOffsetH === undefined && W.precision === 'minute' && W.tz === null) row.clockOffsetHGuess = Math.round((W.clock - touch.openTime) / 3.6e6);
      }
      // draw the author's trade on the chart when the chart shows this market/timeframe
      const st = sp.st;
      if (st && st.chart && Number.isFinite(entry) && Number.isFinite(sl) && Number.isFinite(tp) && symNorm(st.chart.symbol) === symNorm(r.symbol) && st.chart.interval === row.tf) {
        const t1 = row.touch || Math.floor(W.center / 1000);
        try { draws.push(await buildDrawing(st, { type: dir, t1, t2: t1 + 20 * INTERVALS[row.tf], entry, tp, sl, text: `Автор ${row.id}${row.frame ? ` [${row.frame}]` : ''}` })); } catch { /* drawing is optional */ }
      }
    } catch (e) { row.error = String(e.message || e).slice(0, 200); row.status = 'nodata'; }
    rows.push(row); job.done++; job.onProgress && job.onProgress(job);
  }
  const ev = rows.filter(r => r.status !== 'nodata'), good = ev.filter(r => r.status === 'match' || r.status === 'near').length;
  const offs = rows.map(r => r.clockOffsetH).filter(Number.isFinite), offOk = offs.length >= 2 && Math.max(...offs) - Math.min(...offs) <= 1;
  const verdict = !ev.length ? { code: 'na', title: 'НЕ ПРОВЕРЕНО', text: 'Ни один пример не удалось найти в истории.' }
    : good >= Math.ceil(ev.length * 2 / 3) ? { code: 'ok', title: 'ПРАВИЛА ПОНЯТЫ ВЕРНО', text: `Стратегия берёт ${good} из ${ev.length} сделок автора.` }
    : good ? { code: 'partial', title: 'ПРАВИЛА ПОНЯТЫ ЧАСТИЧНО', text: `Стратегия берёт ${good} из ${ev.length} сделок автора — какое-то правило формализовано не так.` }
    : { code: 'bad', title: 'ПРАВИЛА ПОНЯТЫ НЕВЕРНО', text: `Стратегия не берёт ни одной из ${ev.length} сделок автора.` };
  job.report = { rows, verdict, clockOffsetH: offOk ? offs[0] : null, at: Date.now() };
  job.draws = draws;
  job.state = 'done'; job.onProgress && job.onProgress(job);
}
function summarizeExamples(rep) {
  const d = t => new Date(t * 1000).toISOString().slice(0, 16).replace('T', ' ');
  const L = [`AUTHOR'S EXAMPLES: ${rep.verdict.title} — ${rep.verdict.text}${rep.clockOffsetH !== null && rep.clockOffsetH !== undefined ? ` The author's chart clock ≈ UTC${rep.clockOffsetH >= 0 ? '+' : ''}${rep.clockOffsetH}.` : ''}`];
  for (const r of rep.rows) {
    if (r.error) { L.push(`${r.id}${r.frame ? ` [${r.frame}]` : ''} ${r.symbol} ${r.tf}: NO DATA — ${r.error}`); continue; }
    L.push(`${r.id}${r.frame ? ` [${r.frame}]` : ''} ${r.market || r.symbol} ${r.tf} [${r.src}] author ${r.dir} ${Number.isFinite(r.entry) ? r.entry : '?'} at "${r.time}" (${r.tz})${r.rr ? `, planned ${fmtN(r.rr, 1)}R` : ''} → ${r.status.toUpperCase()}`
      + (r.found ? `: strategy ${r.dir} ${+(+r.found.entry).toPrecision(7)} at ${d(r.found.time)} UTC${r.found.dAtr !== null ? ` (${fmtN(r.found.dAtr, 2)} ATR from the author's entry)` : ''}${r.found.win === null ? ', still open' : r.found.win ? ', closed in profit' : ', closed in loss'}` : `: ${r.inWindow || 0} trades in the window, none ${r.status === 'opposite' ? 'in the author\'s direction' : 'at all'}`)
      + (r.touch ? `; price traded at the author's entry at ${d(r.touch)} UTC` : r.noTouch ? '; price never reached the author\'s entry in the window (wrong date/market or a futures/CFD price basis)' : ''));
  }
  L.push('MATCH = same direction, entry ≤ 0.5 ATR away; NEAR ≤ 2 ATR (or no entry price given); FAR = same direction but > 2 ATR; OPPOSITE / MISSED. This tests the formalisation only — the examples are hand-picked.');
  return L.join('\n');
}

// ───────── REPAINT CHECK: whole history vs bar-by-bar prefixes of the same closed bars ─────────
const RP_MAX_CHECK = 500, RP_MAX_HIST = 5000, WARMUP_BARS = 20000; // warm-up check: longer history that the validation uses
const RJOBS = new Map(); let rjobSeq = 0;
function startRepaint(spec, onProgress) {
  const code = String(spec.code || '');
  if (!code.trim()) throw new Error('Нет кода скрипта');
  const id = 'p' + (++rjobSeq) + Date.now().toString(36);
  const job = { id, state: 'running', done: 0, total: 0, startedAt: Date.now(), error: null, report: null, cancel: false, onProgress };
  RJOBS.set(id, job); for (const k of [...RJOBS.keys()].slice(0, -6)) RJOBS.delete(k);
  runRepaint(job, spec).catch(e => { job.state = 'error'; job.error = e.message || String(e); job.onProgress && job.onProgress(job); });
  return job;
}
async function runRepaint(job, spec) {
  const symbol = String(spec.symbol || '').toUpperCase(), interval = normTf(spec.interval);
  if (!symbol || !interval) throw new Error('Нет символа или таймфрейма');
  const code = String(spec.code), inputs = spec.inputs && typeof spec.inputs === 'object' ? spec.inputs : undefined;
  const check = Math.max(20, Math.min(RP_MAX_CHECK, Number(spec.check) || 200));
  const hist = Math.max(check + 100, Math.min(RP_MAX_HIST, Number(spec.bars) || 1500));
  let bars = await getBars(symbol, interval, hist, false, RP_MAX_HIST);
  const tfMs = (INTERVALS[interval] || 60) * 1000;
  if (bars.length && bars[bars.length - 1].openTime + tfMs > Date.now()) bars = bars.slice(0, -1); // closed bars only
  if (bars.length < check + 50) throw new Error(`Мало истории: ${bars.length} баров`);
  const start = bars.length - check;
  job.total = check + 2;
  const full = await runPine({ code, symbol, interval, inputs, barsIn: bars, keepCtx: true });
  job.done = 1; job.onProgress && job.onProgress(job);
  const tr = makeRepaintTracker({ bars, start, full });
  for (let i = start; i < bars.length; i++) {
    if (job.cancel) { job.state = 'cancelled'; job.onProgress && job.onProgress(job); return; }
    try { tr.add(i, await runPine({ code, symbol, interval, inputs, barsIn: bars.slice(0, i + 1), until: Math.floor(bars[i].openTime / 1000), keepCtx: true })); }
    catch (e) { tr.add(i, null, e); }
    job.done = i - start + 2;
    if (job.onProgress && (i % 5 === 0 || i === bars.length - 1)) job.onProgress(job);
  }
  // warm-up: the same script on a longer history that ends at the same bar (as the validation sees it) vs the chart's history
  let warmup = null;
  try {
    const want = Math.min(WARMUP_BARS, Math.max(bars.length * 4, 6000)), lastT = bars[bars.length - 1].openTime;
    const longAll = await getBars(symbol, interval, want, true, VAL_MAX_BARS);
    const longBars = longAll.filter(b => b.openTime <= lastT);
    if (longBars.length >= bars.length + 500 && longBars[longBars.length - 1].openTime === lastT) {
      const long = await runPine({ code, symbol, interval, inputs, barsIn: longBars });
      warmup = compareWarmup({ short: full, long, times: bars.slice(start).map(b => Math.floor(b.openTime / 1000)), shortBars: bars.length, longBars: longBars.length });
    }
  } catch (e) { console.log(`repaint: warm-up check skipped: ${e.message}`); }
  job.done = job.total; job.onProgress && job.onProgress(job);
  const src = bars.src || sourceFor(symbol);
  job.report = tr.finish({ title: full.title, symbol, interval, src, declaration: full.declaration, lint: lintRepaint(code), inputs: inputs || {}, warmup, ms: Date.now() - job.startedAt, at: new Date().toISOString() });
  if (warmup && !warmup.ok && job.report.verdict.code !== 'error') job.report.verdict = { ...job.report.verdict, text: job.report.verdict.text + ' Отдельно: значения зависят от длины истории — см. «Разогрев».' };
  job.state = 'done'; job.onProgress && job.onProgress(job);
}
const rjobView = j => ({ id: j.id, state: j.state, done: j.done, total: j.total, error: j.error, report: j.state === 'done' ? j.report : null });

// ───────── PAPER FORWARD TEST: frozen strategy on every new closed bar → journal of fills as they appeared → vs backtest ─────────
const FW_DIR = path.join(DATA_DIR, 'forward'); fs.mkdirSync(FW_DIR, { recursive: true });
const FW = { tests: new Map(), busy: false };
for (const f of (() => { try { return fs.readdirSync(FW_DIR).filter(x => /^f[a-z0-9]+\.json$/.test(x)); } catch { return []; } })()) {
  try { const t = JSON.parse(fs.readFileSync(path.join(FW_DIR, f), 'utf8')); FW.tests.set(t.id, t); } catch { /* broken file */ }
}
const fwSave = t => { t.updated = Date.now(); try { writeJSON(path.join(FW_DIR, `${t.id}.json`), t); } catch (e) { console.log(`forward: cannot save: ${e.message}`); } };
const trKey = t => `${t.entry_time}|${t.entry_id || ''}|${t.size > 0 ? 'L' : 'S'}`;
// broker spread per bar (MT5 often stores 0 on old bars → never below the median), else a fixed estimate — same rule as the validation
function fwCosts(bars, src, given) {
  const sp = new Map(); for (const b of bars) if (b.spread > 0) sp.set(Math.floor(b.openTime / 1000), b.spread);
  const med = medianOf([...sp.values()]), last = bars[bars.length - 1]?.close || 0;
  const c = { slip: 0, commPct: 0, ...(given || {}) };
  if (src === 'binance') return { spread: 0, slip: c.slip || 0, commPct: given && given.commPct !== undefined ? c.commPct : 0.1, source: 'комиссия Binance' };
  if (Number.isFinite(med)) return { spread: med, slip: given && given.slip !== undefined ? c.slip : +(med * 0.25).toPrecision(2), commPct: c.commPct || 0, perBar: true, source: 'спред брокера по барам' };
  return { spread: +(last * 0.0001).toPrecision(2), slip: +(last * 0.00003).toPrecision(2), commPct: 0, source: 'оценка' };
}
const withSpreadAt = (costs, bars) => {
  if (!costs.perBar) return costs;
  const sp = new Map(); for (const b of bars) if (b.spread > 0) sp.set(Math.floor(b.openTime / 1000), b.spread);
  return { ...costs, spreadAt: t => Math.max(sp.get(t) || 0, costs.spread) };
};
const closedBars = (bars, interval) => { const tf = (INTERVALS[interval] || 60) * 1000; return bars.length && bars[bars.length - 1].openTime + tf > Date.now() ? bars.slice(0, -1) : bars; };
const toVT = t => ({ et: t.entry_time, xt: t.exit_time, size: t.size, ep: t.entry_price, xp: t.exit_price, profit: t.profit });

async function startForward(spec) {
  const symbol = String(spec.symbol || '').toUpperCase(), interval = normTf(spec.interval), code = String(spec.code || '');
  if (!symbol || !interval) throw new Error('Нет символа или таймфрейма');
  if (!/^\s*strategy\s*\(/m.test(code)) throw new Error('Форвард-тест работает со strategy(): в скрипте нет strategy(…). Попросите Panda сделать из индикатора стратегию со входами и выходами.');
  const inputs = spec.inputs && typeof spec.inputs === 'object' ? spec.inputs : {};
  let bars = closedBars(await getBars(symbol, interval, Math.max(1000, Math.min(VAL_MAX_BARS, Number(spec.bars) || 5000)), true, VAL_MAX_BARS), interval);
  if (bars.length < 300) throw new Error(`Мало истории: ${bars.length} баров`);
  const res = await runPine({ code, symbol, interval, inputs, barsIn: bars });
  if (!res.strategy) throw new Error('Скрипт не вернул сделок strategy()');
  const src = bars.src || sourceFor(symbol), costs = fwCosts(bars, src, spec.costs);
  const raw = res.strategy.closedtrades.filter(t => t.exit_time).map(toVT), k = pnlScale(raw), cAt = withSpreadAt(costs, bars);
  const trades = raw.map(t => ({ ...t, net: t.profit - tradeCost(t, cAt, k) }));
  const from = Math.floor(bars[0].openTime / 1000), last = Math.floor(bars[bars.length - 1].openTime / 1000);
  const base = fwBaseline(trades, from, last, res.strategy.initial_capital || 10000);
  // how backtest trades went (category shares) — the forward's post-mortem is compared with this
  { const A = atrAt(bars); const tc = trades.map(x => ({ ...x, ...(tradeAutopsy(x, bars, A) || {}) })); base.cats = catSummary(tc); }
  if (base.n < 10) throw new Error(`В бэктесте всего ${base.n} сделок — сравнивать форвард не с чем. Нужен скрипт, который торгует чаще, или больше истории.`);
  const id = 'f' + Date.now().toString(36);
  const t = { id, name: String(spec.name || res.title || 'Strategy').slice(0, 80), title: res.title, code, inputs, symbol, interval, src, created: Date.now(), state: 'running',
    histFrom: Math.floor(bars[Math.max(0, bars.length - 1500)].openTime / 1000), startBar: last, lastBar: last, k, costs, rules: { ...FW_RULES }, base,
    telegram: spec.telegram !== false, journal: [], lastError: null, runs: 0, broker: src === 'mt5' ? (MT5.info?.server || '') : src };
  // fills that already exist on the start bar's history are NOT forward trades: remember the open position, if any
  t.preOpen = (res.strategy.opentrades || []).map(trKey);
  FW.tests.set(id, t); fwSave(t);
  console.log(`forward: started ${id} "${t.name}" ${symbol} ${interval}, baseline ${base.n} trades`);
  return t;
}
async function forwardStep(t) {
  const tf = (INTERVALS[t.interval] || 60) * 1000;
  if (Date.now() < (t.lastBar * 1000) + 2 * tf + 1500) return false; // the next bar hasn't closed yet
  const need = Math.ceil((Date.now() - t.histFrom * 1000) / tf) + 10;
  let bars = closedBars(await getBars(t.symbol, t.interval, need, true, VAL_MAX_BARS), t.interval);
  bars = bars.filter(b => b.openTime >= t.histFrom * 1000);
  if (!bars.length) throw new Error('нет баров');
  const newLast = Math.floor(bars[bars.length - 1].openTime / 1000);
  if (newLast <= t.lastBar) return false;
  const prev = t.lastBar, gap = (newLast - prev) * 1000 > tf * 1.5 && Math.floor((newLast - prev) * 1000 / tf) > 1; // missed bars (app was closed)
  const res = await runPine({ code: t.code, symbol: t.symbol, interval: t.interval, inputs: t.inputs, barsIn: bars });
  if (!res.strategy) throw new Error('скрипт не вернул strategy()');
  const all = [...res.strategy.closedtrades, ...(res.strategy.opentrades || [])].filter(x => x.entry_time > t.startBar && !(t.preOpen || []).includes(trKey(x)));
  const byKey = new Map(all.map(x => [trKey(x), x])), cAt = withSpreadAt(t.costs, bars), events = [];
  const RG = regimeIndex(bars), AT = atrAt(bars);
  for (const x of all) {
    const key = trKey(x); let j = t.journal.find(e => e.key === key);
    if (!j) {
      j = { key, et: x.entry_time, side: x.size > 0 ? 'long' : 'short', size: x.size, ep: x.entry_price, seen: newLast, late: x.entry_time <= prev, gap: gap && x.entry_time < newLast };
      if (RG) j.reg = RG(x.entry_time); // market regime of the bar before entry
      t.journal.push(j); events.push({ type: 'entry', j });
    }
    if (x.exit_time && !j.xt) {
      Object.assign(j, { xt: x.exit_time, xp: x.exit_price, profit: x.profit, xseen: newLast, lateExit: x.exit_time <= prev });
      j.cost = tradeCost({ et: j.et, xt: j.xt, size: j.size, ep: j.ep, xp: j.xp }, cAt, t.k); j.net = j.profit - j.cost;
      j.exitId = x.exit_id || ''; Object.assign(j, tradeAutopsy(j, bars, AT) || {}); // MFE / MAE in ATR and the post-mortem category
      if (j.lateExit) j.late = true;
      events.push({ type: 'exit', j });
    }
  }
  for (const j of t.journal) if (!j.vanished && !byKey.has(j.key)) { j.vanished = newLast; events.push({ type: 'vanished', j }); }
  t.lastBar = newLast; t.runs++; t.lastError = null; fwSave(t);
  if (events.length && t.telegram && tg().token && tg().chatId) {
    const d = MT5.symbols.get(t.symbol)?.digits ?? 2, px = v => Number(v).toFixed(d);
    const lines = events.map(e => e.type === 'entry' ? `вход ${e.j.side === 'long' ? 'LONG' : 'SHORT'} по ${px(e.j.ep)}${e.j.late ? ' (задним числом!)' : ''}`
      : e.type === 'exit' ? `выход по ${px(e.j.xp)}: ${e.j.net >= 0 ? '+' : ''}${e.j.net.toFixed(2)} после издержек` : `сделка от ${new Date(e.j.et * 1000).toISOString().slice(0, 16)} исчезла с истории — стратегия перерисовывает`);
    try { await tgSend(`📝 <b>Форвард «${htmlEsc(t.name)}»</b> ${htmlEsc(t.symbol)} ${htmlEsc(t.interval)}\n${lines.map(htmlEsc).join('\n')}\n<i>Бумажная сделка, Pandich Lab</i>`); } catch (e) { console.log(`forward: telegram: ${e.message}`); }
  }
  return events.length > 0;
}
async function forwardTick() {
  if (FW.busy) return; FW.busy = true;
  try { for (const t of FW.tests.values()) if (t.state === 'running') { try { await forwardStep(t); } catch (e) { t.lastError = String(e.message || e).slice(0, 200); fwSave(t); } } }
  finally { FW.busy = false; }
}
setInterval(forwardTick, 20000);
function fwView(t, full = false) {
  const cmp = fwCompare(t.base, t.journal, t.startBar, t.lastBar, t.rules);
  const v = { id: t.id, name: t.name, title: t.title, symbol: t.symbol, interval: t.interval, src: t.src, broker: t.broker, state: t.state, created: t.created, startBar: t.startBar, lastBar: t.lastBar,
    lastError: t.lastError, telegram: t.telegram, verdict: cmp.verdict, n: cmp.n, open: cmp.open, net: cmp.net, capital: t.base.capital };
  if (full) { const closed = t.journal.filter(j => j.xt && !j.vanished); Object.assign(v, { inputs: t.inputs, costs: t.costs, rules: t.rules, base: t.base, cmp, journal: t.journal, cats: catSummary(closed), regs: regSummary(closed) }); }
  return v;
}

// ───────── DESK: a team of eight panda agents runs one strategy on several markets (signals / paper account / MT5 demo) ─────────
// Pure logic lives in desk.mjs; here: data, the loop, Telegram, the MT5 bridge, news fetching and the event stream for the office.
const DESK_DIR = path.join(DATA_DIR, 'desks'); fs.mkdirSync(DESK_DIR, { recursive: true });
const DK = { desks: new Map(), busy: false, sinks: new Map(), specs: new Map(), news: { cal: [], calAt: 0, calErr: null, heads: [], headsAt: 0, headErr: {}, mood: null, moodAt: 0, moodErr: null, moodBusy: false }, newsBusy: false };
for (const f of (() => { try { return fs.readdirSync(DESK_DIR).filter(x => /^d[a-z0-9]+\.json$/.test(x)); } catch { return []; } })()) {
  try { const d = JSON.parse(fs.readFileSync(path.join(DESK_DIR, f), 'utf8')); DK.desks.set(d.id, d); } catch { /* broken file */ }
}
try { const n = JSON.parse(fs.readFileSync(path.join(DESK_DIR, 'news.json'), 'utf8')); Object.assign(DK.news, { cal: n.cal || [], calAt: n.calAt || 0, heads: n.heads || [], headsAt: n.headsAt || 0, mood: n.mood || null, moodAt: n.moodAt || 0 }); } catch { /* none yet */ }
const dkSaveNews = () => { try { writeJSON(path.join(DESK_DIR, 'news.json'), { cal: DK.news.cal, calAt: DK.news.calAt, heads: DK.news.heads.slice(0, 200), headsAt: DK.news.headsAt, mood: DK.news.mood, moodAt: DK.news.moodAt }); } catch { /* disk */ } };
const dkSave = d => { d.updated = Date.now(); try { writeJSON(path.join(DESK_DIR, `${d.id}.json`), d); } catch (e) { console.log(`desk: cannot save: ${e.message}`); } };
const mkKey = m => `${m.symbol}|${m.interval}`;
const nowS = () => Math.floor(Date.now() / 1000);
const dkNow = d => (d && d._simNow) || nowS(); // MOCK replay test moves the desk's clock bar by bar

// one step of the pipeline → journal + live stream (the office animates the agent)
function dkEmit(d, agent, state, text, extra = {}) {
  const ev = { t: Date.now(), agent, state, text: String(text).slice(0, 400), ...extra };
  d.agents = d.agents || {}; d.agents[agent] = { state, text: ev.text, t: ev.t };
  if (extra.sid) { const su = (d.setups || []).find(x => x.id === extra.sid); if (su) su.steps.push({ agent, state, text: ev.text, kind: extra.kind }); }
  if (!extra.quiet) {
    d.log = d.log || []; d.log.push(ev); if (d.log.length > 400) d.log.splice(0, d.log.length - 400);
    try { fs.appendFileSync(path.join(DESK_DIR, `${d.id}.log.jsonl`), JSON.stringify(ev) + '\n'); } catch { /* disk */ }
  }
  for (const s of DK.sinks.get(d.id) || []) { try { s('step', ev); } catch { /* closed */ } }
  return ev;
}
const dkPush = (d, kind, obj) => { for (const s of DK.sinks.get(d.id) || []) { try { s(kind, obj); } catch { /* closed */ } } };
async function dkTelegram(d, text) {
  if (!d.cfg.telegram && d.cfg.mode !== 'signals') return;
  if (!tg().token || !tg().chatId) return;
  try { await tgSend(`🐼 <b>Деск «${htmlEsc(d.name)}»</b>\n${text}`); } catch (e) { console.log(`desk: telegram: ${e.message}`); }
}
const pxF = (sym, v) => (Number.isFinite(v) ? Number(v).toFixed(digitsFor(sym, v)) : '—');
const moneyF = v => (Number.isFinite(v) ? `${v >= 0 ? '+' : ''}${v.toFixed(2)}` : '—');
const SIDE_RU = { long: 'LONG', short: 'SHORT' };

// value of a 1.0 price move per lot (MT5) or per unit (Binance), volume limits
async function dkSpec(symbol, price) {
  const c = DK.specs.get(symbol);
  if (c && Date.now() - c.at < 10 * 60000) return c.spec;
  let spec;
  if (sourceFor(symbol) === 'mt5' && !CFG.mock) {
    if (!MT5.ready) await startMT5();
    const i = await mt5Call('trade_info', { symbol: realMT5(symbol) }, 15000);
    if (!(i.tick_size > 0) || !(i.tick_value > 0)) throw new Error(`MT5 не отдал стоимость тика для ${symbol}`);
    spec = { valuePerUnit: i.tick_value / i.tick_size, min: i.vmin, max: i.vmax, step: i.vstep, units: 'lot', stops: i.stops * i.point, digits: i.digits, account: i.account };
  } else if (CFG.mock && !CRYPTO_RE.test(symbol)) spec = { valuePerUnit: 100, min: 0.01, max: 100, step: 0.01, units: 'lot', stops: 0 }; // MOCK: like XAUUSD, 100 oz per lot
  else spec = DESK_UNIT(price);
  DK.specs.set(symbol, { at: Date.now(), spec });
  return spec;
}
const DESK_UNIT = price => deskUnitSpec(price);

// bars for one market: closed bars from the desk's fixed history start + the forming bar (for the stub open)
async function dkBars(d, mk, m) {
  const tf = (INTERVALS[m.interval] || 60) * 1000;
  const need = Math.min(VAL_MAX_BARS, Math.ceil((Date.now() - mk.histFrom * 1000) / tf) + 10);
  const all = await getBars(m.symbol, m.interval, Math.max(300, need), true, VAL_MAX_BARS);
  const closed = closedBars(all, m.interval).filter(b => b.openTime >= mk.histFrom * 1000);
  const forming = all.length && all[all.length - 1].openTime + tf > Date.now() ? all[all.length - 1] : null;
  return { closed, forming, tf, src: all.src || sourceFor(m.symbol) };
}

// ───── create
async function deskCreate(spec) {
  const cfg = deskNormConfig(spec);
  const code = String(spec.code || '');
  if (!cfg.markets.length) throw new Error('Добавьте хотя бы один рынок (символ и таймфрейм)');
  if (!/^\s*strategy\s*\(/m.test(code)) throw new Error('Деск торгует по strategy(…): в скрипте нет strategy(…). Попросите Panda сделать из индикатора стратегию или соберите правила в конструкторе.');
  for (const m of cfg.markets) { m.interval = normTf(m.interval); if (!m.interval) throw new Error('Неверный таймфрейм'); if (isSecTf(m.interval)) throw new Error('Деск не работает на секундных таймфреймах: минимум 1m'); }
  if (cfg.mode === 'mt5demo') {
    if (CFG.mock) throw new Error('MT5 демо недоступен в режиме MOCK');
    const bad = cfg.markets.filter(m => sourceFor(m.symbol) !== 'mt5');
    if (bad.length) throw new Error(`MT5 демо торгует только символами брокера: ${bad.map(m => m.symbol).join(', ')} — не из MT5. Для крипты с Binance выберите «Сигналы» или «Бумажный счёт».`);
    if (!MT5.ready && !(await startMT5())) throw new Error('MT5 не подключён: откройте терминал MetaTrader 5 и проверьте «Настройки»');
    const acc = await mt5Call('account', {}, 10000).catch(() => null);
    const ti = await mt5Call('trade_info', { symbol: realMT5(cfg.markets[0].symbol) }, 15000);
    if (!ti.account || !ti.account.demo) throw new Error(`Счёт ${acc ? `${acc.server} #…${String(acc.login).slice(-3)}` : ''} не демо. Деск отправляет ордера только на демо-счёт — переключите терминал на демо.`);
    if (!ti.account.trade_allowed) throw new Error('На счёте запрещена торговля (trade_allowed = false)');
  }
  const inputs = spec.inputs && typeof spec.inputs === 'object' ? spec.inputs : {};
  const id = 'd' + Date.now().toString(36);
  const d = { id, name: String(spec.name || 'Деск').slice(0, 60), created: Date.now(), state: 'running', cfg, mode: cfg.mode,
    strategy: { code, inputs, title: '', source: String(spec.source || 'chart').slice(0, 20) }, magic: 0,
    account: { start: cfg.account.start, balance: cfg.account.start, currency: 'USD' }, positions: [], closed: [], equity: [], day: null, mk: {}, agents: {}, log: [], lastError: null,
    broker: MT5.info?.server || '' };
  d.magic = 700000 + (parseInt(id.slice(-5), 36) % 290000); // MT5 magic number of this desk (positions of other EAs are never touched)
  for (const m of cfg.markets) {
    const k = mkKey(m);
    let bars = closedBars(await getBars(m.symbol, m.interval, 5000, true, VAL_MAX_BARS), m.interval);
    if (bars.length < 300) throw new Error(`${k}: мало истории (${bars.length} баров)`);
    const res = await runPine({ code, symbol: m.symbol, interval: m.interval, inputs, barsIn: bars });
    if (!res.strategy) throw new Error(`${k}: скрипт не вернул сделок strategy()`);
    d.strategy.title = d.strategy.title || res.title;
    const src = bars.src || sourceFor(m.symbol), costs = fwCosts(bars, src, spec.costs);
    const raw = res.strategy.closedtrades.filter(t => t.exit_time).map(toVT), kk = pnlScale(raw), cAt = withSpreadAt(costs, bars);
    const trades = raw.map(t => ({ ...t, net: t.profit - tradeCost(t, cAt, kk) }));
    const st = deskStats(trades), reg = byRegime(trades, regimeIndex(bars));
    const sp = bars.map(b => b.spread).filter(x => x > 0);
    const last = Math.floor(bars[bars.length - 1].openTime / 1000);
    d.mk[k] = { symbol: m.symbol, interval: m.interval, src, histFrom: Math.floor(bars[Math.max(0, bars.length - 1500)].openTime / 1000), lastBar: last, lastStub: last,
      base: { ...st, bars: bars.length, from: Math.floor(bars[0].openTime / 1000), to: last, byReg: reg }, usualSpread: sp.length ? medianOf(sp) : null, commPct: costs.commPct || 0, error: null };
  }
  if (cfg.mode === 'mt5demo') { try { const ti = await mt5Call('trade_info', { symbol: realMT5(cfg.markets[0].symbol) }, 15000); d.account = { start: ti.account.equity, balance: ti.account.balance, currency: ti.account.currency || 'USD', mt5: true }; } catch { /* first tick */ } }
  d.day = { key: deskDayKey(nowS()), startEq: d.account.balance, pnl: 0, trades: 0, halted: false };
  d.equity.push([nowS(), d.account.balance]);
  DK.desks.set(id, d);
  const modeTxt = { signals: 'сигналы в Telegram', paper: `бумажный счёт ${d.account.start} USD`, mt5demo: `MT5 демо ${d.broker}` }[cfg.mode];
  dkEmit(d, 'chief', 'ok', `Деск собран: «${d.strategy.title}», ${cfg.markets.map(mkKey).join(', ')}, режим — ${modeTxt}. Риск ${cfg.risk.riskPct}% на сделку, до ${cfg.risk.maxOpen} позиций.`);
  for (const mk of Object.values(d.mk)) dkEmit(d, 'analyst', 'ok', `${mk.symbol} ${mk.interval}: бэктест ${mk.base.n} сделок, PF ${mk.base.pf ?? '—'}, винрейт ${mk.base.win ?? '—'}%, итог ${moneyF(mk.base.net)} после издержек — с этим буду сравнивать каждый сетап.`);
  dkSave(d);
  console.log(`desk: created ${id} "${d.name}" ${cfg.mode} ${cfg.markets.map(mkKey).join(', ')}`);
  dkTelegram(d, `Запущен: ${htmlEsc(d.strategy.title)} · ${htmlEsc(cfg.markets.map(mkKey).join(', '))} · ${htmlEsc(modeTxt)}`);
  return d;
}

// ───── equity / day
function dkEquity(d) {
  if (d.cfg.mode === 'mt5demo') return d.account.equity ?? d.account.balance;
  return deskEquityOf(d.account.balance, d.positions, p => p.last ?? p.entry);
}
function dkDay(d) {
  const k = deskDayKey(dkNow(d));
  if (!d.day || d.day.key !== k) {
    const eq = dkEquity(d);
    if (d.day) dkEmit(d, 'chief', 'ok', `Новый день ${k}: вчера ${d.day.trades} входов, итог дня ${moneyF(d.day.pnl)}.${d.day.halted ? ' Дневной стоп снят.' : ''}`);
    d.day = { key: k, startEq: eq, pnl: 0, trades: 0, halted: false };
  }
}
function dkRecordClose(d, p, exitPrice, why, t, netOverride) {
  const gross = deskPnlOf(p, exitPrice), comm = deskCommOf(p, exitPrice);
  const net = Number.isFinite(netOverride) ? netOverride : gross - comm;
  const c = { ...p, exit: exitPrice, xt: t, why, net: +net.toFixed(2), r: p.riskMoney > 0 ? +(net / p.riskMoney).toFixed(2) : null };
  d.positions = d.positions.filter(x => x.id !== p.id);
  d.closed.push(c); if (d.closed.length > 2000) d.closed.splice(0, d.closed.length - 2000);
  if (d.cfg.mode !== 'mt5demo') d.account.balance = +(d.account.balance + net).toFixed(2);
  d.day.pnl = +(d.day.pnl + net).toFixed(2);
  const st = { dayStartEquity: d.day.startEq, dayPnl: d.day.pnl };
  if (!d.day.halted && deskDailyHalt(d.cfg, st)) { d.day.halted = true; dkEmit(d, 'risk', 'bad', `Дневной убыток ${moneyF(d.day.pnl)} — лимит ${d.cfg.risk.dailyLossPct}% достигнут. Новых входов сегодня не будет, открытые позиции ведём до выхода.`); dkTelegram(d, `⛔ Дневной лимит убытка: ${moneyF(d.day.pnl)}. Новых входов сегодня не будет.`); }
  const verb = net >= 0 ? 'ok' : 'warn';
  dkEmit(d, 'executor', verb, `Закрыта ${SIDE_RU[p.side]} ${p.symbol} (${DESK_EXIT_RU[why] || why}) по ${pxF(p.symbol, exitPrice)}: ${moneyF(net)}${c.r !== null ? ` (${c.r >= 0 ? '+' : ''}${c.r}R)` : ''}.`, { symbol: p.symbol, kind: 'exit', net: c.net, sid: p.sid });
  dkTelegram(d, `${net >= 0 ? '✅' : '🔻'} Выход ${SIDE_RU[p.side]} <b>${htmlEsc(p.symbol)}</b> (${htmlEsc(DESK_EXIT_RU[why] || why)}) по ${pxF(p.symbol, exitPrice)} · ${moneyF(net)}`);
  { const su = (d.setups || []).find(x => x.id === p.sid); if (su) su.result = { net: c.net, r: c.r, why, exit: exitPrice, xt: t }; }
  dkPush(d, 'trade', { kind: 'exit', trade: c });
  return c;
}

// ───── MT5 demo: what the broker closed (SL/TP hit on the server), account equity
async function dkSyncMT5(d) {
  if (!MT5.ready) { if (!(await startMT5())) return; }
  const acc = await mt5Call('account', {}, 10000).catch(() => null);
  if (acc && d.broker && acc.server && acc.server !== d.broker) { d.state = 'paused'; d.lastError = `счёт в терминале сменился: ${d.broker} → ${acc.server}`; dkEmit(d, 'chief', 'bad', `Пауза: ${d.lastError}. Позиции на старом счёте деск больше не ведёт.`); return; }
  const list = await mt5Call('positions', { magic: d.magic }, 10000);
  const open = new Map(list.map(p => [p.ticket, p]));
  for (const p of [...d.positions]) {
    const b = open.get(p.ticket);
    if (b) { p.last = b.price_current; p.profit = b.profit + b.swap; if (b.sl !== p.sl || b.tp !== p.tp) { p.sl = b.sl || null; p.tp = b.tp || null; } continue; }
    // gone on the broker's side: find its exit deal
    let deals = []; try { deals = await mt5Call('deals', { position: p.ticket }, 10000); } catch { /* retry next tick */ continue; }
    const outs = deals.filter(x => x.entry === 1 || x.entry === 3);
    if (!outs.length) continue;
    const net = deals.reduce((s, x) => s + (x.profit || 0) + (x.commission || 0) + (x.swap || 0) + (x.fee || 0), 0);
    const last = outs[outs.length - 1], why = last.reason === 4 ? 'sl' : last.reason === 5 ? 'tp' : p.closing ? p.closing : 'broker'; // DEAL_REASON_SL = 4, DEAL_REASON_TP = 5
    dkRecordClose(d, p, last.price, why, Math.floor((last.time - (MT5.offset || 0))), net);
  }
  const ti = await mt5Call('trade_info', { symbol: realMT5(d.cfg.markets[0].symbol) }, 10000).catch(() => null);
  if (ti && ti.account) {
    if (!ti.account.demo) { d.state = 'paused'; d.lastError = 'терминал переключён на не-демо счёт'; dkEmit(d, 'risk', 'bad', 'Пауза: терминал сейчас на реальном счёте. Деск торгует только на демо.'); return; }
    d.account.balance = ti.account.balance; d.account.equity = ti.account.equity;
  }
}

// ───── paper: stop / target on live quotes
async function dkPaperQuotes(d) {
  if (!d.positions.length) return;
  const qs = await getQuotes(d.positions.map(p => p.symbol), 2000);
  const by = new Map(qs.filter(Boolean).map(q => [q.symbol, q]));
  for (const p of [...d.positions]) {
    const q = by.get(p.symbol); if (!q || q.error) continue;
    const qq = { bid: q.bid ?? q.price, ask: q.ask ?? (q.price + (d.mk[`${p.symbol}|${p.interval}`]?.usualSpread || 0)) };
    p.last = p.side === 'long' ? qq.bid : qq.ask;
    const x = deskQuoteExit(p, qq);
    if (x) dkRecordClose(d, p, x.price, x.why, dkNow(d));
  }
}

// ───── one market, one new closed bar: the whole pipeline
async function dkMarket(d, k, sim = null) {
  const mk = d.mk[k], m = { symbol: mk.symbol, interval: mk.interval };
  const tf = (INTERVALS[m.interval] || 60) * 1000;
  if (!sim && Date.now() < mk.lastBar * 1000 + 2 * tf + 1500) return false; // the next bar hasn't closed yet
  const { closed, forming, src } = sim || await dkBars(d, mk, m);
  if (closed.length < 100) throw new Error('мало баров');
  const last = closed[closed.length - 1], newLast = Math.floor(last.openTime / 1000);
  if (newLast <= mk.lastBar) return false;
  const gap = newLast - mk.lastBar > tf / 1000 * 1.5;
  // paper: stops / targets inside the bars that closed since the last look (quotes may have missed a spike)
  if (d.cfg.mode !== 'mt5demo') for (const p of [...d.positions].filter(p => p.symbol === m.symbol && p.interval === m.interval)) {
    for (const b of closed) {
      const bt = Math.floor(b.openTime / 1000); if (bt < p.et || bt <= (p.checkedTo || 0)) continue;
      const x = deskBarExit(p, b, p.side === 'short' ? (b.spread || mk.usualSpread || 0) : 0); p.checkedTo = bt;
      if (x) { dkRecordClose(d, p, x.price, x.why, bt + tf / 1000); break; }
    }
  }
  const stubOpen = forming && forming.openTime === last.openTime + tf ? forming.open : last.close;
  const stub = deskStubBar(last, tf, stubOpen), stubT = Math.floor(stub.openTime / 1000);
  dkEmit(d, 'scanner', 'work', `${k}: бар ${fmtUtc(newLast)} закрыт — прогоняю «${d.strategy.title}»`, { symbol: m.symbol, quiet: true });
  const res = await runPine({ code: d.strategy.code, symbol: m.symbol, interval: m.interval, inputs: d.strategy.inputs, barsIn: [...closed, stub] });
  if (!res.strategy) throw new Error('скрипт не вернул strategy()');
  const act = deskStubActions(res.strategy, stubT);
  // entries on bars that closed while the app was off: never traded late
  if (gap) for (const x of deskMissed(res.strategy, mk.lastStub, newLast + 1)) dkEmit(d, 'scanner', 'warn', `${k}: сигнал ${SIDE_RU[x.side]} от ${fmtUtc(x.t)} пропущен — Lab был закрыт, поздно входить`, { symbol: m.symbol });
  // the strategy's own exits: at the stub (market exits / reversals) and inside closed bars (stop/limit, trailing) — paper copies them
  if (d.cfg.risk.followExits) {
    const mine = d.positions.filter(p => p.symbol === m.symbol && p.interval === m.interval && p.srcKey);
    for (const x of act.exits) {
      const p = mine.find(q => q.srcKey === x.key); if (!p || !d.positions.includes(p)) continue;
      dkEmit(d, 'scanner', 'warn', `${k}: стратегия закрывает ${SIDE_RU[p.side]} (${x.exitId || 'выход'})`, { symbol: m.symbol });
      await dkClose(d, p, act.entries.some(e => e.side !== p.side) ? 'reverse' : 'strategy', stubOpen);
    }
    if (d.cfg.mode !== 'mt5demo') for (const x of deskExitsSince(res.strategy, mine.filter(p => d.positions.includes(p)).map(p => p.srcKey), mk.lastStub)) {
      const p = d.positions.find(q => q.srcKey === x.key); if (!p || x.t >= stubT) continue;
      dkRecordClose(d, p, x.price, 'strategy', x.t);
    }
  }
  if (!act.entries.length) dkEmit(d, 'scanner', 'idle', `${k}: на баре ${fmtUtc(newLast)} сигналов нет`, { symbol: m.symbol, quiet: true });
  for (const e of act.entries) await dkEntry(d, mk, m, e, { closed, res, stub, stubT, newLast, src });
  mk.lastBar = newLast; mk.lastStub = stubT; mk.error = null;
  if (closed.length > 0) { const sp = closed.slice(-500).map(b => b.spread).filter(x => x > 0); if (sp.length) mk.usualSpread = medianOf(sp); }
  return true;
}

async function dkEntry(d, mk, m, e, { closed, res, stub, stubT, newLast }) {
  const k = mkKey(m), side = e.side, fill = stub.open, cfg = d.cfg;
  // one setup = one card in the journal: every agent's step on this signal, the chief's decision, later the trade's result
  const sid = 's' + dkNow(d).toString(36) + Math.random().toString(36).slice(2, 5);
  const su = { id: sid, t: dkNow(d), symbol: m.symbol, interval: m.interval, side, fill, steps: [], decision: null };
  d.setups = d.setups || []; d.setups.push(su); if (d.setups.length > 150) d.setups.splice(0, d.setups.length - 150);
  const em = (agent, state, text, extra = {}) => dkEmit(d, agent, state, text, { symbol: m.symbol, ...extra, sid });
  em('scanner', 'ok', `${k}: сигнал ${SIDE_RU[side]} на закрытии бара ${fmtUtc(newLast)}, вход по открытию следующего (~${pxF(m.symbol, fill)})`, { symbol: m.symbol, kind: 'setup', side });
  const why = [];
  // stop / target
  const mintick = Math.pow(10, -digitsFor(m.symbol, fill));
  const strat = deskStrategyBracket({ pending: res.strategy.pending || [], series: res.series || [], entryId: e.entryId, side, fill, mintick, signalT: newLast });
  const atr = deskAtrLast(closed.slice(-300));
  const br = deskResolveBracket({ risk: cfg.risk, side, fill, atr, strat });
  if (br.error) why.push(br.error);
  // analyst: the regime now vs how the strategy did in it on history
  const rg = regimeIndex(closed.concat([stub]));
  const an = deskAnalystScore(rg ? rg(stubT) : null, mk.base.byReg, 15, mk.base.n);
  const anState = an.score === null ? 'idle' : an.score >= 1.3 ? 'ok' : an.score >= 1 ? 'work' : 'warn';
  em('analyst', anState, `${m.symbol}: ${an.text}`, { symbol: m.symbol, score: an.score });
  if (cfg.analyst.minPf > 0 && an.score !== null && an.score < cfg.analyst.minPf) why.push(`аналитик: в этом режиме бэктест слабый (${an.score} < ${cfg.analyst.minPf})`);
  // calendar
  const cur = deskCurrenciesOf(m.symbol);
  const cb = deskCalendarBlock(DK.news.cal, cur, dkNow(d), cfg.news);
  if (cb) { why.push(`новости: ${cb.country} «${cb.title}» ${cb.minutes >= 0 ? `через ${cb.minutes} мин` : `${-cb.minutes} мин назад`}`); em('calendar', 'bad', `${m.symbol}: пауза — ${cb.country} «${cb.title}» (${cb.impact}) ${cb.minutes >= 0 ? `через ${cb.minutes} мин` : `${-cb.minutes} мин назад`}`, { symbol: m.symbol }); }
  else if (cfg.news.calendar) { const nx = deskNextEvents(DK.news.cal, cur, dkNow(d), cfg.news.impact, 1)[0]; em('calendar', 'ok', `${m.symbol}: важных новостей рядом нет${nx ? `; ближайшая — ${nx.country} «${nx.title}» ${fmtUtc(nx.t)}` : ''}`, { symbol: m.symbol }); }
  // headline mood
  if (cfg.news.headlines) {
    const ak = deskAssetKey(m.symbol), md = DK.news.mood && DK.news.mood.assets && DK.news.mood.assets[ak];
    if (md) {
      const mb = deskMoodBlock(DK.news.mood, ak, side, cfg.news);
      em('news', mb ? 'bad' : md.score * (side === 'long' ? 1 : -1) < -0.2 ? 'warn' : 'ok', `${ak}: настроение заголовков ${md.score >= 0 ? '+' : ''}${md.score} — ${md.why || '—'}${cfg.news.moodFilter ? '' : ' (только для информации)'}`, { symbol: m.symbol });
      if (mb) why.push(`заголовки против ${SIDE_RU[side]}: ${mb.score}`);
    } else em('news', 'idle', `${ak}: оценки настроения пока нет`, { symbol: m.symbol, quiet: true });
  }
  // risk manager
  let spreadNow = null;
  if (mk.src === 'mt5' && !d._sim) { try { const q = (await getQuotes([m.symbol], 1500))[0]; if (q && q.ask > 0 && q.bid > 0) spreadNow = q.ask - q.bid; } catch { /* no quote */ } }
  dkDay(d);
  const rc = deskRiskCheck(cfg, { halted: d.day.halted, dayTrades: d.day.trades, open: d.positions, dayStartEquity: d.day.startEq, dayPnl: d.day.pnl }, { symbol: m.symbol, now: dkNow(d), spread: spreadNow, usualSpread: mk.usualSpread });
  em('risk', rc.ok ? 'ok' : 'bad', rc.ok ? `${m.symbol}: лимиты в норме (позиций ${d.positions.length}/${cfg.risk.maxOpen}, входов сегодня ${d.day.trades}/${cfg.risk.maxTradesDay})` : `${m.symbol}: ${rc.why.join('; ')}`, { symbol: m.symbol });
  why.push(...rc.why);
  // treasurer
  let size = null;
  if (br.sl !== null) {
    try {
      const spec = await dkSpec(m.symbol, fill);
      size = deskSize({ equity: dkEquity(d), riskPct: cfg.risk.riskPct, entry: fill, sl: br.sl, spec, allowMinLot: cfg.risk.allowMinLot });
      size.spec = spec;
      if (size.ok) em('treasurer', 'ok', `${m.symbol}: стоп ${pxF(m.symbol, br.sl)} (${br.slFrom}), ${br.tp !== null ? `тейк ${pxF(m.symbol, br.tp)} (${br.tpFrom})` : 'без тейка'} → объём ${size.qty} ${size.units === 'lot' ? 'лота' : 'ед.'}, риск ${size.riskMoney} USD (${size.riskPctReal}%)`, { symbol: m.symbol });
      else { em('treasurer', 'bad', `${m.symbol}: ${size.why}`, { symbol: m.symbol }); why.push(size.why); }
    } catch (err) { why.push(`казначей: ${err.message}`); em('treasurer', 'bad', `${m.symbol}: ${err.message}`, { symbol: m.symbol }); }
  }
  // chief
  if (why.length) {
    em('chief', 'bad', `Пропуск ${SIDE_RU[side]} ${m.symbol}: ${why.join('; ')}`, { symbol: m.symbol, kind: 'skip', side });
    su.decision = 'skip'; su.why = why;
    if (cfg.mode === 'signals') dkTelegram(d, `⏭ Сигнал ${SIDE_RU[side]} <b>${htmlEsc(m.symbol)}</b> ${htmlEsc(m.interval)} пропущен: ${htmlEsc(why.join('; '))}`);
    return;
  }
  em('chief', 'ok', `Входим ${SIDE_RU[side]} ${m.symbol} ${size.qty} ${size.units === 'lot' ? 'лота' : 'ед.'}`, { symbol: m.symbol, kind: 'go', side });
  Object.assign(su, { decision: 'go', sl: br.sl, tp: br.tp, qty: size.qty, units: size.units, riskMoney: size.riskMoney });
  const pos = await dkOpen(d, mk, m, { sid, side, fill, sl: br.sl, tp: br.tp, qty: size.qty, spec: size.spec, riskMoney: size.riskMoney, srcKey: e.key, stubT, analyst: an.score, slFrom: br.slFrom, tpFrom: br.tpFrom });
  if (pos) { su.pid = pos.id; su.entry = pos.entry; } else su.decision = 'fail';
}

// ───── executor
async function dkOpen(d, mk, m, o) {
  const k = mkKey(m), p = { id: 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), symbol: m.symbol, interval: m.interval, side: o.side, qty: o.qty, sl: o.sl, tp: o.tp,
    valuePerUnit: o.spec.valuePerUnit, units: o.spec.units, riskMoney: o.riskMoney, srcKey: o.srcKey, sid: o.sid, et: o.stubT, checkedTo: o.stubT - 1, commPct: mk.commPct || 0, analyst: o.analyst };
  if (d.cfg.mode === 'mt5demo') {
    const r = await mt5Call('order', { symbol: realMT5(m.symbol), side: o.side === 'long' ? 'buy' : 'sell', volume: o.qty, sl: o.sl, tp: o.tp, magic: d.magic, comment: `Desk ${d.id.slice(-6)}`, deviation: 30 }, 20000).catch(e => ({ error: e.message }));
    if (r.error || !r.done) {
      const msg = r.error || `retcode ${r.retcode}: ${r.comment}`;
      dkEmit(d, 'executor', 'bad', `${k}: ордер не прошёл — ${msg}`, { symbol: m.symbol, sid: o.sid });
      dkTelegram(d, `⚠️ MT5 демо: ордер ${SIDE_RU[o.side]} ${htmlEsc(m.symbol)} не прошёл — ${htmlEsc(msg)}`);
      return null;
    }
    Object.assign(p, { ticket: r.position ? r.position.ticket : r.order, entry: r.price || r.request_price, qty: r.volume || o.qty, sl: r.position ? (r.position.sl || null) : o.sl, tp: r.position ? (r.position.tp || null) : o.tp });
  } else {
    let ask = null, bid = null;
    if (!d._sim) try { const q = (await getQuotes([m.symbol], 1500))[0]; if (q && !q.error) { bid = q.bid ?? q.price; ask = q.ask ?? null; } } catch { /* no quote */ }
    const sp = Number.isFinite(ask) && Number.isFinite(bid) && ask > bid ? ask - bid : (mk.usualSpread || 0);
    const ref = Number.isFinite(bid) ? bid : o.fill;
    p.entry = o.side === 'long' ? ref + sp : ref; // Bid bars: a long pays the spread on entry, a short on exit
    p.last = p.entry;
    p.entryComm = deskCommOf(p, p.entry);
    if (p.entryComm) d.account.balance = +(d.account.balance - p.entryComm).toFixed(2);
  }
  d.positions.push(p); d.day.trades++;
  const what = d.cfg.mode === 'signals' ? 'Сигнал' : d.cfg.mode === 'paper' ? 'Бумага' : 'MT5 демо';
  dkEmit(d, 'executor', 'ok', `${what}: ${SIDE_RU[p.side]} ${m.symbol} ${p.qty} ${p.units === 'lot' ? 'лота' : 'ед.'} по ${pxF(m.symbol, p.entry)}, стоп ${pxF(m.symbol, p.sl)}, тейк ${pxF(m.symbol, p.tp)}${p.ticket ? `, тикет #${p.ticket}` : ''}`, { symbol: m.symbol, kind: 'entry', side: p.side, sid: o.sid });
  dkTelegram(d, `${d.cfg.mode === 'signals' ? '📣 Сигнал' : d.cfg.mode === 'paper' ? '📄 Бумага' : '🧪 MT5 демо'}: <b>${SIDE_RU[p.side]} ${htmlEsc(m.symbol)}</b> ${htmlEsc(m.interval)}\nВход ~${pxF(m.symbol, p.entry)} · SL ${pxF(m.symbol, p.sl)} · TP ${pxF(m.symbol, p.tp)}\nОбъём ${p.qty} ${p.units === 'lot' ? 'лота' : 'ед.'} · риск ${p.riskMoney} USD (${d.cfg.risk.riskPct}%)`);
  dkPush(d, 'trade', { kind: 'entry', trade: p });
  return p;
}
async function dkClose(d, p, why, refPrice) {
  if (d.cfg.mode === 'mt5demo') {
    p.closing = why;
    const r = await mt5Call('close', { ticket: p.ticket, magic: d.magic, deviation: 30 }, 20000).catch(e => ({ error: e.message }));
    if (r.error && /^NOPOS/.test(r.error)) { await dkSyncMT5(d); return; }
    if (r.error || !r.done) { dkEmit(d, 'executor', 'bad', `${p.symbol}: закрыть #${p.ticket} не удалось — ${r.error || `retcode ${r.retcode}: ${r.comment}`}`, { symbol: p.symbol }); return; }
    await dkSyncMT5(d);
    return;
  }
  let px = refPrice;
  if (!d._sim) try { const q = (await getQuotes([p.symbol], 1500))[0]; if (q && !q.error) px = p.side === 'long' ? (q.bid ?? q.price) : (q.ask ?? q.price + (d.mk[`${p.symbol}|${p.interval}`]?.usualSpread || 0)); } catch { /* bar price */ }
  dkRecordClose(d, p, px, why, dkNow(d));
}

// ───── the loop
async function deskTick() {
  if (DK.busy) return; DK.busy = true;
  try {
    for (const d of DK.desks.values()) {
      if (d.state !== 'running') continue;
      try {
        dkDay(d);
        if (d.cfg.mode === 'mt5demo') await dkSyncMT5(d); else await dkPaperQuotes(d);
        if (d.state !== 'running') { dkSave(d); continue; }
        let changed = false;
        for (const k of Object.keys(d.mk)) {
          try { if (await dkMarket(d, k)) changed = true; }
          catch (e) { const msg = String(e.message || e).slice(0, 200); if (d.mk[k].error !== msg) dkEmit(d, 'scanner', 'bad', `${k}: ${msg}`); d.mk[k].error = msg; }
        }
        const eq = dkEquity(d), last = d.equity[d.equity.length - 1];
        if (!last || nowS() - last[0] >= 300 || changed || Math.abs(eq - last[1]) > Math.max(1, Math.abs(last[1]) * 0.002)) { d.equity.push([nowS(), +eq.toFixed(2)]); if (d.equity.length > 5000) d.equity.splice(0, d.equity.length - 5000); }
        d.lastError = null; dkSave(d);
        dkPush(d, 'state', deskView(d));
      } catch (e) { d.lastError = String(e.message || e).slice(0, 200); dkSave(d); }
    }
  } finally { DK.busy = false; }
}
setInterval(deskTick, Number(process.env.QL_DESK_MS) > 0 ? Number(process.env.QL_DESK_MS) : 5000);

// ───── news: calendar (hourly), headlines (every 10 min), mood (Claude haiku, every N min when there are new headlines)
const deskNeedsNews = () => [...DK.desks.values()].filter(d => d.state === 'running');
async function deskNewsTick(force = {}) {
  if (DK.newsBusy || CFG.mock) return; DK.newsBusy = true;
  try {
    const live = deskNeedsNews();
    if (!live.length && !force.any) return;
    const N = DK.news;
    if ((force.cal || live.some(d => d.cfg.news.calendar)) && (force.cal || Date.now() - N.calAt > 60 * 60000)) {
      try {
        const r = await fetch('https://nfs.faireconomy.media/ff_calendar_thisweek.json', { signal: AbortSignal.timeout(12000), headers: { 'user-agent': 'PandichLab/desk' } });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        N.cal = deskParseCalendar(await r.json()); N.calAt = Date.now(); N.calErr = null; dkSaveNews();
        for (const d of live) if (d.cfg.news.calendar) dkEmit(d, 'calendar', 'ok', `Календарь обновлён: ${N.cal.filter(e => e.impact === 'High').length} важных событий на неделе`, { quiet: true });
      } catch (e) { N.calErr = e.message; N.calAt = Date.now() - 50 * 60000; for (const d of live) if (d.cfg.news.calendar) dkEmit(d, 'calendar', 'warn', `Календарь недоступен: ${e.message}`, { quiet: true }); }
    }
    const feeds = [...new Set(live.filter(d => d.cfg.news.headlines).flatMap(d => d.cfg.news.feeds))];
    if (feeds.length && (force.heads || Date.now() - N.headsAt > 10 * 60000)) {
      const got = [];
      await Promise.all(feeds.map(async u => {
        try { const r = await fetch(u, { signal: AbortSignal.timeout(12000), headers: { 'user-agent': 'Mozilla/5.0 PandichLab/desk' } }); if (!r.ok) throw new Error(`HTTP ${r.status}`); got.push(...deskParseRss(await r.text(), new URL(u).hostname)); N.headErr[u] = null; }
        catch (e) { N.headErr[u] = e.message; }
      }));
      const seen = new Set(), merged = [];
      for (const h of [...got, ...N.heads]) { const key = h.title.toLowerCase(); if (seen.has(key)) continue; seen.add(key); if (!h.t || h.t > nowS() - 36 * 3600) merged.push(h); }
      merged.sort((a, b) => (b.t || 0) - (a.t || 0));
      const fresh = merged.filter(h => !N.heads.some(x => x.title === h.title)).length;
      N.heads = merged.slice(0, 200); N.headsAt = Date.now(); dkSaveNews();
      for (const d of live) if (d.cfg.news.headlines) dkEmit(d, 'news', 'work', `Ленты: ${got.length} заголовков, новых ${fresh}${Object.values(N.headErr).some(Boolean) ? `; недоступно: ${Object.entries(N.headErr).filter(([, v]) => v).map(([u]) => new URL(u).hostname).join(', ')}` : ''}`, { quiet: true });
    }
    const every = Math.min(...live.filter(d => d.cfg.news.headlines).map(d => d.cfg.news.moodEvery), Infinity);
    if (Number.isFinite(every) && N.heads.length && !N.moodBusy && (force.mood || Date.now() - N.moodAt > every * 60000) && (force.mood || !N.mood || N.heads.some(h => (h.t || 0) * 1000 > N.moodAt))) {
      const keys = [...new Set(live.flatMap(d => d.cfg.markets.map(m => deskAssetKey(m.symbol))))];
      N.moodBusy = true;
      try {
        const prompt = deskMoodPrompt(N.heads.filter(h => !h.t || h.t > nowS() - 12 * 3600).slice(0, 60), keys);
        const r = await runClaudeCli(['-p', '--output-format', 'json', '--model', 'haiku', '--setting-sources', 'project,local', '--permission-mode', 'dontAsk'], { timeout: 180000, cwd: path.join(HOME, 'agent', 'work'), input: prompt });
        let j = null; try { j = JSON.parse(String(r.out).trim().split(/\r?\n/).pop()); } catch { /* not json */ }
        const mood = j && !j.is_error ? deskParseMood(j.result, keys) : null;
        if (!mood) throw new Error(j && j.result ? String(j.result).slice(0, 160) : (r.err || `exit ${r.code}`).slice(0, 160));
        N.mood = { ...mood, t: nowS(), headlines: Math.min(60, N.heads.length) }; N.moodAt = Date.now(); N.moodErr = null; dkSaveNews();
        for (const d of live) if (d.cfg.news.headlines) { const mine = d.cfg.markets.map(m => deskAssetKey(m.symbol)).filter((x, i, a) => a.indexOf(x) === i).map(x => N.mood.assets[x] ? `${x} ${N.mood.assets[x].score >= 0 ? '+' : ''}${N.mood.assets[x].score}` : `${x} —`).join(', '); dkEmit(d, 'news', 'ok', `Настроение заголовков: ${mine}. ${N.mood.summary}`); }
      } catch (e) { N.moodErr = e.message; N.moodAt = Date.now() - Math.max(0, every - 10) * 60000; for (const d of live) if (d.cfg.news.headlines) dkEmit(d, 'news', 'warn', `Оценка настроения не удалась: ${e.message}`, { quiet: true }); }
      finally { N.moodBusy = false; }
    }
  } finally { DK.newsBusy = false; }
}
setInterval(() => deskNewsTick().catch(e => console.log(`desk news: ${e.message}`)), 60000);
setTimeout(() => deskNewsTick().catch(() => {}), 15000);

function deskView(d, full = false) {
  const eq = dkEquity(d), st = deskStats(d.closed);
  const v = { id: d.id, name: d.name, state: d.state, mode: d.cfg.mode, created: d.created, title: d.strategy.title, markets: d.cfg.markets, broker: d.broker, lastError: d.lastError,
    balance: d.account.balance, equity: +eq.toFixed(2), start: d.account.start, open: d.positions.length, day: d.day, stats: st, agents: d.agents || {} };
  if (full) {
    Object.assign(v, { cfg: d.cfg, positions: d.positions, closed: d.closed.slice(-200), equityCurve: d.equity.slice(-1500), log: (d.log || []).slice(-250), setups: (d.setups || []).slice(-60), magic: d.cfg.mode === 'mt5demo' ? d.magic : undefined,
      mk: Object.fromEntries(Object.entries(d.mk).map(([k, x]) => [k, { symbol: x.symbol, interval: x.interval, src: x.src, lastBar: x.lastBar, base: x.base, error: x.error }])),
      strategy: { title: d.strategy.title, source: d.strategy.source, inputs: d.strategy.inputs },
      news: deskNewsView(d) });
  }
  return v;
}
function deskNewsView(d) {
  const N = DK.news, keys = [...new Set(d.cfg.markets.map(m => deskAssetKey(m.symbol)))], cur = [...new Set(d.cfg.markets.flatMap(m => deskCurrenciesOf(m.symbol)))];
  return { calAt: N.calAt, calErr: N.calErr, next: deskNextEvents(N.cal, cur, nowS(), d.cfg.news.impact.length ? d.cfg.news.impact : ['High'], 6), headsAt: N.headsAt, heads: N.heads.slice(0, 25),
    feedsErr: Object.fromEntries(Object.entries(N.headErr).filter(([u]) => d.cfg.news.feeds.includes(u))), mood: N.mood ? { t: N.mood.t, summary: N.mood.summary, assets: Object.fromEntries(keys.filter(k => N.mood.assets[k]).map(k => [k, N.mood.assets[k]])) } : null, moodErr: N.moodErr };
}
function deskSummary() {
  const list = [...DK.desks.values()];
  if (!list.length) return 'No desks yet.';
  return list.map(d => { const v = deskView(d); return `${d.id} "${d.name}" ${v.state} ${v.mode} ${d.cfg.markets.map(mkKey).join(', ')} — equity ${v.equity} (start ${v.start}), open ${v.open}, closed ${v.stats.n} trades, win ${v.stats.win ?? '—'}%, PF ${v.stats.pf ?? '—'}, net ${v.stats.net}${d.lastError ? `; error: ${d.lastError}` : ''}`; }).join('\n');
}

// ───────── research sessions: several entry ideas, each formulated BEFORE testing, one shared trial count ─────────
const RESEARCH_DIR = path.join(DATA_DIR, 'research'); fs.mkdirSync(RESEARCH_DIR, { recursive: true });
const RS = new Map();
function rsLoad(id) {
  if (RS.has(id)) return RS.get(id);
  try { const r = JSON.parse(fs.readFileSync(path.join(RESEARCH_DIR, `${id}.json`), 'utf8')); RS.set(id, r); return r; } catch { return null; }
}
const rsSave = r => { r.updated = Date.now(); try { fs.writeFileSync(path.join(RESEARCH_DIR, `${r.id}.json`), JSON.stringify(r, null, 1)); } catch (e) { console.log(`research: cannot save: ${e.message}`); } };
const rsSafe = x => String(x || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 40);
function rsList() {
  let files = []; try { files = fs.readdirSync(RESEARCH_DIR).filter(f => /^r[a-z0-9]+\.json$/.test(f)); } catch { /* none */ }
  return files.map(f => rsLoad(f.slice(0, -5))).filter(Boolean).sort((a, b) => b.created - a.created).slice(0, 50)
    .map(r => ({ id: r.id, created: r.created, goal: r.goal, symbol: r.symbol, interval: r.interval, ideas: r.ideas.length, done: r.ideas.filter(i => i.status === 'done').length, best: r.ideas.reduce((m, i) => (i.verdict && ['forward', 'check'].includes(i.verdict.code) ? m + 1 : m), 0), trials: r.trials }));
}
const TESTABLE = { yes: 'yes', not_yet: 'not_yet', no: 'no' };
function rsIdea(x, k) {
  return { id: rsSafe(x.id) || `I${k + 1}`, name: String(x.name || x.title || `Идея ${k + 1}`).slice(0, 120), mechanism: String(x.mechanism || '').slice(0, 600), entry: String(x.entry || '').slice(0, 600),
    exit: String(x.exit || '').slice(0, 400), refute: String(x.refute || x.refutation || '').slice(0, 400), testable: TESTABLE[x.testable] || 'yes', note: String(x.note || '').slice(0, 300),
    parent: rsSafe(x.parent), why: String(x.why || '').slice(0, 400), lessons: [],
    status: TESTABLE[x.testable] && x.testable !== 'yes' ? 'skipped' : 'planned', verdict: null, metrics: null, title: '', job: null };
}
// hypothesis journal (RD-Agent(Q)-style loop: hypothesis → test → lesson → next hypothesis), every entry stamped with the shared trial count
function rsLog(r, kind, idea, text) { (r.log ||= []).push({ at: Date.now(), kind, idea: idea || '', text: String(text || '').slice(0, 500), trials: r.trials }); if (r.log.length > 200) r.log = r.log.slice(-200); }
// a finished validation inside a research session → store the report and the idea's key numbers
function rsRecord(r, ideaId, job, title) {
  const it = r.ideas.find(i => i.id === ideaId); if (!it) return;
  const rep = job.report, R = rep.region;
  try { fs.writeFileSync(path.join(RESEARCH_DIR, `${r.id}__${it.id}.json`), JSON.stringify(rep)); } catch { /* disk */ }
  it.status = 'done'; it.title = title; it.job = job.id; it.verdict = { code: rep.verdict.code, title: rep.verdict.title };
  it.metrics = { cells: rep.grid.total, trials: rep.trials, bars: rep.bars.count, regionMean: R ? R.mean : null, regionSE: R ? R.se : null, regionSize: R ? R.size : 0,
    dsr: rep.dsr ? rep.dsr.deflated : null, dsrP: rep.dsr ? rep.dsr.prob : null, wfOOS: rep.wf.oosSharpe, wfe: rep.wf.wfe, posFolds: `${rep.wf.posFolds}/${rep.wf.n}`, pbo: rep.cpcv ? rep.cpcv.pbo : null, cpcvMedian: rep.cpcv ? rep.cpcv.pathMedian : null,
    trades: rep.center ? rep.center.n : 0, net: rep.center ? rep.center.net : null, pf: rep.center ? rep.center.pf : null, center: R ? R.center : null,
    gatesFailed: rep.gates.filter(g => g.status === 'fail').map(g => g.label), gatesWarn: rep.gates.filter(g => g.status === 'warn').map(g => g.label) };
  r.trials += job.total; r.byTitle[title] = (r.byTitle[title] || 0) + job.total;
  rsLog(r, 'result', it.id, `${rep.verdict.title}; region Sharpe ${Number.isFinite(it.metrics.regionMean) ? it.metrics.regionMean.toFixed(2) : '—'} ± ${Number.isFinite(it.metrics.regionSE) ? it.metrics.regionSE.toFixed(2) : '—'}, +${job.total} trials`);
  rsSave(r);
}
function rsSummary(r) {
  const f = (x, d = 2) => (Number.isFinite(x) ? x.toFixed(d) : '—'), L = [];
  L.push(`RESEARCH ${r.id}: "${r.goal}" on ${r.symbol} ${r.interval}; total trials across all ideas: ${r.trials}`);
  L.push('id | idea | status | verdict | region Sharpe ± SE | deflated (p) | WF OOS Sharpe, WFE, +folds | CPCV median path, PBO | trades centre | PF');
  for (const i of r.ideas) {
    const m = i.metrics || {};
    L.push(`${i.id} | ${i.name} | ${i.status}${i.status === 'skipped' ? ` (${i.testable}${i.note ? ': ' + i.note : ''})` : ''} | ${i.verdict ? i.verdict.title : '—'} | ${f(m.regionMean)} ± ${f(m.regionSE)} | ${f(m.dsr)} (${f((m.dsrP ?? NaN) * 100, 0)}%) | ${f(m.wfOOS)}, ${f(m.wfe)}, ${m.posFolds || '—'} | ${f(m.cpcvMedian)}, ${f((m.pbo ?? NaN) * 100, 0)}% | ${m.trades ?? '—'} | ${f(m.pf)}`);
    if (i.refute) L.push(`   refutation set in advance: ${i.refute}`);
  }
  const derived = r.ideas.filter(i => i.parent);
  if ((r.log || []).length) {
    L.push('HYPOTHESIS JOURNAL (trials so far → entry):');
    for (const e of r.log) L.push(`  [${e.trials}] ${e.kind}${e.idea ? ' ' + e.idea : ''}: ${e.text}`);
    const noLesson = r.ideas.filter(i => i.status === 'done' && !(i.lessons || []).length).map(i => i.id);
    if (noLesson.length) L.push(`  no lesson recorded yet for: ${noLesson.join(', ')} — node ql.mjs research-note <id> "<what the result says about the mechanism>"`);
  }
  if (derived.length) L.push(`${derived.length} idea(s) were derived from earlier results (${derived.map(i => `${i.id}←${i.parent}`).join(', ')}): they were chosen after seeing data, so treat their numbers with extra suspicion — they are in the shared trial count.`);
  const ok = r.ideas.filter(i => i.verdict && i.verdict.code === 'forward'), chk = r.ideas.filter(i => i.verdict && i.verdict.code === 'check');
  L.push(ok.length ? `Ideas with verdict FORWARD: ${ok.map(i => i.id).join(', ')}` : chk.length ? `No idea passed all gates; NEEDS CHECKS: ${chk.map(i => i.id).join(', ')}` : 'No idea shows a significant edge.');
  L.push('Report honestly: every idea shares one trial count, so do not pick a winner by in-sample numbers. The app shows the table and each report.');
  return L.join('\n');
}

const jobView = j => ({ id: j.id, state: j.state, done: j.done, total: j.total, error: j.error, elapsed: Date.now() - j.startedAt, report: j.state === 'done' ? j.report : undefined });
// short text for Panda: the region, not the maximum
function summarizeValidation(rep) {
  const f = (x, d = 2) => (Number.isFinite(x) ? x.toFixed(d) : '—'), L = [];
  L.push(`VERDICT: ${rep.verdict.title}`);
  L.push(`data: ${rep.meta.symbol} ${rep.meta.interval} from ${rep.meta.src === 'mt5' ? 'MT5' + (rep.meta.broker ? ' ' + rep.meta.broker : '') : rep.meta.src === 'archive' ? 'the Dukascopy archive' : rep.meta.src || '?'}, ${rep.bars.count} bars${rep.meta.barsRequested && rep.bars.count < rep.meta.barsRequested * 0.98 ? ` (requested ${rep.meta.barsRequested} — the data source has no more history${rep.meta.src === 'mt5' ? `; MT5 also limits it by Tools → Options → Charts → Max bars in chart${MT5.maxbars ? ` (now ${MT5.maxbars})` : ''}` : ''})` : ''} ${new Date(rep.bars.from * 1000).toISOString().slice(0, 10)}…${new Date(rep.bars.to * 1000).toISOString().slice(0, 10)}; costs: ${rep.costs.source}, spread ${f(rep.costs.spread, 4)}, slip ${f(rep.costs.slip, 4)}/side, comm ${f(rep.costs.commPct, 3)}%/side`);
  if (rep.meta.dataNote) L.push(`data source: ${rep.meta.dataNote} (the chart itself shows the broker's quotes)`);
  L.push(`grid: ${rep.grid.axes.map(a => `${a.label}=[${a.values.join(',')}]`).join(' × ')} = ${rep.grid.total} runs; trials counted for deflation: ${rep.trials} (incl. ${rep.meta.prevTrials} earlier runs of this strategy on any symbol/timeframe)`);
  if (rep.region) {
    const R = rep.region, C = rep.center;
    L.push(`region: ${R.size} cells${R.edge ? ' (touches grid edge — widen it)' : ''}, mean Sharpe ${f(R.mean)} ± ${f(R.se)}; profitable ${(R.profitableShare * 100).toFixed(0)}% of region, ${(R.gridProfitableShare * 100).toFixed(0)}% of grid`);
    L.push(`centre set (to forward-test, NOT the max): ${JSON.stringify(R.center)} → trades ${C.n}, net ${f(C.net)}, PF ${f(C.pf)}, win ${f(C.win * 100, 0)}%, maxDD ${f(C.dd)}, Sharpe ${f(C.sharpe)}`);
    L.push(`deflated Sharpe: ${f(rep.dsr.S)} − noise ceiling ${f(rep.dsr.sr0)} = ${f(rep.dsr.deflated)} (p ${f(rep.dsr.prob * 100, 0)}%)`);
    L.push(`walk-forward: OOS Sharpe ${f(rep.wf.oosSharpe)}, WFE ${f(rep.wf.wfe)}, positive folds ${rep.wf.posFolds}/${rep.wf.n}`);
    if (rep.cpcv && rep.cpcv.paths.length) L.push(`CPCV (6 groups, 2 test, purged): ${rep.cpcv.paths.length} out-of-sample paths, median Sharpe ${f(rep.cpcv.pathMedian)} [${f(rep.cpcv.pathMin)} … ${f(rep.cpcv.pathMax)}], ${rep.cpcv.positivePaths}/${rep.cpcv.paths.length} paths net positive; PBO ${f(rep.cpcv.pbo * 100, 0)}% for the region (picking the single best cell would give ${f(rep.cpcv.pboBest * 100, 0)}%)`);
    if (rep.mc) L.push(`Monte Carlo: P(loss) ${f(rep.mc.pLoss * 100, 1)}%, DD95 ${f(rep.mc.dd95)}; edge dies at costs ×${f(rep.costs.deathMult)}`);
  }
  L.push('gates:'); for (const g of rep.gates) L.push(`  [${g.status}] ${g.label}: ${g.value}${g.note ? ' — ' + g.note : ''}`);
  L.push('Report this honestly: quote the region mean ± SE and the verdict, never the best cell. The full report is shown to the user in the app.');
  return L.join('\n');
}

// ───────────────────────── LIBRARY (built-in scripts) + TEMPLATES + LAYOUTS ─────────────────────────
function listLibrary() {
  let files = [];
  try { files = fs.readdirSync(CFG.libraryDir).filter(f => f.endsWith('.pine')); } catch { /* none */ }
  return files.map(f => {
    const head = fs.readFileSync(path.join(CFG.libraryDir, f), 'utf8').split('\n').slice(0, 10).join('\n');
    const tag = k => { const m = new RegExp(`^//\\s*@${k}\\s+(.+)$`, 'm').exec(head); return m ? m[1].trim() : ''; };
    return { file: f, name: tag('name') || f.replace(/\.pine$/, ''), category: tag('category') || 'Разное', desc: tag('desc'), tags: tag('tags') };
  }).sort((a, b) => a.category.localeCompare(b.category) || a.name.localeCompare(b.name));
}
const TEMPLATES_FILE = path.join(DATA_DIR, 'templates.json'), LAYOUTS_FILE = path.join(DATA_DIR, 'layouts.json');
const COLL = { templates: TEMPLATES_FILE, layouts: LAYOUTS_FILE };
function collList(kind) { return readJSON(COLL[kind], []); }
function collSave(kind, item) {
  const list = collList(kind);
  const name = String(item.name || '').trim().slice(0, 80); if (!name) throw new Error('нужно название');
  const payload = item.data; if (!payload || typeof payload !== 'object') throw new Error('нет данных');
  if (JSON.stringify(payload).length > 2_000_000) throw new Error('слишком большой объём');
  let it = item.id ? list.find(x => x.id === item.id) : list.find(x => x.name === name);
  if (it) { it.name = name; it.data = payload; it.updated = Date.now(); }
  else { it = { id: kind[0] + Date.now().toString(36), name, data: payload, created: Date.now(), updated: Date.now() }; list.push(it); }
  writeJSON(COLL[kind], list);
  return it;
}
function collDelete(kind, id) { const list = collList(kind); const n = list.length; const out = list.filter(x => x.id !== id); writeJSON(COLL[kind], out); return out.length < n; }

// ───────────────────────── PINE EXECUTION + NORMALIZATION ─────────────────────────
const isNum = v => typeof v === 'number' && Number.isFinite(v);
const sec = ms => Math.floor(ms / 1000);

function lastDrawState(plot) {
  if (!plot || !Array.isArray(plot.data) || !plot.data.length) return [];
  const v = plot.data[plot.data.length - 1].value;
  return Array.isArray(v) ? v.filter(o => o && !o._deleted) : [];
}

// x (bar_index or bar_time ms) → logical bar index (float, may be beyond data)
function makeXMapper(bars) {
  const n = bars.length;
  const step = n > 1 ? bars[n - 1].openTime - bars[n - 2].openTime : 60000;
  return (x, xloc) => {
    if (!isNum(x)) return null;
    if (xloc === 'bt' || xloc === 'bar_time') {
      if (x >= bars[n - 1].openTime) return n - 1 + (x - bars[n - 1].openTime) / step;
      if (x <= bars[0].openTime) return (x - bars[0].openTime) / step;
      let lo = 0, hi = n - 1;
      while (hi - lo > 1) { const m = (lo + hi) >> 1; if (bars[m].openTime <= x) lo = m; else hi = m; }
      return lo + (x - bars[lo].openTime) / (bars[hi].openTime - bars[lo].openTime);
    }
    return x; // bar_index
  };
}

function shapeFromPine(shape, location, value) {
  const s = String(shape || '');
  let markerShape = 'circle';
  if (s.includes('triangle_up') || s.includes('arrow_up') || s.includes('labelup')) markerShape = 'arrowUp';
  else if (s.includes('triangle_down') || s.includes('arrow_down') || s.includes('labeldown')) markerShape = 'arrowDown';
  else if (s.includes('square') || s.includes('diamond') || s.includes('cross') || s.includes('xcross')) markerShape = 'square';
  const loc = String(location || 'AboveBar').toLowerCase();
  let position = 'aboveBar';
  if (loc.includes('below') || loc === 'bottom') position = 'belowBar';
  if (loc === 'absolute' && isNum(value)) position = 'atPriceMiddle';
  return { markerShape, position };
}

function normalize(ctx, bars) {
  const P = ctx.plots || {};
  // indicator() → ctx.indicator ; strategy() → ctx.strategy.config (ctx.indicator is undefined)
  const isStrategy = !ctx.indicator && !!(ctx.strategy && ctx.strategy.config);
  const ind = ctx.indicator || (ctx.strategy && ctx.strategy.config) || {};
  const overlay = ind.overlay === true;
  const xmap = makeXMapper(bars);
  const out = {
    title: ind.title || 'Script', overlay, declaration: isStrategy ? 'strategy' : 'indicator',
    series: [], fills: [], hlines: [], markers: [], bg: [], barcolors: [],
    labels: [], lines: [], boxes: [], tables: [], candles: [], polylines: [], linefills: [], strategy: null, warnings: [...(ctx.warnings || [])],
  };
  const EXT = { n: 'none', r: 'right', l: 'left', b: 'both' }, ext = e => EXT[e] || e || 'none'; // PineTS keeps extend.* as its one-letter code
  // display = display.*: PineTS gives "all", "none", "data_window", … and glues sums ("all - pane" → "data_windowstatus_lineprice_scale").
  // Like TradingView: drawn on the chart only with all/pane; the price-scale label only with all/price_scale. Hidden plots stay in the result (data window, fill()).
  const dispOf = o => { const d = o && o.display !== undefined && o.display !== null ? String(o.display) : 'all'; return { pane: /all|pane/.test(d), scale: /all|price_scale/.test(d) }; };
  for (const [key, plot] of Object.entries(P)) {
    const o = plot.options || {};
    const style = String(o.style || '');
    const data = Array.isArray(plot.data) ? plot.data : [];
    if (key === '__labels__') {
      // Pine defaults: label.new() color = blue, textcolor = white (PineTS reports them as "")
      out.labels.push(...lastDrawState(plot).map(l => ({ li: xmap(l.x, l.xloc), y: l.y, yloc: l.yloc, text: l.text || '', color: l.color || '#2962FF', textcolor: l.textcolor || '#FFFFFF', style: l.style, size: l.size, tooltip: l.tooltip }))
        .filter(l => l.li !== null));
      continue;
    }
    if (key === '__lines__') {
      out.lines = lastDrawState(plot).map(l => ({ li1: xmap(l.x1, l.xloc), y1: l.y1, li2: xmap(l.x2, l.xloc), y2: l.y2, extend: ext(l.extend), color: l.color, style: l.style, width: l.width }))
        .filter(l => l.li1 !== null && l.li2 !== null && isNum(l.y1) && isNum(l.y2));
      continue;
    }
    if (key === '__boxes__') {
      out.boxes = lastDrawState(plot).map(b => ({ li1: xmap(b.left, b.xloc), top: b.top, li2: xmap(b.right, b.xloc), bottom: b.bottom, extend: ext(b.extend), border_color: b.border_color, border_width: b.border_width, border_style: b.border_style, bgcolor: b.bgcolor, text: b.text, text_color: b.text_color }))
        .filter(b => b.li1 !== null && b.li2 !== null && isNum(b.top) && isNum(b.bottom));
      continue;
    }
    if (key === '__tables__') {
      out.tables = lastDrawState(plot).map(t => ({ position: t.position, bgcolor: t.bgcolor, border_color: t.border_color, border_width: t.border_width, frame_color: t.frame_color, frame_width: t.frame_width,
        merges: (t.merges || []).map(m => ({ c0: m.startCol, r0: m.startRow, c1: m.endCol, r1: m.endRow })),
        cells: (t.cells || []).map(row => (row || []).map(c => c ? { text: String(c.text ?? ''), text_color: c.text_color, bgcolor: c.bgcolor, text_size: c.text_size, text_halign: c.text_halign, text_valign: c.text_valign, width: c.width, height: c.height, merged: !!c._merged && !!c._merge_parent } : null)) }));
      continue;
    }
    if (key === '__polylines__') {
      out.polylines = lastDrawState(plot).map(p => ({
        points: (p.points || []).map(q => ({ li: (p.xloc === 'bt' || p.xloc === 'bar_time') ? xmap(q.time, 'bt') : xmap(q.index, 'bi'), y: q.price })).filter(q => q.li !== null && isNum(q.y)),
        color: p.line_color || '#2962FF', fill: p.fill_color || null, width: p.line_width || 1, style: p.line_style, closed: !!p.closed, curved: !!p.curved,
      })).filter(p => p.points.length >= 2);
      continue;
    }
    if (key === '__linefills__') {
      const side = l => ({ li1: xmap(l.x1, l.xloc), y1: l.y1, li2: xmap(l.x2, l.xloc), y2: l.y2, extend: ext(l.extend) });
      out.linefills = lastDrawState(plot).filter(f => f.line1 && f.line2 && !f.line1._deleted && !f.line2._deleted)
        .map(f => ({ a: side(f.line1), b: side(f.line2), color: f.color || '#2962FF33' }))
        .filter(f => [f.a.li1, f.a.li2, f.b.li1, f.b.li2].every(v => v !== null) && [f.a.y1, f.a.y2, f.b.y1, f.b.y2].every(isNum));
      continue;
    }
    if (style === 'candle' || style === 'bar') { // plotcandle / plotbar: value = [open, high, low, close]
      out.candles.push({ title: key, bars: style === 'bar', pane: (o.overlay === true || overlay) ? 0 : 1, color: o.color || null,
        data: data.map(d => { const v = Array.isArray(d.value) ? d.value : null, k = d.options || {};
          return v && v.length >= 4 && v.every(isNum) ? { t: sec(d.time), o: v[0], h: v[1], l: v[2], c: v[3], col: k.color || o.color || null, wick: k.wickcolor || o.wickcolor || null, border: k.bordercolor || o.bordercolor || null } : { t: sec(d.time), o: null }; }) });
      continue;
    }

    const dsp = dispOf(o);
    if (style === 'hline') {
      if (!dsp.pane) continue;
      const v = data.find(d => isNum(d.value));
      if (v) out.hlines.push({ title: key, price: v.value, color: o.color || '#787B86' });
      continue;
    }
    if (style === 'background') {
      if (!dsp.pane) continue;
      for (const d of data) { const c = d.options && d.options.color; if (d.value && c) out.bg.push({ t: sec(d.time), c }); }
      continue;
    }
    if (style === 'barcolor') {
      if (!dsp.pane) continue;
      for (const d of data) { const c = d.options && d.options.color; if (c) out.barcolors.push({ t: sec(d.time), c }); }
      continue;
    }
    if (style === 'fill') {
      if (!dsp.pane) continue;
      out.fills.push({ plot1: o.plot1, plot2: o.plot2, color: o.color, data: data.map(d => ({ t: sec(d.time), c: (d.options && d.options.color) || o.color })) });
      continue;
    }
    if (style === 'shape' || style === 'char') {
      if (!dsp.pane) continue;
      const isArrow = style === 'shape' && !o.shape;
      for (const d of data) {
        const v = d.value;
        if (v === null || v === false || v === undefined || (typeof v === 'number' && (!Number.isFinite(v) || (isArrow && v === 0)))) continue;
        const dopt = d.options || {};
        const color = dopt.color || o.color || '#2962FF';
        const off = Number(dopt.offset ?? o.offset ?? 0) || 0;
        const idx = bars.findIndex(b => b.openTime === d.time);
        const bi = idx + off;
        if (idx < 0 || bi < 0 || bi >= bars.length) continue;
        const t = sec(bars[bi].openTime);
        if (isArrow) { out.markers.push({ time: t, position: v > 0 ? 'belowBar' : 'aboveBar', shape: v > 0 ? 'arrowUp' : 'arrowDown', color: color || (v > 0 ? '#089981' : '#F23645') }); continue; }
        if (style === 'char') {
          const { position } = shapeFromPine('', dopt.location || o.location, v);
          out.markers.push({ time: t, position, shape: 'circle', size: 0.3, color, text: dopt.char || o.char || '' });
        } else {
          const shp = String(dopt.shape || o.shape || '');
          const { markerShape, position } = shapeFromPine(shp, dopt.location || o.location, v);
          if (/label_?(up|down)/i.test(shp)) { // shape.labelup / labeldown: a filled callout box like TradingView, not a marker
            const absolute = String(dopt.location || o.location || '').toLowerCase().includes('absolute');
            out.labels.push({ li: bi, y: absolute ? v : null, yloc: absolute ? 'price' : (position === 'belowBar' ? 'belowbar' : 'abovebar'), text: dopt.text || o.text || '',
              color, textcolor: dopt.textcolor || o.textcolor || '#FFFFFF', style: /up/i.test(shp.replace(/label_?/i, '')) ? 'label_up' : 'label_down', size: dopt.size || o.size, fromShape: true });
            continue;
          }
          const m = { time: t, position, shape: markerShape, color, text: dopt.text || o.text || '' };
          if (position === 'atPriceMiddle') m.price = v;
          out.markers.push(m);
        }
      }
      continue;
    }
    // Regular plot (line/histogram/area/circles/...)
    const s = {
      title: key, style: style || 'style_line', color: o.color || '#2962FF', linewidth: o.linewidth || 1,
      pane: (o.overlay === true || overlay) ? 0 : 1,
      data: data.map(d => ({ t: sec(d.time), v: isNum(d.value) ? d.value : null, c: (d.options && d.options.color) || null })),
    };
    if (!dsp.pane) s.hidden = true; // data window only: not drawn, does not stretch the price scale
    if (!dsp.scale) s.noScale = true;
    out.series.push(s);
  }
  // Drawings: logical bar index → time (sec, may be fractional / beyond last bar) so the client can place them
  // on its own bar array even after live bars were appended.
  const n = bars.length, stepMs = n > 1 ? bars[n - 1].openTime - bars[n - 2].openTime : 60000;
  const liToT = li => {
    if (li === null || !isNum(li)) return null;
    if (li <= 0) return (bars[0].openTime + li * stepMs) / 1000;
    if (li >= n - 1) return (bars[n - 1].openTime + (li - (n - 1)) * stepMs) / 1000;
    const i = Math.floor(li), f = li - i; return (bars[i].openTime + f * (bars[i + 1].openTime - bars[i].openTime)) / 1000;
  };
  for (const l of out.labels) { l.t = liToT(l.li); delete l.li; }
  for (const l of out.lines) { l.t1 = liToT(l.li1); l.t2 = liToT(l.li2); delete l.li1; delete l.li2; }
  for (const b of out.boxes) { b.t1 = liToT(b.li1); b.t2 = liToT(b.li2); delete b.li1; delete b.li2; }
  for (const p of out.polylines) for (const q of p.points) { q.t = liToT(q.li); delete q.li; }
  for (const f of out.linefills) for (const s of [f.a, f.b]) { s.t1 = liToT(s.li1); s.t2 = liToT(s.li2); delete s.li1; delete s.li2; }
  // Strategy
  const S = ctx.strategy;
  if (isStrategy && S && Array.isArray(S.closedtrades)) {
    const tr = t => ({ entry_time: sec(t.entry_time), entry_price: t.entry_price, exit_time: t.exit_time ? sec(t.exit_time) : null, exit_price: t.exit_price ?? null,
      size: t.size, profit: t.profit, entry_id: t.entry_id, exit_id: t.exit_id || null });
    out.declaration = 'strategy';
    out.strategy = {
      netprofit: S.netprofit, grossprofit: S.grossprofit, grossloss: S.grossloss, initial_capital: S.initial_capital, equity: S.equity,
      max_drawdown: S.max_drawdown, max_drawdown_percent: S.max_drawdown_percent_value, wintrades: S.wintrades, losstrades: S.losstrades,
      total: S.closedtrades.length, profit_factor: S.grossloss ? Math.abs(S.grossprofit / S.grossloss) : null,
      sharpe: S.sharpe_ratio, closedtrades: S.closedtrades.map(tr), opentrades: (S.opentrades || []).map(tr),
    };
    // pending exit orders after the last bar (strategy.exit stop/limit or loss/profit ticks) — the desk takes the strategy's own stop and target from them
    const pend = (Array.isArray(S.pending_orders) ? S.pending_orders : []).filter(o => o && o.status === 'pending');
    if (pend.length) Object.defineProperty(out.strategy, 'pending', { enumerable: false, value: pend.slice(-50).map(o => ({ id: o.id, category: o.category || (o.from_entry ? 'exit' : 'entry'), from_entry: o.from_entry || null,
      type: o.type, direction: o.direction, stop: isNum(o.stop) ? o.stop : null, limit: isNum(o.limit) ? o.limit : null, loss: isNum(o.loss) ? o.loss : null, profit: isNum(o.profit) ? o.profit : null })) });
  }
  return out;
}

let runChain = Promise.resolve();
function withRunLock(fn) { const p = runChain.then(fn, fn); runChain = p.catch(() => {}); return p; }
async function runPine(args) {
  return withRunLock(async () => {
    const logs = [], orig = { log: console.log, info: console.info, warn: console.warn, error: console.error };
    const cap = level => (...a) => { if (logs.length < 500) logs.push({ level, text: a.map(x => typeof x === 'string' ? x : JSON.stringify(x)).join(' ').slice(0, 2000) }); };
    console.log = cap('info'); console.info = cap('info'); console.warn = cap('warning'); console.error = cap('error');
    try { const r = await runPineRaw(args); r.logs = logs; return r; }
    catch (e) { e.logs = logs; throw e; }
    finally { Object.assign(console, orig); }
  });
}
// PineTS reads max_boxes/lines/labels_count only from indicator(); in a strategy() script every drawing type is capped at 50.
// Patch the drawing helpers' cap check (shared prototypes) to fall back to the strategy() declaration for the duration of the call.
function patchStrategyDrawingCaps(ctx) {
  for (const h of (ctx && ctx._drawingHelpers) || []) {
    const proto = h && Object.getPrototypeOf(h);
    if (!proto || proto.__qlCaps || typeof proto._enforceMaxCount !== 'function') continue;
    const orig = proto._enforceMaxCount;
    proto._enforceMaxCount = function (...a) {
      const c = this.context, cfg = c && !c.indicator && c.strategy && c.strategy.config;
      if (!cfg) return orig.apply(this, a);
      const had = Object.prototype.hasOwnProperty.call(c, 'indicator'), prev = c.indicator;
      c.indicator = { max_boxes_count: cfg.max_boxes_count ?? 50, max_lines_count: cfg.max_lines_count ?? 50, max_labels_count: cfg.max_labels_count ?? 50, max_polylines_count: cfg.max_polylines_count ?? 50 };
      try { return orig.apply(this, a); } finally { if (had) c.indicator = prev; else delete c.indicator; }
    };
    proto.__qlCaps = true;
  }
}
let capsPatched = null;
function ensureCapsPatched() {
  if (!capsPatched) capsPatched = (async () => {
    const bars = Array.from({ length: 30 }, (_, i) => ({ openTime: 1.7e12 + i * 6e4, closeTime: 1.7e12 + (i + 1) * 6e4 - 1, open: 100 + i, high: 101 + i, low: 99 + i, close: 100.5 + i, volume: 1 }));
    const code = '//@version=6\nindicator("caps", overlay = true)\nif barstate.islast\n    box.new(bar_index - 1, high, bar_index, low)\n    label.new(bar_index, high, "x")\n    line.new(bar_index - 1, low, bar_index, high)\n';
    try { const r = await runPineRaw({ code, symbol: 'CAPS', interval: '1m', barsIn: bars, keepCtx: true, skipCaps: true }); patchStrategyDrawingCaps(r.ctx); }
    catch (e) { console.log(`drawing caps patch: ${e.message}`); }
  })();
  return capsPatched;
}
async function runPineRaw({ code, symbol, interval, limit, inputs, until, fresh, barsIn, keepCtx, skipCaps }) {
  if (!skipCaps) await ensureCapsPatched();
  let bars = barsIn || await getBars(symbol, interval, limit, !!fresh);
  const untilMs = Number(until) > 0 ? Number(until) * 1000 : 0; // replay cursor (unix sec of the last revealed bar)
  if (untilMs) { bars = bars.filter(b => b.openTime <= untilMs); if (bars.length < 2) throw new Error('replay: слишком мало баров до курсора'); }
  const t0 = Date.now();
  const indicator = new Indicator(code, inputs && typeof inputs === 'object' ? inputs : undefined);
  let inputsMeta = [];
  try { inputsMeta = indicator.getInputsMeta(); } catch { /* transpile error will surface on run */ }
  const pts = new PineTS(makeProvider(symbol, interval, bars, untilMs), symbol, PINE_TF[interval], bars.length);
  pts.setAlertMode('all'); // alert()/alertcondition() fire on every historical bar → Watch mode + alert history
  const ctx = await pts.run(indicator);
  const res = normalize(ctx, bars);
  res.alerts = (ctx.alerts || []).slice(-300).map(a => ({ type: a.type, id: a.id, title: a.title || '', message: String(a.message ?? ''), time: a.time > 1e12 ? sec(a.time) : a.time }));
  res.lastBarTime = bars.length ? sec(bars[bars.length - 1].openTime) : null;
  res.inputsMeta = inputsMeta;
  res.ms = Date.now() - t0;
  res.bars = bars.length;
  res.symbol = symbol; res.interval = interval; res.limit = bars.length;
  if (keepCtx) Object.defineProperty(res, 'ctx', { value: ctx, enumerable: false }); // raw drawing objects (with ids) for the repaint check
  return res;
}

// Compact feedback for the agent (what the model "sees" after running its code)
function summarizeForAgent(res) {
  const lines = [`OK: "${res.title}" ran on ${res.bars} bars in ${res.ms} ms. overlay=${res.overlay}, type=${res.declaration}.`];
  for (const s of res.series) {
    const vals = s.data.map(d => d.v).filter(v => v !== null);
    const last = vals.length ? vals[vals.length - 1] : null;
    lines.push(`plot "${s.title}" ${s.hidden ? 'not drawn (display: data window / none)' : `pane=${s.pane ? 'separate' : 'price'}`}: ${vals.length}/${s.data.length} non-na, last=${last === null ? 'na' : +last.toFixed(6)}, min=${vals.length ? +Math.min(...vals).toFixed(6) : 'na'}, max=${vals.length ? +Math.max(...vals).toFixed(6) : 'na'}`);
    if (!vals.length) lines.push(`  WARNING: plot "${s.title}" is entirely na.`);
  }
  if (res.markers.length) lines.push(`shapes/markers: ${res.markers.length}`);
  if (res.hlines.length) lines.push(`hlines: ${res.hlines.map(h => h.price).join(', ')}`);
  if (res.bg.length) lines.push(`bgcolor bars: ${res.bg.length}`);
  if (res.labels.length) lines.push(`labels: ${res.labels.length} (last 3 texts: ${res.labels.slice(-3).map(l => JSON.stringify(l.text)).join(', ')})`);
  if (res.lines.length) lines.push(`lines: ${res.lines.length}`);
  if (res.boxes.length) lines.push(`boxes: ${res.boxes.length}`);
  if (res.candles && res.candles.length) lines.push(`plotcandle/plotbar: ${res.candles.map(c => `"${c.title}" ${c.data.filter(d => d.o !== null).length}/${c.data.length} bars`).join(', ')}`);
  if (res.polylines && res.polylines.length) lines.push(`polylines: ${res.polylines.length} (points: ${res.polylines.map(p => p.points.length).join(', ')})`);
  if (res.linefills && res.linefills.length) lines.push(`linefills: ${res.linefills.length}`);
  if (res.tables.length) lines.push(`tables: ${res.tables.length}; first table cells: ${JSON.stringify(res.tables[0].cells.map(r => r.map(c => c && c.text))).slice(0, 300)}`);
  if (res.strategy) {
    const S = res.strategy;
    lines.push(`strategy: trades=${S.total}, net=${S.netprofit?.toFixed?.(2)}, win=${S.wintrades}, loss=${S.losstrades}, PF=${S.profit_factor ? S.profit_factor.toFixed(2) : 'n/a'}, maxDD=${S.max_drawdown?.toFixed?.(2)}`);
  }
  if (res.inputsMeta?.length) lines.push(`inputs: ${res.inputsMeta.map(i => `${i.title || i.name}=${JSON.stringify(i.defval)}`).join(', ')}`);
  if (res.warnings?.length) lines.push(`runtime warnings: ${JSON.stringify(res.warnings).slice(0, 800)}`);
  if (res.logs?.length) lines.push(`log output (${res.logs.length}):\n${res.logs.slice(-15).map(l => `  [${l.level}] ${l.text}`).join('\n')}`);
  if (!res.series.length && !res.markers.length && !res.labels.length && !res.lines.length && !res.boxes.length && !res.bg.length && !res.tables.length && !res.strategy && !(res.candles || []).length && !(res.polylines || []).length)
    lines.push('WARNING: script produced no visible output.');
  return lines.join('\n');
}

// ───────────────────────── AGENT (Anthropic Messages API, tool use) ─────────────────────────
const SYSTEM_PROMPT = `You are Panda, a senior Pine Script v6 developer embedded in a charting workbench.
The user asks for indicators/strategies; you write Pine Script v6 and MUST test it with the run_pine tool before answering.

Runtime facts (IMPORTANT):
- Code is executed by PineTS (open-source Pine runtime in JS), not TradingView. Native Pine v5/v6 is supported but not 100%.
- Always start with //@version=6 and a single indicator(...) or strategy(...) declaration. Use overlay=true for price-pane tools.
- Call ta.* functions on every bar (global scope), never only inside if/for blocks — compute first, use later.
- Rendered: plot/plotshape/plotchar/plotarrow/plotcandle/plotbar/bgcolor/barcolor/hline/fill/label/line/box/polyline/linefill/table.
- No lookahead: request.security must use lookahead=barmerge.lookahead_off and closed-bar values ([1]) for HTF data. Avoid repainting.
- Expose tunable parameters via input.* with clear titles.
- If run_pine returns an error, read it, fix the code, and call run_pine again. If a plot is entirely na or output is empty, fix it.
- Keep max_labels_count/max_lines_count/max_boxes_count reasonable (<=500).

Chart control: use set_chart to switch symbol (Binance tickers like BTCUSDT, ETHUSDT, XAUUSDT) or timeframe when the user asks.

When done: reply briefly in the user's language (the app passes the interface language: Russian, Uzbek or English): what the script does, its inputs, and any caveat. Do not paste the whole code in the reply — the app shows it and applies the last successful run_pine code to the chart automatically.`;

const TOOLS = [
  {
    name: 'run_pine',
    description: 'Compile and run a complete Pine Script v6 indicator/strategy on the current chart data. Returns a summary of outputs (plots, shapes, drawings, strategy stats) or the compile/runtime error. The last successful run is applied to the user chart.',
    input_schema: { type: 'object', properties: { code: { type: 'string', description: 'Full Pine Script v6 source' } }, required: ['code'] },
  },
  {
    name: 'set_chart',
    description: 'Switch the chart symbol and/or timeframe. Timeframes: 1m,3m,5m,15m,30m,1h,2h,4h,1d,1w.',
    input_schema: { type: 'object', properties: { symbol: { type: 'string' }, interval: { type: 'string', description: 'e.g. 1m, 5m, 15m, 1h, 3h, 4h, 1d, 1w, 1M (any n+unit)' } } },
  },
];

const sessions = new Map(); // sessionId → messages[]

async function callClaude(model, messages) {
  const r = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': CFG.apiKey, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({ model, max_tokens: CFG.maxTokens, system: SYSTEM_PROMPT, tools: TOOLS, messages }),
  });
  const txt = await r.text();
  if (!r.ok) throw new Error(`Anthropic API HTTP ${r.status}: ${txt.slice(0, 500)}`);
  return JSON.parse(txt);
}

// ── Backend A: Claude Code CLI (subscription login). Agent tests code via `node ql.mjs run …` → /api/agent/run
// ───────── journal: every Panda chat is kept on disk (messages, runs, validation / research results) ─────────
const JOURNAL_DIR = path.join(DATA_DIR, 'journal'), JREP_DIR = path.join(JOURNAL_DIR, 'reports');
fs.mkdirSync(JREP_DIR, { recursive: true });
const jrId = sid => String(sid || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 60);
function jrLoad(sid) { const id = jrId(sid); if (!id) return null; try { return JSON.parse(fs.readFileSync(path.join(JOURNAL_DIR, `${id}.json`), 'utf8')); } catch { return null; } }
function jrSave(j) { j.updated = Date.now(); try { fs.writeFileSync(path.join(JOURNAL_DIR, `${j.id}.json`), JSON.stringify(j)); } catch (e) { console.log(`journal: ${e.message}`); } }
function jrRecorder(b) {
  const id = jrId(b.sessionId); if (!id) return () => {};
  const j = jrLoad(id) || { id, created: Date.now(), title: '', events: [] };
  const text = String(b.text || '').trim();
  if (!j.title) j.title = text.replace(/\s+/g, ' ').slice(0, 90) || 'Чат';
  Object.assign(j, { symbol: String(b.symbol || '').toUpperCase(), interval: normTf(b.interval) || b.interval || '' });
  j.events.push({ t: Date.now(), k: 'user', text: text.slice(0, 20000), mode: b.mode || '', images: Array.isArray(b.images) ? b.images.length : 0 });
  jrSave(j);
  let dirty = false, timer = null;
  const flush = () => { clearTimeout(timer); timer = null; if (dirty) { dirty = false; if (j.events.length > 600) j.events = j.events.slice(-600); jrSave(j); } };
  const rec = ev => {
    const t = Date.now();
    if (ev.type === 'text') j.events.push({ t, k: 'ai', text: String(ev.text).slice(0, 20000) });
    else if (ev.type === 'run') j.events.push({ t, k: 'run', ok: !!ev.ok, summary: String(ev.summary || '').slice(0, 3000) });
    else if (ev.type === 'script') j.events.push({ t, k: 'script', name: ev.name || '' });
    else if (ev.type === 'chart') j.events.push({ t, k: 'chart', symbol: ev.symbol, interval: ev.interval });
    else if (ev.type === 'error') j.events.push({ t, k: 'error', text: String(ev.text || '').slice(0, 2000) });
    else if (ev.type === 'repaint' && ev.report) j.events.push({ t, k: 'repaint', title: ev.report.title || '', verdict: ev.report.verdict });
    else if (ev.type === 'forward' && ev.test) j.events.push({ t, k: 'forward', name: ev.test.name, state: ev.test.state, verdict: ev.test.verdict, n: ev.test.n });
    else if (ev.type === 'stats') j.events.push({ t, k: 'stats', ms: ev.ms, turns: ev.turns, tools: ev.tools, longest: ev.longest, denied: ev.denied, costUsd: ev.costUsd, tokens: ev.tokens });
    else if (ev.type === 'validation' && ev.report) {
      const job = jrId(ev.job) || 'v' + t.toString(36);
      try { fs.writeFileSync(path.join(JREP_DIR, `${job}.json`), JSON.stringify(ev.report)); } catch { /* disk */ }
      const R = ev.report.region;
      j.events.push({ t, k: 'validation', job, title: ev.report.meta && ev.report.meta.title, verdict: ev.report.verdict, region: R ? { mean: R.mean, se: R.se, size: R.size, center: R.center } : null, dsr: ev.report.dsr ? ev.report.dsr.deflated : null, wf: ev.report.wf ? ev.report.wf.oosSharpe : null });
    } else if (ev.type === 'video' && ev.video) {
      const v = ev.video; j.events.push({ t, k: 'video', id: v.id, title: v.title, channel: v.channel, url: v.url, duration: v.duration, subs: v.subs || null });
    } else if (ev.type === 'examples' && ev.report) {
      j.events.push({ t, k: 'examples', verdict: ev.report.verdict, clockOffsetH: ev.report.clockOffsetH, rows: ev.report.rows.map(r => ({ id: r.id, frame: r.frame, symbol: r.market || r.symbol, tf: r.tf, time: r.time, dir: r.dir, entry: r.entry, status: r.status, found: r.found || null, error: r.error })) });
    } else if (ev.type === 'crosscheck' && ev.report) {
      j.events.push({ t, k: 'crosscheck', title: ev.report.title, verdict: ev.report.verdict, rows: ev.report.rows.map(r => ({ market: r.market, symbol: r.symbol, interval: r.interval, n: r.n, win: r.win, pf: r.pf, netPct: r.netPct, status: r.status, error: r.error })) });
    } else if (ev.type === 'research' && ev.research) {
      const last = j.events.findLast ? j.events.findLast(e => e.k === 'research' && e.id === ev.research.id) : null;
      if (last) last.t = t; else j.events.push({ t, k: 'research', id: ev.research.id, goal: ev.research.goal });
    } else if (ev.type === 'done') { flush(); return; }
    else return;
    dirty = true; if (!timer) timer = setTimeout(flush, 1500);
  };
  rec.finish = () => { const st = live.get(id); if (st && st.ccSession && j.ccSession !== st.ccSession) { j.ccSession = st.ccSession; dirty = true; } flush(); };
  return rec;
}
// create / update a Watch signal (the Watch panel and Panda's `watch-add`): the script must run on current data first
async function watchSave(b) {
  const code = String(b.code || ''); if (!code.trim()) return { ok: false, error: 'нет кода скрипта' };
  const symbol = String(b.symbol || '').toUpperCase().trim(), interval = normTf(b.interval);
  if (!symbol || !interval) return { ok: false, error: 'нужны символ и таймфрейм' };
  const old = b.id ? W.list.find(x => x.id === b.id) : null;
  const w = { id: old ? old.id : 'w' + Date.now().toString(36), name: String(b.name || 'Сигнал').slice(0, 80), symbol, interval, code, inputs: b.inputs && typeof b.inputs === 'object' ? b.inputs : {},
    onAlerts: b.onAlerts !== false, onMarkers: !!b.onMarkers, onStrategy: !!b.onStrategy, telegram: b.telegram !== false, enabled: b.enabled !== false,
    created: old ? old.created : Date.now(), lastBar: 0, fired: old ? old.fired || 0 : 0, lastFire: old ? old.lastFire || null : null, error: null };
  try {
    const r = await evalWatch(w, { force: true });
    w.lastBar = r.closedT; w.lastCheck = Date.now(); // start from the current bar: no alerts for history
    if (old) Object.assign(old, w); else W.list.push(w);
    saveWatches();
    return { ok: true, watch: watchPublic(w), probe: { title: r.title, barTime: r.closedT, hits: r.hits } };
  } catch (e) { return { ok: false, error: e.message }; }
}
// Panda's memory of earlier checks: `ql.mjs journal [query|YouTube link]` → past chats with their verdicts and the last advice
function journalForAgent(q, exceptId) {
  const ytId = (String(q || '').match(/(?:v=|youtu\.be\/|shorts\/|live\/)([\w-]{11})/) || [])[1] || '';
  const ql = String(q || '').toLowerCase().trim();
  const vt = v => v ? (typeof v === 'object' ? (v.title || v.code || '') : String(v)) : '';
  const day = t => new Date(t).toISOString().slice(0, 10);
  const rows = [];
  let total = 0;
  for (const it of jrList()) {
    if (it.id === exceptId) continue;
    const j = jrLoad(it.id); if (!j) continue;
    const ev = j.events || [];
    total += ev.filter(e => e.k === 'validation').length;
    const hit = !ql ? true : ytId ? (ev.some(e => e.k === 'video' && e.id === ytId) || String(j.title).includes(ytId) || ev.some(e => e.k === 'user' && String(e.text).includes(ytId)))
      : (String(j.title).toLowerCase().includes(ql) || ev.some(e => (e.k === 'user' || e.k === 'ai') && String(e.text).toLowerCase().includes(ql)));
    if (!hit) continue;
    const vids = ev.filter(e => e.k === 'video'), vals = ev.filter(e => e.k === 'validation'), lastAi = ev.filter(e => e.k === 'ai').pop();
    const xc = ev.filter(e => e.k === 'crosscheck').pop(), exm = ev.filter(e => e.k === 'examples').pop();
    const L = [`• ${day(j.created)} · ${j.symbol || ''} ${j.interval || ''} · «${String(j.title).slice(0, 80)}»`];
    if (vids.length) L.push(`  video: ${vids.map(v => `${v.title || v.id}${v.channel ? ' — ' + v.channel : ''}`).join('; ').slice(0, 200)}`);
    if (vals.length) L.push(`  validations: ${vals.length}, last verdict: ${vt(vals[vals.length - 1].verdict)}${vals[vals.length - 1].title ? ` («${String(vals[vals.length - 1].title).slice(0, 60)}»)` : ''}`);
    if (exm) L.push(`  author's examples: ${vt(exm.verdict)}`);
    if (xc) L.push(`  portability: ${vt(xc.verdict)}`);
    if (lastAi) L.push(`  last advice: ${String(lastAi.text).replace(/\s+/g, ' ').slice(-420)}`);
    rows.push({ t: j.updated || j.created, text: L.join('\n') });
  }
  rows.sort((a, b) => b.t - a.t);
  const head = ql ? (ytId ? `Earlier chats with video ${ytId}: ${rows.length}` : `Earlier chats matching «${q}»: ${rows.length}`) : `Last chats (of ${jrList().length})`;
  if (!rows.length) return `${head}. Nothing found — this has not been checked before.`;
  return [`${head}. Validations recorded in all chats: ${total}.`, ...rows.slice(0, ql ? 8 : 10).map(r => r.text)].join('\n');
}
// videos checked in chats: the last video of each chat + the verdicts that followed it
function videoList() {
  let files = []; try { files = fs.readdirSync(JOURNAL_DIR).filter(f => f.endsWith('.json')); } catch { /* none */ }
  const out = [];
  for (const f of files) {
    let j; try { j = JSON.parse(fs.readFileSync(path.join(JOURNAL_DIR, f), 'utf8')); } catch { continue; }
    const ev = j.events || [];
    for (let i = 0; i < ev.length; i++) {
      if (ev[i].k !== 'video') continue;
      const nextV = ev.findIndex((e, k) => k > i && e.k === 'video'), end = nextV < 0 ? ev.length : nextV, after = ev.slice(i + 1, end);
      const val = after.filter(e => e.k === 'validation').pop(), xc = after.filter(e => e.k === 'crosscheck').pop(), exm = after.filter(e => e.k === 'examples').pop();
      out.push({ chat: j.id, at: ev[i].t, ...ev[i], k: undefined,
        validation: val ? { verdict: val.verdict, title: val.title, region: val.region, dsr: val.dsr, wf: val.wf, job: val.job } : null,
        crosscheck: xc ? { verdict: xc.verdict, rows: xc.rows } : null,
        examples: exm ? { verdict: exm.verdict, good: exm.rows.filter(r => r.status === 'match' || r.status === 'near').length, total: exm.rows.filter(r => r.status !== 'nodata').length } : null });
    }
  }
  return out.sort((a, b) => b.at - a.at).slice(0, 200);
}
function jrList() {
  let files = []; try { files = fs.readdirSync(JOURNAL_DIR).filter(f => f.endsWith('.json')); } catch { /* none */ }
  return files.map(f => { try { const j = JSON.parse(fs.readFileSync(path.join(JOURNAL_DIR, f), 'utf8')); return { id: j.id, title: j.title, created: j.created, updated: j.updated, symbol: j.symbol, interval: j.interval, n: j.events.filter(e => e.k === 'user').length, checks: j.events.filter(e => e.k === 'validation' || e.k === 'research').length }; } catch { return null; } })
    .filter(Boolean).sort((a, b) => b.updated - a.updated);
}

const live = new Map(); // sid → { chart, emit, lastGood, ccSession }
let lastActiveSid = null;
// ql.mjs passes QL_SID from env; if the Bash tool did not inherit it, fall back to the session currently running
const liveFor = sid => live.get(String(sid || '')) || (lastActiveSid ? live.get(lastActiveSid) : undefined);

function quoteArg(a) {
  // Windows cmd needs quoting for args with spaces/parens; our args never contain double quotes.
  if (process.platform === 'win32') return /[\s()&|<>^*]/.test(a) ? `"${a}"` : a;
  return a;
}

// Save chat image attachments (data URLs) into agent/work so Claude Code can Read them
function saveImages(images) {
  const out = [];
  if (!Array.isArray(images)) return out;
  const dir = path.join(HOME, 'agent', 'work');
  // keep the folder small: drop images older than 1 day
  try { for (const f of fs.readdirSync(dir)) if (/^img_\d+/.test(f) && Date.now() - fs.statSync(path.join(dir, f)).mtimeMs > 86400000) fs.unlinkSync(path.join(dir, f)); } catch { /* ignore */ }
  images.slice(0, 4).forEach((im, i) => {
    const m = /^data:image\/(png|jpe?g|webp|gif);base64,(.+)$/.exec(String(im && im.dataUrl || ''));
    if (!m) return;
    const name = `img_${Date.now()}_${i}.${m[1] === 'jpeg' ? 'jpg' : m[1]}`;
    fs.writeFileSync(path.join(dir, name), Buffer.from(m[2], 'base64'));
    out.push(`work/${name}${im.label ? ` (${String(im.label).slice(0, 60)})` : ''}`);
  });
  return out;
}

// ── chart context for the agent ("look at my chart")
function digitsFor(symbol, price) {
  const m = MT5.symbols.get(symbol); if (m) return m.digits;
  const v = Math.abs(price || 0); return v >= 1000 ? 2 : v >= 10 ? 3 : v >= 1 ? 4 : 6;
}
const isoMin = ms => new Date(ms).toISOString().slice(0, 16).replace('T', ' ');
function barsCSV(bars, digits) {
  const f = v => (+v).toFixed(digits);
  return 'time_utc,open,high,low,close,volume\n' + bars.map(b => `${isoMin(b.openTime)},${f(b.open)},${f(b.high)},${f(b.low)},${f(b.close)},${Math.round(b.volume)}`).join('\n');
}
function atr(bars, n = 14) {
  if (bars.length < n + 1) return null;
  let a = 0;
  for (let i = bars.length - n; i < bars.length; i++) { const b = bars[i], pc = bars[i - 1].close; a += Math.max(b.high - b.low, Math.abs(b.high - pc), Math.abs(b.low - pc)); }
  return a / n;
}
function swings(bars, k = 5, count = 8) {
  const hi = [], lo = [];
  for (let i = k; i < bars.length - k; i++) {
    let isH = true, isL = true;
    for (let j = i - k; j <= i + k; j++) { if (bars[j].high > bars[i].high) isH = false; if (bars[j].low < bars[i].low) isL = false; }
    if (isH) hi.push(bars[i]); if (isL) lo.push(bars[i]);
  }
  return { hi: hi.slice(-count), lo: lo.slice(-count) };
}
// Bar Replay cursor of the chat's chart: bars after it are cut on the server (not left to the agent). For another timeframe a bar is
// kept only if it closed by the end of the revealed chart bar, so a forming higher-TF bar never shows its final OHLC.
function replayCut(st, bars, interval) {
  const u = st && st.chart && st.chart.until; if (!u) return bars;
  const end = u * 1000 + (INTERVALS[st.chart.interval] || 60) * 1000, tf = (INTERVALS[interval] || 60) * 1000;
  return bars.filter(b => b.openTime + tf <= end);
}
const replayBlocked = st => (st && st.chart && st.chart.until ? `Bar Replay is on (cursor ${isoMin(st.chart.until * 1000)} UTC): tests use bars after the cursor, so they are blocked until the user ends Replay. Tell the user; use run/context on the revealed bars meanwhile.` : null);
async function chartContext(st) {
  const { symbol, interval, limit } = st.chart;
  const bars = replayCut(st, await getBars(symbol, interval, limit), interval);
  if (bars.length < 20) throw new Error('too few bars before the Replay cursor');
  const last = bars[bars.length - 1], d = digitsFor(symbol, last.close), f = v => (v === null || v === undefined) ? 'n/a' : (+v).toFixed(d);
  const L = [];
  L.push(`Symbol: ${symbol}  timeframe: ${interval}  source: ${sourceFor(symbol) === 'mt5' ? 'MT5 ' + (MT5.info?.server || '') : 'Binance'}`);
  L.push(st.chart.until ? `BAR REPLAY: the chart is at ${isoMin(st.chart.until * 1000)} UTC; ${bars.length} revealed bars from ${isoMin(bars[0].openTime)} to ${isoMin(last.openTime)} (all closed). Nothing after this moment exists for this analysis.`
    : `Now (UTC): ${isoMin(Date.now())}. Loaded ${bars.length} bars from ${isoMin(bars[0].openTime)} to ${isoMin(last.openTime)} (last bar is still forming).`);
  L.push(`Last price: ${f(last.close)}. ATR(14) on ${interval}: ${f(atr(bars))}.`);
  let hiB = bars[0], loB = bars[0]; for (const b of bars) { if (b.high > hiB.high) hiB = b; if (b.low < loB.low) loB = b; }
  L.push(`Range of loaded bars: high ${f(hiB.high)} @ ${isoMin(hiB.openTime)}, low ${f(loB.low)} @ ${isoMin(loB.openTime)}.`);
  try {
    const dB = await getBars(symbol, '1d', 60);
    const t = dB[dB.length - 1], y = dB[dB.length - 2];
    L.push(`Daily: today O ${f(t.open)} H ${f(t.high)} L ${f(t.low)} C ${f(t.close)}; yesterday H ${f(y?.high)} L ${f(y?.low)} C ${f(y?.close)}; daily ATR(14) ${f(atr(dB))}.`);
  } catch (e) { L.push(`Daily stats unavailable: ${e.message}`); }
  const sw = swings(bars);
  L.push(`Recent swing highs (5/5 fractal): ${sw.hi.map(b => `${f(b.high)}@${isoMin(b.openTime).slice(5)}`).join(', ') || 'none'}`);
  L.push(`Recent swing lows  (5/5 fractal): ${sw.lo.map(b => `${f(b.low)}@${isoMin(b.openTime).slice(5)}`).join(', ') || 'none'}`);
  try { // Market Profile by UTC day (TPO, 30-min brackets): POC / value area / initial balance + naked POCs
    const pb = bars.map(b => ({ time: Math.floor(b.openTime / 1000), open: b.open, high: b.high, low: b.low, close: b.close, volume: b.volume }));
    const pr = INTERVALS[interval] <= 3600 ? PCore.compute(pb, { mode: 'day', last: 6 }) : [];
    if (pr.length) {
      L.push(`Market profile (TPO by UTC day, VA 70%, row ${pr[0].step}): ` + pr.slice(-3).map(p => `${new Date(p.from * 1000).toISOString().slice(5, 10)} POC ${f(p.poc)} VAH ${f(p.vah)} VAL ${f(p.val)}${p.ibH !== null ? ` IB ${f(p.ibL)}–${f(p.ibH)}` : ''}`).join('; '));
      const naked = pr.slice(0, -1).filter(p => !p.touched);
      if (naked.length) L.push(`Naked POCs (not traded through since): ${naked.map(p => `${f(p.poc)} (${new Date(p.from * 1000).toISOString().slice(5, 10)})`).join(', ')}`);
    }
  } catch (e) { L.push(`Market profile unavailable: ${e.message}`); }
  const cs = st.clientState || {};
  if (Array.isArray(cs.scripts) && cs.scripts.length) L.push(`Indicators on chart: ${cs.scripts.map(s => `${s.name}${s.visible ? '' : ' (hidden)'}`).join('; ')}`);
  if (Array.isArray(cs.drawings) && cs.drawings.length) L.push(`User drawings: ${cs.drawings.slice(0, 40).map(dr => `${dr.type}[${dr.pts.map(p => `${isoMin(p.t * 1000).slice(5)}→${f(p.p)}`).join(' | ')}]${dr.style?.text ? ` "${dr.style.text}"` : ''}`).join('; ')}`);
  L.push('', `Last 120 bars of ${interval}:`, barsCSV(bars.slice(-120), d));
  return L.join('\n');
}
function toSec(v) {
  if (v === undefined || v === null || v === '') return null;
  if (typeof v === 'number') return v > 1e12 ? Math.floor(v / 1000) : Math.floor(v);
  const n = Number(v); if (Number.isFinite(n)) return toSec(n);
  const ms = Date.parse(/Z|[+-]\d\d:?\d\d$/.test(v) ? v : String(v).replace(' ', 'T') + 'Z'); return Number.isFinite(ms) ? Math.floor(ms / 1000) : null;
}
const DRAW_TYPES = new Set(['hline', 'hray', 'vline', 'trend', 'ray', 'extended', 'arrow', 'rect', 'ellipse', 'fib_retr', 'price_range', 'date_range', 'text', 'price_label', 'flag', 'callout', 'long', 'short', 'channel', 'fib_ext', 'pitchfork', 'schiff_pf', 'mschiff_pf', 'vp_range', 'vp_anchor', 'avwap']);
async function buildDrawing(st, spec) {
  if (!spec || !DRAW_TYPES.has(spec.type)) throw new Error(`type must be one of: ${[...DRAW_TYPES].join(', ')}`);
  const bars = replayCut(st, await getBars(st.chart.symbol, st.chart.interval, st.chart.limit), st.chart.interval);
  const n = bars.length, step = (bars[n - 1].openTime - bars[n - 2].openTime) / 1000, lastT = bars[n - 1].openTime / 1000;
  const num = (v, name) => { const x = Number(v); if (!Number.isFinite(x)) throw new Error(`${name} must be a number`); return x; };
  const t = toSec(spec.t ?? spec.time) ?? lastT;
  const t1 = toSec(spec.t1) ?? (bars[Math.max(0, n - 60)].openTime / 1000), t2 = toSec(spec.t2) ?? (lastT + 10 * step);
  let pts;
  switch (spec.type) {
    case 'hline': case 'hray': pts = [{ t: spec.type === 'hray' ? t : lastT, p: num(spec.price ?? spec.p, 'price') }]; break;
    case 'vline': pts = [{ t, p: bars[n - 1].close }]; break;
    case 'text': case 'price_label': case 'flag': pts = [{ t, p: num(spec.price ?? spec.p, 'price') }]; break;
    case 'callout': pts = [{ t, p: num(spec.price ?? spec.p, 'price') }, { t: toSec(spec.t2) ?? t + 8 * step, p: Number(spec.p2 ?? spec.price ?? spec.p) }]; break;
    case 'long': case 'short': pts = [{ t: t1, p: num(spec.entry, 'entry') }, { t: t2, p: num(spec.tp, 'tp') }, { t: t2, p: num(spec.sl, 'sl') }]; break;
    case 'channel': pts = [{ t: t1, p: num(spec.p1, 'p1') }, { t: t2, p: num(spec.p2, 'p2') }, { t: toSec(spec.t3) ?? t1, p: num(spec.p3, 'p3') }]; break;
    // 3 swing points A→B→C: Fibonacci extension of AB from C; pitchforks: pivot, then the two ends of the swing
    case 'fib_ext': case 'pitchfork': case 'schiff_pf': case 'mschiff_pf': pts = [{ t: t1, p: num(spec.p1, 'p1') }, { t: t2, p: num(spec.p2, 'p2') }, { t: toSec(spec.t3) ?? t2, p: num(spec.p3, 'p3') }]; break;
    case 'vp_range': pts = [{ t: t1, p: bars[n - 1].close }, { t: toSec(spec.t2) ?? lastT, p: bars[n - 1].close }]; break; // volume profile of the bars between t1 and t2
    case 'vp_anchor': pts = [{ t, p: bars[n - 1].close }]; break; // volume profile from t to the last bar
    case 'avwap': pts = [{ t, p: bars[n - 1].close }]; break; // anchored VWAP from t
    default: pts = [{ t: t1, p: num(spec.p1, 'p1') }, { t: t2, p: num(spec.p2, 'p2') }];
  }
  const style = { agent: true };
  for (const k of ['color', 'text', 'dash', 'fill', 'extend', 'rows', 'va', 'showVA', 'extendPoc', 'placement', 'widthPct', 'source', 'band1', 'band2']) if (spec[k] !== undefined) style[k] = spec[k];
  if (spec.width !== undefined) style.width = Number(spec.width) || 1;
  return { type: spec.type, pts, style };
}

async function agentTurnClaudeCode(body, emit) {
  const sid = String(body.sessionId || 'default');
  const model = CFG.models.includes(body.model) ? body.model : CFG.defaultModel;
  const st = live.get(sid) || { ccSession: (jrLoad(sid) || {}).ccSession || null }; // a chat continued from the journal resumes its Claude Code session
  st.chart = { symbol: String(body.symbol || 'BTCUSDT').toUpperCase(), interval: normTf(body.interval) || '15m', limit: body.limit };
  const ru = Number(body.replayUntil); if (Number.isFinite(ru) && ru > 0) st.chart.until = Math.floor(ru); // Bar Replay: Panda sees only revealed bars
  st.emit = emit; st.lastGood = null;
  live.set(sid, st);

  const ctxLines = [`[Chart: ${st.chart.symbol} ${st.chart.interval}, ${st.chart.limit || CFG.defaultBars} bars]`];
  if (st.chart.until) ctxLines.push(`[Bar Replay is ON: the user trains on history up to ${isoMin(st.chart.until * 1000)} UTC. run/context/bars/draw see only bars up to that moment; tests (validate, crosscheck, repaint, examples, forward, research) are blocked until Replay ends. Do not use anything you know about prices after this moment.]`);
  if (body.activeScript && body.activeScript.code) {
    fs.writeFileSync(path.join(HOME, 'agent', 'work', 'current.pine'), String(body.activeScript.code), 'utf8');
    ctxLines.push(`[Selected script "${body.activeScript.name}" is in work/current.pine — edit it if the request refers to it]`);
  }
  st.clientState = body.chartState && typeof body.chartState === 'object' ? body.chartState : null;
  const onChart = st.clientState && Array.isArray(st.clientState.scripts) ? st.clientState.scripts.filter(x => x && x.name).slice(0, 20) : [];
  if (onChart.length) ctxLines.push(`[Already on this chart: ${onChart.map(x => `${String(x.name).slice(0, 80)}${x.visible === false ? ' (hidden)' : ''}`).join('; ')}]`);
  const MODES = {
    // one line each: WHAT the user wants; HOW is in system.md / the mode files (one place, not repeated here)
    look: 'chart analysis',
    build: 'build an indicator',
    test: 'build a strategy and test it honestly',
    alert: 'build an alert on bar close and turn it into a Watch signal (watch-add)',
    code: 'fix / convert / explain the given Pine code',
    pic: 'rebuild what is shown on the attached image as Pine',
    ideas: 'suggest data-driven tool ideas for this market (short list); build one only if asked',
    video: 'strategy from a video — Read video.md first',
    research: 'research — Read research.md first',
    autosearch: 'automatic strategy search turn — Read autosearch.md first'
  };
  const LEGACY = { chart: 'look', indicator: 'build', strategy: 'test', fix: 'code', screenshot: 'pic', brainstorm: 'ideas' };
  if (LEGACY[body.mode]) body.mode = LEGACY[body.mode];
  if (MODES[body.mode]) ctxLines.push(`[Mode: ${MODES[body.mode]}]`);
  else if (/(?:youtube\.com\/(?:watch|shorts|live)|youtu\.be\/)/i.test(String(body.text || ''))) ctxLines.push(`[Mode: ${MODES.video}]`);
  const LANG_NAME = { en: 'English', uz: "Uzbek (Latin script, O'zbekcha)", ru: 'Russian' };
  if (LANG_NAME[body.lang]) ctxLines.push(`[Interface language: ${LANG_NAME[body.lang]} — reply in this language unless the user writes in another one]`);
  const imgs = saveImages(body.images);
  if (imgs.length) ctxLines.push(`[Attached images — open each with the Read tool before answering: ${imgs.join(', ')}]`);
  const prompt = `${ctxLines.join('\n')}\n\n${String(body.text || '').slice(0, 40000)}`;

  lastActiveSid = sid;
  // ASCII-only argv (Windows cmd.exe code pages mangle Cyrillic); the real prompt goes via UTF-8 stdin
  const args = ['-p', 'Handle the user request from stdin following the Pandich Lab system instructions.',
    '--output-format', 'stream-json', '--verbose',
    '--model', model,
    '--append-system-prompt-file', 'system.md',
    '--permission-mode', 'dontAsk',
    // both rule spellings (new "cmd *" and legacy "cmd:*"); PowerShell = Windows without Git Bash
    '--allowedTools', ['Read', 'Write', 'Edit', 'Glob', 'Grep', 'Bash(node ql.mjs *)', 'Bash(node ql.mjs:*)', ...(process.platform === 'win32' ? ['PowerShell(node ql.mjs *)', 'PowerShell(node ql.mjs:*)'] : [])].join(','),
    // only Pandich Lab's own settings: the user's ~/.claude (personal hooks, deny rules, plugins, CLAUDE.md) must not change Panda's behaviour
    '--setting-sources', 'project,local',
  ];
  // an auto-search turn must not see quotes or results: the bar caches, the quote archive and the stored searches (held-out
  // numbers) are closed to the file tools. Read deny rules also cover Grep, Glob, Edit and Write; Bash is limited to `node ql.mjs`.
  if (body.mode === 'autosearch') args.push('--disallowedTools', `Read(${denyPath(DATA_DIR)}/**)`);
  if (st.ccSession) args.push('--resume', st.ccSession);

  emit({ type: 'status', text: 'Думаю…' });
  await new Promise((resolve, reject) => {
    const env = claudeEnv({ ...process.env, QL_PORT: String(CFG.port), QL_SID: sid });
    // Windows: claude is a .cmd shim → run it through cmd.exe explicitly (no shell:true → no DEP0190 warning)
    const isWin = process.platform === 'win32';
    const cmd = isWin ? (process.env.ComSpec || 'cmd.exe') : CFG.claudeBin;
    const cmdArgs = isWin ? ['/d', '/s', '/c', `"${[quoteArg(CFG.claudeBin), ...args.map(quoteArg)].join(' ')}"`] : args;
    const child = st.child = spawn(cmd, cmdArgs, {
      cwd: path.join(HOME, 'agent'),
      env,
      windowsHide: true,
      windowsVerbatimArguments: isWin,
    });
    const timer = setTimeout(() => { child.kill(); reject(new Error('Claude Code: превышен таймаут')); }, (body.mode === 'research' || body.mode === 'video') ? Math.max(CFG.agentTimeoutMs, 30 * 60 * 1000) : CFG.agentTimeoutMs); // a video check (frames, examples, a grid on 1m) legitimately runs past 10 min
    let buf = '', errBuf = '', finalResult = null;
    // what the turn spent: tool calls by kind, the longest step, denials — shown under the reply and kept in the journal
    const ST = { t0: Date.now(), last: Date.now(), lastName: 'think', tools: {}, longest: { name: '', ms: 0 } };
    const stepEnd = name => { const now = Date.now(), ms = now - ST.last; if (ms > ST.longest.ms) ST.longest = { name: ST.lastName, ms }; ST.last = now; ST.lastName = name; };
    const toolKind = (name, cmd) => { if (name !== 'Bash' && name !== 'PowerShell') return name; const m = String(cmd).match(/ql\.mjs\s+([a-z-]+)/); return m ? m[1] : 'shell'; };
    child.stdout.on('data', chunk => {
      buf += chunk.toString('utf8');
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
        if (!line) continue;
        let ev; try { ev = JSON.parse(line); } catch { continue; }
        if (ev.session_id) st.ccSession = ev.session_id;
        if (ev.type === 'assistant' && ev.message && Array.isArray(ev.message.content) && !ev.parent_tool_use_id) {
          for (const b of ev.message.content) {
            if (b.type === 'text' && b.text && b.text.trim()) emit({ type: 'text', text: b.text });
            if (b.type === 'tool_use') {
              const cmd = b.input && (b.input.command || b.input.file_path) || '';
              console.log(`Panda tool: ${b.name} ${String(cmd).slice(0, 200)}`);
              const kind = toolKind(b.name, cmd); ST.tools[kind] = (ST.tools[kind] || 0) + 1; stepEnd(kind);
              emit({ type: 'status', text: b.name === 'Bash' ? (String(cmd).includes(' run ') ? 'Запускаю код на графике…' : `> ${cmd}`) : `${b.name} ${path.basename(String(cmd))}` });
            }
          }
        }
        if (ev.type === 'result') {
          finalResult = ev; stepEnd('');
          // a refused tool call is the most common "Panda can't run code" cause — keep it in the log for diagnostics
          for (const d of (ev.permission_denials || []).slice(0, 5)) console.log(`Panda: permission denied → ${d.tool_name} ${JSON.stringify(d.tool_input || {}).slice(0, 200)}`);
          if ((ev.permission_denials || []).length) AG.lastDenied = { at: Date.now(), tool: ev.permission_denials[0].tool_name, input: JSON.stringify(ev.permission_denials[0].tool_input || {}).slice(0, 200), recovered: ev.subtype === 'success' && !ev.is_error };
        }
      }
    });
    child.stderr.on('data', c => { errBuf += c.toString('utf8'); });
    child.on('error', e => { clearTimeout(timer); reject(new Error(`Не удалось запустить "${CFG.claudeBin}": ${e.message}. Установи Claude Code и залогинься (см. README).`)); });
    child.on('close', code => {
      clearTimeout(timer);
      if (finalResult) {
        const u = finalResult.usage || {};
        emit({ type: 'stats', ms: Date.now() - ST.t0, turns: finalResult.num_turns || 0, tools: ST.tools, longest: ST.longest.ms >= 1000 ? ST.longest : null,
          denied: (finalResult.permission_denials || []).length, costUsd: Number.isFinite(finalResult.total_cost_usd) ? finalResult.total_cost_usd : null,
          tokens: (u.input_tokens || 0) + (u.output_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0) || null });
      }
      if (finalResult && finalResult.is_error) return reject(new Error(`Claude Code: ${finalResult.result || finalResult.subtype || 'error'}`));
      if (code !== 0 && !finalResult) return reject(new Error(`Claude Code завершился с кодом ${code}: ${(errBuf || buf).slice(0, 800)}`));
      resolve();
    });
    child.stdin.end(prompt, 'utf8');
  });

  if (st.lastGood) {
    const name = st.lastGood.res.title || 'Script';
    const file = saveScript(name, st.lastGood.code);
    emit({ type: 'script', name, code: st.lastGood.code, file, result: st.lastGood.res });
  }
  st.emit = null;
}

// ── Backend B: Anthropic API key
async function agentTurn(body, emit) {
  if (CFG.backend !== 'api') return agentTurnClaudeCode(body, emit);
  if (!CFG.apiKey) throw new Error('BACKEND=api, но ANTHROPIC_API_KEY не задан.');
  const sid = String(body.sessionId || 'default');
  const alias = CFG.models.includes(body.model) ? body.model : CFG.defaultModel;
  const model = CFG.apiModelIds[alias] || alias;
  const chart = { symbol: String(body.symbol || 'BTCUSDT').toUpperCase(), interval: normTf(body.interval) || '15m', limit: body.limit };
  const messages = sessions.get(sid) || [];
  let userText = String(body.text || '').slice(0, 20000);
  const ctxLines = [`[Chart: ${chart.symbol} ${chart.interval}, ${chart.limit || CFG.defaultBars} bars]`];
  if (body.activeScript && body.activeScript.code) ctxLines.push(`[Selected script "${body.activeScript.name}" — edit it if the request refers to it]\n${String(body.activeScript.code).slice(0, 30000)}`);
  messages.push({ role: 'user', content: `${ctxLines.join('\n')}\n\n${userText}` });

  let lastGood = null;
  for (let step = 0; step < CFG.maxAgentSteps; step++) {
    emit({ type: 'status', text: step === 0 ? 'Думаю…' : `Шаг ${step + 1}…` });
    const resp = await callClaude(model, messages);
    messages.push({ role: 'assistant', content: resp.content });
    for (const b of resp.content) if (b.type === 'text' && b.text.trim()) emit({ type: 'text', text: b.text });
    const uses = resp.content.filter(b => b.type === 'tool_use');
    if (resp.stop_reason !== 'tool_use' || !uses.length) break;
    const results = [];
    for (const u of uses) {
      if (u.name === 'run_pine') {
        const code = String(u.input?.code || '');
        emit({ type: 'status', text: 'Запускаю код на графике…' });
        try {
          const res = await runPine({ code, ...chart });
          lastGood = { code, res };
          emit({ type: 'run', ok: true, code, summary: summarizeForAgent(res) });
          results.push({ type: 'tool_result', tool_use_id: u.id, content: summarizeForAgent(res) });
        } catch (e) {
          const msg = `ERROR: ${e && e.message ? e.message : String(e)}`;
          emit({ type: 'run', ok: false, code, summary: msg });
          results.push({ type: 'tool_result', tool_use_id: u.id, content: msg, is_error: true });
        }
      } else if (u.name === 'set_chart') {
        if (u.input?.symbol) chart.symbol = String(u.input.symbol).toUpperCase();
        if (u.input?.interval && normTf(u.input.interval)) chart.interval = normTf(u.input.interval);
        try {
          const bars = await getBars(chart.symbol, chart.interval, chart.limit);
          emit({ type: 'chart', symbol: chart.symbol, interval: chart.interval });
          results.push({ type: 'tool_result', tool_use_id: u.id, content: `Chart is now ${chart.symbol} ${chart.interval}, ${bars.length} bars, last close ${bars[bars.length - 1].close}` });
        } catch (e) {
          results.push({ type: 'tool_result', tool_use_id: u.id, content: `ERROR loading ${chart.symbol}: ${e.message}`, is_error: true });
        }
      } else {
        results.push({ type: 'tool_result', tool_use_id: u.id, content: `Unknown tool ${u.name}`, is_error: true });
      }
    }
    messages.push({ role: 'user', content: results });
  }
  // Keep history bounded: drop oldest full exchanges if too long (must start with a plain user text message)
  while (JSON.stringify(messages).length > 400000 && messages.length > 2) {
    messages.shift();
    while (messages.length && !(messages[0].role === 'user' && typeof messages[0].content === 'string')) messages.shift();
  }
  sessions.set(sid, messages);
  if (lastGood) {
    const name = lastGood.res.title || 'Script';
    const file = saveScript(name, lastGood.code);
    emit({ type: 'script', name, code: lastGood.code, file, result: lastGood.res });
  }
}

// ── saved scripts: scripts/<YYYY-MM-DD-HH-MM-SS>_<name>.pine
function listScripts() {
  let files = [];
  try { files = fs.readdirSync(CFG.scriptsDir).filter(f => f.endsWith('.pine')); } catch { /* none */ }
  return files.map(f => {
    const m = /^(\d{4}-\d{2}-\d{2})-(\d{2})-(\d{2})-(\d{2})_(.+)\.pine$/.exec(f);
    const st = fs.statSync(path.join(CFG.scriptsDir, f));
    return { file: f, name: m ? m[5].replace(/_/g, ' ') : f.replace(/\.pine$/, ''), time: m ? `${m[1]}T${m[2]}:${m[3]}:${m[4]}Z` : st.mtime.toISOString(), size: st.size };
  }).sort((a, b) => b.time.localeCompare(a.time));
}
// ── Pine completion metadata generated from the installed PineTS type declarations (what the runtime really implements)
let _pineMeta = null;
function pineMeta() {
  if (_pineMeta) return _pineMeta;
  const nsDir = path.join(__dirname, 'node_modules', 'pinets', 'dist', 'types', 'namespaces');
  const names = new Map();
  const add = (ns, list) => { const set = names.get(ns) || new Set(); for (const n of list) if (n && !/^_|^(param|constructor|any)$/.test(n)) set.add(n); names.set(ns, set); };
  const parseDts = file => {
    try {
      const src = fs.readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
      const out = [];
      for (const line of src.split('\n')) {
        if (/^\s*(private|protected|static)\b/.test(line)) continue;
        const m = /^\s+(?:get\s+|readonly\s+)?([a-z_][a-z0-9_]*)\??\s*[(:]/.exec(line); if (m) out.push(m[1]);
      }
      return out;
    } catch { return []; }
  };
  try {
    for (const d of fs.readdirSync(nsDir)) {
      const full = path.join(nsDir, d);
      if (fs.statSync(full).isDirectory()) {
        if (fs.existsSync(path.join(full, 'methods'))) add(d, fs.readdirSync(path.join(full, 'methods')).map(f => f.replace(/\.d\.ts$/, '')));
        for (const f of fs.readdirSync(full)) if (/Helper\.d\.ts$|^PineColor\.d\.ts$/.test(f)) add(d, parseDts(path.join(full, f)));
      }
    }
    for (const [ns, f] of [['str', 'Str'], ['barstate', 'Barstate'], ['syminfo', 'Syminfo'], ['timeframe', 'Timeframe'], ['session', 'Session'], ['log', 'Log'], ['runtime', 'Runtime'], ['ticker', 'Ticker']])
      add(ns, parseDts(path.join(nsDir, f + '.d.ts')));
  } catch { /* leave partial */ }
  add('color', ['aqua', 'black', 'blue', 'fuchsia', 'gray', 'green', 'lime', 'maroon', 'navy', 'olive', 'orange', 'purple', 'red', 'silver', 'teal', 'white', 'yellow']);
  _pineMeta = { version: (() => { try { return JSON.parse(fs.readFileSync(path.join(__dirname, 'node_modules', 'pinets', 'package.json'), 'utf8')).version; } catch { return '?'; } })(),
    namespaces: Object.fromEntries([...names].map(([k, v]) => [k, [...v].sort()])) };
  return _pineMeta;
}

function saveScript(name, code) {
  const safe = name.replace(/[^\w\-а-яА-ЯёЁ ]+/g, '').trim().replace(/\s+/g, '_').slice(0, 60) || 'script';
  const file = `${new Date().toISOString().replace(/[:T]/g, '-').slice(0, 19)}_${safe}.pine`;
  fs.writeFileSync(path.join(CFG.scriptsDir, file), code, 'utf8');
  return file;
}

// ───────────────────────── HTTP ─────────────────────────
function sendJSON(res, code, obj) { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(obj)); }
function readBody(req) {
  return new Promise((resolve, reject) => {
    let s = ''; req.on('data', c => { s += c; if (s.length > 5e6) { reject(new Error('body too large')); req.destroy(); } });
    req.on('end', () => { try { resolve(s ? JSON.parse(s) : {}); } catch (e) { reject(e); } });
  });
}
// ───────────────────────── HEALTH / SETTINGS (connection status for regular users) ─────────────────────────
// Every check returns plain-language text + what to do; the UI (public/settings.js) only renders it.
const AG = { lastOk: 0, lastErr: '', lastErrAt: 0 };      // last real Panda turn
const HC = { ver: null, verAt: 0, net: null, netAt: 0, test: null };
const HOMEDIR = os.homedir();
const OS_USER = (() => { try { return os.userInfo().username; } catch { return ''; } })();
const reEsc = x => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function maskPII(x) {
  let t = String(x);
  if (HOMEDIR) { t = t.split(HOMEDIR).join('~'); t = t.split(HOMEDIR.replace(/\\/g, '/')).join('~'); }
  if (OS_USER && OS_USER.length >= 3) t = t.replace(new RegExp(`([\\\\/])${reEsc(OS_USER)}(?=[\\\\/]|$)`, 'gi'), '$1<user>');
  return t
    .replace(/\b\d{6,12}:[A-Za-z0-9_-]{30,}\b/g, '<tg-token>')
    .replace(/sk-ant-[A-Za-z0-9_-]+/g, 'sk-ant-<key>')
    .replace(/#(\d{2,})(\d{3})\b/g, (_m, _a, b) => `#…${b}`);
}
const ago = t => { const s = Math.max(0, Math.round((Date.now() - t) / 1000)); return s < 60 ? `${s} с назад` : s < 3600 ? `${Math.round(s / 60)} мин назад` : s < 86400 ? `${Math.round(s / 3600)} ч назад` : `${Math.round(s / 86400)} дн назад`; };
const IS_WIN = process.platform === 'win32', IS_MAC = process.platform === 'darwin';
const CLAUDE_INSTALL = IS_WIN
  ? [{ label: 'PowerShell', text: 'irm https://claude.ai/install.ps1 | iex' }]
  : [{ label: 'Терминал', text: 'curl -fsSL https://claude.ai/install.sh | bash' }];

// Windows: Claude Code runs Panda's `node ql.mjs …` through Git Bash. Without it Claude Code falls back to its PowerShell tool,
// whose allow rules are unreliable in headless mode → we find Git Bash (or our own PortableGit) and point Claude Code at it.
const GIT_DIR = path.join(HOME, 'tools', 'git');
function gitBashPath() {
  if (!IS_WIN) return '';
  if (process.env.CLAUDE_CODE_GIT_BASH_PATH && fs.existsSync(process.env.CLAUDE_CODE_GIT_BASH_PATH)) return process.env.CLAUDE_CODE_GIT_BASH_PATH;
  const pf = [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.ProgramW6432].filter(Boolean);
  const c = [...pf.map(d => path.join(d, 'Git', 'bin', 'bash.exe')), path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Git', 'bin', 'bash.exe'), path.join(GIT_DIR, 'bin', 'bash.exe')];
  return c.find(f => { try { return fs.statSync(f).isFile(); } catch { return false; } }) || '';
}
function withGitBash(env) { const b = gitBashPath(); if (b && !env.CLAUDE_CODE_GIT_BASH_PATH) env.CLAUDE_CODE_GIT_BASH_PATH = b; return env; }

// Run the Claude Code CLI the same way the chat does (Windows: through cmd.exe because of the .cmd shim)
function runClaudeCli(args, { timeout = 30000, cwd, input } = {}) {
  return new Promise(resolve => {
    const env = claudeEnv(process.env);
    const cmd = IS_WIN ? (process.env.ComSpec || 'cmd.exe') : CFG.claudeBin;
    const cmdArgs = IS_WIN ? ['/d', '/s', '/c', `"${[quoteArg(CFG.claudeBin), ...args.map(quoteArg)].join(' ')}"`] : args;
    let out = '', err = '', done = false, child = null, timer = null;
    const fin = r => { if (!done) { done = true; clearTimeout(timer); resolve(r); } };
    try { child = spawn(cmd, cmdArgs, { cwd: cwd || HOME, env, windowsHide: true, windowsVerbatimArguments: IS_WIN }); }
    catch (e) { return resolve({ code: -1, out: '', err: e.message }); }
    timer = setTimeout(() => { try { child.kill(); } catch { /* gone */ } fin({ code: -2, out, err: err + '\ntimeout', timeout: true }); }, timeout);
    child.stdout.on('data', c => { out += c; });
    child.stderr.on('data', c => { err += c; });
    child.on('error', e => fin({ code: -1, out, err: e.message }));
    child.on('close', code => fin({ code, out, err }));
    child.stdin.on('error', () => { /* closed early */ });
    if (input !== undefined) child.stdin.end(String(input), 'utf8'); else child.stdin.end();
  });
}
const notFoundRe = /ENOENT|not recognized|не является внутренней|command not found|No such file|cannot find|9009/i;
// Turn any Claude Code error text into "what happened + what to do"
function classifyClaudeErr(text) {
  const t = String(text || '');
  if (notFoundRe.test(t) || /Не удалось запустить/.test(t)) return { code: 'missing', summary: 'Claude Code не найден', hint: 'Panda работает через программу Claude Code. Установите её и войдите в свой аккаунт Claude (нужна платная подписка Pro или Max).' };
  if (/log ?in|authenticat|credential|oauth|invalid api key|401|unauthori[sz]ed|not logged|token (has )?expired/i.test(t)) return { code: 'login', summary: 'Не выполнен вход в Claude', hint: 'Нажмите «Войти в Claude»: откроется окно Claude Code. Выберите вход через подписку Claude, подтвердите в браузере, закройте окно и нажмите «Проверить Panda».' };
  if (/rate.?limit|usage limit|limit reached|quota|429|overloaded|529/i.test(t)) return { code: 'limit', summary: 'Лимит подписки исчерпан или сервис перегружен', hint: 'Подождите, пока лимит обновится (обычно несколько часов), или переключите модель на haiku в чате.' };
  if (/ENOTFOUND|ECONNREFUSED|ETIMEDOUT|ECONNRESET|EAI_AGAIN|fetch failed|network|socket|certificate|proxy|getaddrinfo/i.test(t)) return { code: 'network', summary: 'Нет связи с серверами Claude', hint: 'Проверьте интернет. Если сеть рабочая, мешает фаервол, прокси или провайдер: попробуйте другую сеть или VPN.' };
  if (/timeout|таймаут/i.test(t)) return { code: 'timeout', summary: 'Claude Code не ответил вовремя', hint: 'Повторите проверку. Если повторяется — перезапустите приложение и проверьте интернет.' };
  return { code: 'error', summary: 'Ошибка Claude Code', hint: 'Скопируйте диагностику и отправьте разработчику.' };
}
// Installed but not on PATH yet (fresh install, app started from Explorer/Finder) → look in the standard places
function claudeCandidates() {
  const h = HOMEDIR, c = [];
  if (IS_WIN) c.push(path.join(h, '.local', 'bin', 'claude.exe'), path.join(process.env.APPDATA || path.join(h, 'AppData', 'Roaming'), 'npm', 'claude.cmd'));
  else c.push(path.join(h, '.local', 'bin', 'claude'), path.join(h, '.claude', 'local', 'claude'), '/opt/homebrew/bin/claude', '/usr/local/bin/claude', path.join(h, '.npm-global', 'bin', 'claude'));
  return c.filter(f => { try { return fs.statSync(f).isFile(); } catch { return false; } });
}
async function claudeVersion(force) {
  if (!force && HC.ver && Date.now() - HC.verAt < (HC.ver.ok ? 300000 : 20000)) return HC.ver;
  let r = await runClaudeCli(['--version'], { timeout: 25000 });
  if (r.code !== 0) {
    for (const f of claudeCandidates()) {
      if (f === CFG.claudeBin) continue;
      const prev = CFG.claudeBin; CFG.claudeBin = f;
      const r2 = await runClaudeCli(['--version'], { timeout: 25000 });
      if (r2.code === 0) { console.log(`Claude Code found at ${f}`); r = r2; break; }
      CFG.claudeBin = prev;
    }
  }
  const txt = String(r.out || '').trim();
  HC.ver = r.code === 0 && /\d+\.\d+/.test(txt) ? { ok: true, version: txt.split(/\r?\n/)[0] } : { ok: false, raw: (r.err || txt || `exit ${r.code}`).trim().slice(0, 400) };
  HC.verAt = Date.now();
  return HC.ver;
}
// Deep check: one tiny real request through the subscription (proves install + login + network)
async function claudeTest() {
  const t0 = Date.now();
  const r = await runClaudeCli(['-p', 'Reply with the single word OK', '--output-format', 'json', '--model', 'haiku'], { timeout: 120000, cwd: path.join(HOME, 'agent', 'work') });
  let j = null; try { j = JSON.parse(String(r.out).trim().split(/\r?\n/).pop()); } catch { /* not json */ }
  const ok = !!j && j.is_error === false && r.code === 0;
  const raw = ok ? '' : String((j && (j.result || j.subtype)) || r.err || r.out || `exit ${r.code}`).trim().slice(0, 600);
  HC.test = { t: Date.now(), ok, ms: Date.now() - t0, raw, ...(ok ? {} : classifyClaudeErr(raw)) };
  if (ok) { AG.lastOk = Date.now(); HC.ver = null; } else console.log(`claude test failed: ${raw}`);
  return HC.test;
}
async function probe(url, ms = 7000) {
  const t0 = Date.now();
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(ms) });
    try { await r.body?.cancel(); } catch { /* ignore */ }
    return { ok: true, status: r.status, ms: Date.now() - t0 };
  } catch (e) {
    return { ok: false, error: e.cause?.code || (e.name === 'TimeoutError' ? 'timeout' : e.message), ms: Date.now() - t0 };
  }
}
async function netProbes(force) {
  if (!force && HC.net && Date.now() - HC.netAt < 30000) return HC.net;
  const [anthropic, bnMirror, bnMain, telegram] = await Promise.all([
    probe('https://api.anthropic.com/'),
    probe('https://data-api.binance.vision/api/v3/ping'),
    probe('https://api.binance.com/api/v3/ping'),
    tg().token ? probe('https://api.telegram.org/') : Promise.resolve(null),
  ]);
  HC.net = { anthropic, bnMirror, bnMain, telegram }; HC.netAt = Date.now();
  return HC.net;
}
function mt5Item() {
  const it = { id: 'mt5', title: 'MetaTrader 5', details: [], actions: [], cmds: [] };
  if (CFG.mock) return Object.assign(it, { state: 'off', summary: 'Отключён (тестовые данные MOCK)' });
  if (!IS_WIN) return Object.assign(it, { state: 'off', summary: 'Только для Windows', hint: `Терминал MT5 подключается только на Windows. На ${IS_MAC ? 'Mac' : 'этой системе'} графики идут с Binance (крипта) — всё остальное работает.` });
  if (!CFG.mt5Enabled) return Object.assign(it, { state: 'off', summary: 'Выключен в config.json (mt5Enabled: false)' });
  if (MT5.ready) {
    const i = MT5.info || {};
    it.details.push(['Брокер / сервер', [i.company, i.server].filter(Boolean).join(' · ') || '—']);
    if (i.login) it.details.push(['Счёт', '…' + String(i.login).slice(-3)]);
    it.details.push(['Символов', String(MT5.symbols.size)]);
    it.details.push(['Время сервера', `UTC${MT5.offset >= 0 ? '+' : ''}${MT5.offset / 3600}${MT5.offsetKnown ? '' : ' (не определено — рынок закрыт?)'}`]);
    it.actions.push('mt5.reconnect');
    return Object.assign(it, { state: 'ok', summary: 'Подключён' });
  }
  it.actions.push('mt5.reconnect');
  const e = String(MT5.error || '');
  if (MT5.starting) return Object.assign(it, { state: 'idle', summary: 'Подключаюсь…' });
  if (!e) return Object.assign(it, { state: 'idle', summary: 'Ещё не подключался', hint: 'Откройте терминал MetaTrader 5, войдите в счёт и нажмите «Переподключить».' });
  it.details.push(['Ошибка', maskPII(e).slice(0, 300)]);
  if (/import MetaTrader5 failed|No module named/i.test(e)) {
    it.actions.unshift('mt5.install');
    it.cmds = [{ label: 'Командная строка', text: 'py -3 -m pip install MetaTrader5' }];
    return Object.assign(it, { state: 'warn', summary: 'Не установлен модуль MetaTrader5 для Python', hint: 'Установите модуль командой ниже (или кнопкой «Установить модуль»), затем нажмите «Переподключить».' });
  }
  if (/python not found|ENOENT|was not found|Microsoft Store|9009|not recognized/i.test(e)) {
    it.actions.unshift('mt5.install');
    it.link = { label: 'Скачать Python вручную', url: 'https://www.python.org/downloads/windows/' };
    return Object.assign(it, { state: 'warn', summary: 'Не найден Python 3', hint: 'Нажмите «Установить модуль» — программа сама скачает Python 3.13 с python.org, установит его (без прав администратора) и подключит MT5. Без MT5 работают графики Binance.' });
  }
  if (/initialize failed|IPC|terminal|Authorization/i.test(e)) return Object.assign(it, { state: 'warn', summary: 'Терминал MT5 не отвечает', hint: 'Запустите MetaTrader 5 и войдите в торговый счёт (внизу справа должен быть пинг, а не «Нет соединения»). Затем нажмите «Переподключить». Если терминалов несколько — укажите путь к нужному в config.json (mt5Path).' });
  return Object.assign(it, { state: 'warn', summary: 'MT5 недоступен', hint: 'Проверьте, что терминал запущен и залогинен, затем нажмите «Переподключить».' });
}
async function health({ force = false } = {}) {
  const [cv, net] = await Promise.all([CFG.backend === 'api' ? null : claudeVersion(force), netProbes(force)]);
  const items = [];

  // Claude / Panda
  const cl = { id: 'claude', title: 'Claude Code (Panda)', details: [], actions: [], cmds: [] };
  if (CFG.backend === 'api') {
    Object.assign(cl, CFG.apiKey ? { state: 'ok', summary: 'Через API-ключ (оплата за токены)' } : { state: 'err', summary: 'API-ключ не задан', hint: 'Укажите anthropicApiKey в config.json или переключите backend на claude-code.' });
  } else if (!cv.ok) {
    const c = classifyClaudeErr(cv.raw);
    Object.assign(cl, { state: 'err', summary: c.code === 'missing' ? c.summary : 'Claude Code не запускается', hint: c.hint });
    cl.details.push(['Путь', maskPII(CFG.claudeBin)], ['Ответ', maskPII(cv.raw).slice(0, 300)]);
    cl.cmds = CLAUDE_INSTALL; cl.link = { label: 'Инструкция Claude Code', url: 'https://docs.claude.com/en/docs/claude-code/overview' };
    cl.actions.push('claude.install');
  } else {
    const au = claudeAuth(), key = claudeKey();
    cl.auth = { mode: au.mode, key: maskKey(key), keySource: au.key ? 'settings' : key ? 'environment' : '' };
    cl.details.push(['Версия', cv.version], ['Путь', maskPII(CFG.claudeBin)], ['Способ входа', au.mode === 'apikey' ? (key ? `свой API-ключ ${maskKey(key)}` : 'API-ключ не задан') : 'подписка Claude']);
    const test = HC.test, lastErrNewer = AG.lastErr && AG.lastErrAt > AG.lastOk;
    if (test && !test.ok && test.t >= AG.lastOk) Object.assign(cl, { state: 'err', summary: test.summary, hint: test.hint }), cl.details.push(['Ответ', maskPII(test.raw).slice(0, 300)]);
    else if (lastErrNewer) { const c = classifyClaudeErr(AG.lastErr); Object.assign(cl, { state: 'err', summary: c.summary, hint: c.hint }); cl.details.push(['Последняя ошибка', `${maskPII(AG.lastErr).slice(0, 300)} (${ago(AG.lastErrAt)})`]); }
    else if (AG.lastOk) Object.assign(cl, { state: 'ok', summary: `Работает · последний ответ ${ago(AG.lastOk)}` });
    else Object.assign(cl, { state: 'idle', summary: 'Установлен, вход не проверен', hint: 'Нажмите «Проверить Panda» — будет отправлен один короткий запрос через вашу подписку.' });
    if (test) cl.details.push(['Проверка', `${test.ok ? 'успешно' : 'ошибка'} · ${ago(test.t)}${test.ok ? ` · ${(test.ms / 1000).toFixed(1)} с` : ''}`]);
    if (AG.lastDenied && Date.now() - AG.lastDenied.at < 6 * 3600e3) { cl.details.push([AG.lastDenied.recovered ? 'Отклонённая команда (Panda обошлась без неё)' : 'Заблокированная команда', `${AG.lastDenied.tool} ${maskPII(AG.lastDenied.input)} (${ago(AG.lastDenied.at)})`]); if (cl.state === 'ok' && !AG.lastDenied.recovered) Object.assign(cl, { state: 'warn', summary: 'Работает, но Panda не дали выполнить команду', hint: 'Скопируйте диагностику и отправьте разработчику — по ней видно, какая команда заблокирована.' }); }
    cl.actions.push('claude.test'); if (au.mode !== 'apikey') cl.actions.push('claude.login');
    if (au.mode === 'apikey' && !key) Object.assign(cl, { state: 'err', summary: 'Выбран вход по API-ключу, но ключ не задан', hint: 'Вставьте ключ из Claude Console (platform.claude.com → API keys) и нажмите «Сохранить», или выберите «Подписка Claude».' });
    else if (au.mode === 'apikey' && cl.state === 'err' && /вход/i.test(cl.summary)) Object.assign(cl, { summary: 'API-ключ не принят', hint: 'Проверьте, что ключ скопирован целиком, не отозван и на счёте Anthropic есть баланс (Claude Console → Billing).' });
    if (IS_WIN) {
      const gb = gitBashPath();
      cl.details.push(['Оболочка', gb ? `Git Bash · ${maskPII(gb)}` : 'нет Git Bash (только PowerShell)']);
      if (!gb) {
        cl.actions.push('git.install');
        if (cl.state === 'ok' || cl.state === 'idle') Object.assign(cl, { state: 'warn', summary: cl.summary + ' · нет Git Bash', hint: 'Без Git Bash Panda может не суметь запустить код на графике. Нажмите «Установить Git Bash» — он поставится в папку программы, без прав администратора.' });
      }
    }
  }
  if (CFG.backend !== 'api' && !net.anthropic.ok && cl.state !== 'err') Object.assign(cl, { state: 'warn', summary: cl.summary + ' · нет связи с Anthropic', hint: 'Серверы Claude не отвечают: проверьте интернет, фаервол или VPN.' });
  // plain flags for the welcome tour: is Claude Code installed, and has Panda actually answered since the last error
  cl.missing = CFG.backend !== 'api' && !cv.ok;
  cl.ready = CFG.backend === 'api' ? !!CFG.apiKey : (cv.ok && cl.state !== 'err' && !!AG.lastOk);
  items.push(cl);

  items.push(mt5Item());

  // Binance
  const bn = { id: 'binance', title: 'Binance (крипта)', details: [], actions: [], cmds: [] };
  const fmtP = p => p.ok ? `${p.status === 200 ? 'доступен' : 'HTTP ' + p.status} · ${p.ms} мс` : `нет связи (${p.error})`;
  bn.details.push(['data-api.binance.vision', fmtP(net.bnMirror)], ['api.binance.com', fmtP(net.bnMain)]);
  const okP = p => p.ok && p.status === 200;
  if (okP(net.bnMirror) || okP(net.bnMain)) Object.assign(bn, { state: 'ok', summary: `Доступен · ${Math.min(...[net.bnMirror, net.bnMain].filter(okP).map(p => p.ms))} мс` });
  else if ([net.bnMirror, net.bnMain].some(p => p.ok && (p.status === 451 || p.status === 403))) Object.assign(bn, { state: 'err', summary: 'Binance блокирует ваш регион', hint: 'Котировки крипты недоступны из вашей страны/сети. Нужен VPN или другая сеть.' });
  else Object.assign(bn, { state: 'err', summary: 'Нет связи с Binance', hint: 'Проверьте интернет. Если интернет есть — сайт может блокировать провайдер или фаервол; попробуйте VPN.' });
  items.push(bn);

  // Internet → Anthropic (shown separately: explains Panda problems)
  const nt = { id: 'net', title: 'Интернет', details: [], actions: [], cmds: [] };
  nt.details.push(['api.anthropic.com (Panda)', net.anthropic.ok ? `доступен · ${net.anthropic.ms} мс` : `нет связи (${net.anthropic.error})`]);
  if (net.telegram) nt.details.push(['api.telegram.org', net.telegram.ok ? `доступен · ${net.telegram.ms} мс` : `нет связи (${net.telegram.error})`]);
  const anyNet = net.anthropic.ok || net.bnMirror.ok || net.bnMain.ok;
  if (!anyNet) Object.assign(nt, { state: 'err', summary: 'Нет интернета', hint: 'Ни один сервис не отвечает. Проверьте подключение к сети.' });
  else if (!net.anthropic.ok) Object.assign(nt, { state: 'warn', summary: 'Серверы Claude недоступны', hint: 'Интернет есть, но api.anthropic.com не отвечает — Panda работать не будет. Возможно, мешает провайдер, фаервол или прокси: попробуйте другую сеть или VPN.' });
  else if (net.anthropic.status === 403) Object.assign(nt, { state: 'warn', summary: 'Anthropic ответил 403', hint: 'Доступ к Claude из вашей сети может быть ограничен. Если Panda не отвечает — попробуйте другую сеть или VPN.' });
  else if (net.telegram && !net.telegram.ok) Object.assign(nt, { state: 'warn', summary: 'Telegram недоступен', hint: 'Сигналы Watch в Telegram не дойдут: api.telegram.org не отвечает (часто блокируется провайдером).' });
  else Object.assign(nt, { state: 'ok', summary: 'В порядке' });
  items.push(nt);

  // Telegram + Watch
  const t = tg();
  const tgi = { id: 'telegram', title: 'Telegram (сигналы Watch)', details: [], actions: ['tg.setup'], cmds: [] };
  if (t.token && t.chatId) { Object.assign(tgi, { state: 'ok', summary: `Бот @${t.bot || '?'} → ${t.chatTitle || 'чат ' + t.chatId}` }); tgi.actions.push('tg.test'); }
  else if (t.token) Object.assign(tgi, { state: 'warn', summary: `Бот @${t.bot || '?'} подключён, чат не выбран`, hint: 'Напишите боту любое сообщение в Telegram и нажмите «Найти чат» в панели Watch.' });
  else Object.assign(tgi, { state: 'off', summary: 'Не настроен (необязательно)', hint: 'Нужен только чтобы получать сигналы Watch на телефон.' });
  const on = W.list.filter(w => w.enabled !== false).length;
  tgi.details.push(['Watch', W.list.length ? `${on} из ${W.list.length} активны` : 'нет наблюдений']);
  items.push(tgi);
  // YouTube videos for Panda (optional tool)
  const yt = await ytdlp();
  items.push(yt.cmd ? { id: 'ytdlp', title: 'Видео YouTube', state: 'ok', summary: `yt-dlp ${yt.ver}`, details: [], actions: [], cmds: [] }
    : { id: 'ytdlp', title: 'Видео YouTube', state: 'off', summary: 'не установлено (по желанию)', hint: 'Чтобы Panda разбирала стратегии из видео YouTube по ссылке, нужна бесплатная программа yt-dlp (официальный релиз с GitHub, ~15–35 МБ). Она скачивает только субтитры и описание, не видео.', details: [], actions: ['ytdlp.install'], cmds: [] });

  const rank = { err: 3, warn: 2, ok: 1, idle: 0, off: 0 };
  const worst = items.filter(i => i.id !== 'telegram').reduce((a, i) => rank[i.state] > rank[a] ? i.state : a, 'ok');
  return {
    t: Date.now(), overall: worst, items,
    app: { ui: uiVersion(), started: STARTED_AT, port: CFG.port, desktop: DESKTOP, platform: process.platform, arch: process.arch, node: process.versions.node, electron: process.versions.electron || null, backend: CFG.backend, mock: CFG.mock, home: maskPII(HOME) },
  };
}
function diagnosticsText(h, extra = '') {
  const tag = { ok: 'OK  ', warn: 'WARN', err: 'ERR ', idle: '··  ', off: 'off ' };
  const L = [`Pandich Lab — диагностика · ${new Date().toISOString()}`,
    `ui ${h.app.ui} · ${h.app.desktop ? 'desktop' : 'web'} · ${h.app.platform}/${h.app.arch} · node ${h.app.node}${h.app.electron ? ' · electron ' + h.app.electron : ''} · port ${h.app.port} · backend ${h.app.backend}${h.app.mock ? ' · MOCK' : ''}`,
    `started ${h.app.started} · home ${h.app.home}`, '', '── Статус ──'];
  for (const i of h.items) {
    L.push(`[${tag[i.state] || i.state}] ${i.title}: ${i.summary}`);
    for (const [k, v] of i.details || []) L.push(`        ${k}: ${v}`);
  }
  if (extra) L.push('', extra);
  L.push('', `── Лог сервера (последние ${Math.min(LOGBUF.length, 200)} строк) ──`, ...LOGBUF.slice(-200));
  return maskPII(L.join('\n'));
}
// Actions that start programs: only from our own page (blocks other websites poking 127.0.0.1)
function localOrigin(req) {
  const o = req.headers.origin; if (!o) return true;
  try { return ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(o).hostname); } catch { return false; }
}
function openClaudeLogin() {
  const env = claudeEnv(process.env);
  if (IS_WIN) {
    const p = spawn(process.env.ComSpec || 'cmd.exe', ['/d', '/c', 'start', '"Claude Code login"', 'cmd', '/k', quoteArg(CFG.claudeBin)], { env, detached: true, stdio: 'ignore', windowsHide: false, windowsVerbatimArguments: true });
    p.unref(); return { ok: true };
  }
  if (IS_MAC) {
    const bin = CFG.claudeBin.replace(/'/g, `'\\''`).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
    const p = spawn('osascript', ['-e', `tell application "Terminal" to do script "${claudeAuth().mode === 'apikey' ? '' : 'unset ANTHROPIC_API_KEY; '}'${bin}'"`, '-e', 'tell application "Terminal" to activate'], { detached: true, stdio: 'ignore' });
    p.unref(); return { ok: true };
  }
  return { ok: false, error: 'Откройте терминал и выполните команду: claude' };
}
// One-click installers (same commands as the desktop setup wizard); output tail goes back to the UI
function runCmd(cmd, args, timeout = 600000) {
  return new Promise(resolve => {
    let out = '', p, timer;
    try { p = spawn(cmd, args, { windowsHide: true, env: process.env }); } catch (e) { return resolve({ code: -1, out: e.message }); }
    timer = setTimeout(() => { try { p.kill(); } catch { /* gone */ } }, timeout);
    p.stdout.on('data', c => { out += c; }); p.stderr.on('data', c => { out += c; });
    p.on('error', e => { clearTimeout(timer); resolve({ code: -1, out: out + e.message }); });
    p.on('close', code => { clearTimeout(timer); resolve({ code, out }); });
  });
}
async function installClaude() {
  const r = IS_WIN
    ? await runCmd('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', 'irm https://claude.ai/install.ps1 | iex'])
    : await runCmd('/bin/bash', ['-lc', 'curl -fsSL https://claude.ai/install.sh | bash']);
  console.log(`claude install: exit ${r.code}`);
  HC.ver = null; const v = await claudeVersion(true);
  return { ok: v.ok, out: maskPII(r.out).slice(-1500) };
}
async function download(url, file, minBytes) {
  const r = await fetch(url, { headers: { 'user-agent': 'pandich-lab' }, signal: AbortSignal.timeout(900000) });
  if (!r.ok || !r.body) throw new Error(`HTTP ${r.status}`);
  const out = fs.createWriteStream(file);
  for await (const chunk of r.body) if (!out.write(chunk)) await new Promise(res => out.once('drain', res));
  await new Promise((res, rej) => out.end(e => e ? rej(e) : res()));
  if (fs.statSync(file).size < minBytes) throw new Error('файл скачался не полностью');
}
// Git Bash for Claude Code: official PortableGit (git-for-windows releases), unpacked into our folder — no admin, no installer UI
async function installGit() {
  if (!IS_WIN) return { ok: true, out: 'не нужен на этой системе' };
  if (gitBashPath()) return { ok: true, out: `уже есть: ${maskPII(gitBashPath())}` };
  const tmp = path.join(os.tmpdir(), `PortableGit-${Date.now()}.7z.exe`);
  try {
    const rel = await (await fetch('https://api.github.com/repos/git-for-windows/git/releases/latest', { headers: { 'user-agent': 'pandich-lab', accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(20000) })).json();
    const asset = (rel.assets || []).find(a => /^PortableGit-[\d.]+(-\d+)?-64-bit\.7z\.exe$/.test(a.name));
    if (!asset) throw new Error('PortableGit не найден в последнем релизе git-for-windows');
    console.log(`git: downloading ${asset.name}`);
    await download(asset.browser_download_url, tmp, 20e6);
    fs.mkdirSync(GIT_DIR, { recursive: true });
    const r = await runCmd(tmp, ['-y', `-o${GIT_DIR}`], 600000); // 7-Zip self-extractor: silent, into GIT_DIR
    if (!fs.existsSync(path.join(GIT_DIR, 'bin', 'bash.exe'))) throw new Error(`распаковка не удалась (код ${r.code})`);
    console.log('git: PortableGit ready');
    return { ok: true, out: `Git Bash установлен: ${maskPII(path.join(GIT_DIR, 'bin', 'bash.exe'))}` };
  } catch (e) { console.log(`git install failed: ${e.message}`); return { ok: false, out: e.message }; }
  finally { try { fs.unlinkSync(tmp); } catch { /* temp */ } }
}
// ───────── YouTube → transcript for Panda, through yt-dlp (open-source; official release binary installed on demand) ─────────
const YT_DIR = path.join(HOME, 'tools', 'yt-dlp'), YT_BIN = path.join(YT_DIR, IS_WIN ? 'yt-dlp.exe' : 'yt-dlp');
const YT_URL = `https://github.com/yt-dlp/yt-dlp/releases/latest/download/${IS_WIN ? 'yt-dlp.exe' : IS_MAC ? 'yt-dlp_macos' : 'yt-dlp'}`;
const YT = { cmd: null, ver: '', checked: 0 };
function runSplit(cmd, args, timeout = 120000) { // like runCmd, but stdout and stderr apart (yt-dlp prints JSON on stdout, warnings on stderr)
  return new Promise(resolve => {
    let out = '', err = '', p, timer;
    try { p = spawn(cmd, args, { windowsHide: true, env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' } }); } catch (e) { return resolve({ code: -1, out: '', err: e.message }); }
    timer = setTimeout(() => { try { p.kill(); } catch { /* gone */ } }, timeout);
    p.stdout.setEncoding('utf8'); p.stderr.setEncoding('utf8');
    p.stdout.on('data', c => { out += c; }); p.stderr.on('data', c => { err += c; });
    p.on('error', e => { clearTimeout(timer); resolve({ code: -1, out, err: err + e.message }); });
    p.on('close', code => { clearTimeout(timer); resolve({ code, out, err }); });
  });
}
async function ytdlp(force) {
  if (!force && YT.checked && Date.now() - YT.checked < 600000) return YT;
  const cands = [];
  if (fs.existsSync(YT_BIN)) cands.push([YT_BIN, []]);
  cands.push([IS_WIN ? 'yt-dlp.exe' : 'yt-dlp', []]);
  for (const [py, pa] of pythonCandidates()) cands.push([py, [...pa, '-m', 'yt_dlp']]);
  YT.cmd = null; YT.ver = '';
  for (const [c, a] of cands) {
    const r = await runSplit(c, [...a, '--version'], 30000);
    if (r.code === 0 && /^\d{4}\.\d/.test(r.out.trim())) { YT.cmd = [c, a]; YT.ver = r.out.trim().split('\n')[0]; break; }
  }
  YT.checked = Date.now(); return YT;
}
async function installYtdlp() {
  try {
    fs.mkdirSync(YT_DIR, { recursive: true });
    const tmp = YT_BIN + '.part';
    console.log(`yt-dlp: downloading ${YT_URL}`);
    await download(YT_URL, tmp, 2e6);
    if (!IS_WIN) fs.chmodSync(tmp, 0o755);
    fs.renameSync(tmp, YT_BIN);
    const y = await ytdlp(true);
    if (!y.cmd) throw new Error('файл скачан, но не запускается');
    console.log(`yt-dlp ${y.ver} ready`);
    return { ok: true, out: `yt-dlp ${y.ver}` };
  } catch (e) { console.log(`yt-dlp install failed: ${e.message}`); return { ok: false, out: e.message }; }
}
function ytId(u) {
  const s = String(u || '').trim();
  const m = s.match(/(?:youtube\.com\/(?:watch\?(?:.*&)?v=|shorts\/|live\/|embed\/)|youtu\.be\/)([A-Za-z0-9_-]{11})/) || s.match(/^([A-Za-z0-9_-]{11})$/);
  return m ? m[1] : null;
}
const mmss = ms => { const t = Math.floor(ms / 1000), h = Math.floor(t / 3600), m = Math.floor(t / 60) % 60, x = t % 60; return (h ? `${h}:${String(m).padStart(2, '0')}` : String(m)) + ':' + String(x).padStart(2, '0'); };
// json3 captions → lines of ~20 s with a [m:ss] stamp
function json3Text(j) {
  const out = []; let cur = null;
  for (const e of (j.events || [])) {
    if (!e.segs) continue;
    const txt = e.segs.map(s => s.utf8 || '').join('').replace(/\s+/g, ' ').trim(); if (!txt) continue;
    const t = e.tStartMs || 0;
    if (!cur || t - cur.t > 20000) { cur = { t, parts: [] }; out.push(cur); }
    if (cur.parts[cur.parts.length - 1] !== txt) cur.parts.push(txt);
  }
  return out.map(l => `[${mmss(l.t)}] ${l.parts.join(' ')}`).join('\n');
}
async function ytFetch(url) {
  const id = ytId(url); if (!id) throw new Error('Не похоже на ссылку YouTube');
  const Y = await ytdlp(); if (!Y.cmd) { const e = new Error('Для видео нужен yt-dlp — он не установлен. Установите его в «Настройках» (карточка «Видео YouTube») или кнопкой в чате.'); e.code = 'NO_YTDLP'; throw e; }
  const [cmd, pre] = Y.cmd, watch = `https://www.youtube.com/watch?v=${id}`;
  const work = path.join(HOME, 'agent', 'work'), dir = path.join(os.tmpdir(), `ql-yt-${id}-${Date.now()}`);
  fs.mkdirSync(dir, { recursive: true });
  try {
    let r = await runSplit(cmd, [...pre, '-J', '--skip-download', '--no-warnings', '--no-playlist', watch], 120000);
    if (r.code !== 0 && cmd === YT_BIN) { await runSplit(cmd, ['-U'], 120000); r = await runSplit(cmd, [...pre, '-J', '--skip-download', '--no-warnings', '--no-playlist', watch], 120000); } // YouTube changed → update once
    if (r.code !== 0) {
      const er = r.err || '';
      if (/not a bot|Sign in to confirm/i.test(er)) throw new Error('YouTube просит подтвердить, что вы не бот (так бывает с VPN, прокси или общего IP). Попробуйте без VPN или позже.');
      if (/Private video|members-only|This video is unavailable|Video unavailable/i.test(er)) throw new Error('Видео недоступно: приватное, только для спонсоров или удалено.');
      throw new Error(`yt-dlp не смог прочитать видео: ${maskPII(er.trim().split('\n').slice(-2).join(' ')).slice(0, 300)}`);
    }
    const meta = JSON.parse(r.out);
    const lang = String(meta.language || '').toLowerCase(), base = lang.split('-')[0], subs = meta.subtitles || {}, auto = meta.automatic_captions || {};
    // caption candidates, best first: author's subtitles in the video language → original auto captions → ru/en/uz
    const ci = (o, k) => Object.keys(o).find(x => x.toLowerCase() === k.toLowerCase());
    const starts = (o, b2) => Object.keys(o).filter(x => x !== 'live_chat' && x.toLowerCase().split('-')[0] === b2);
    const cands = [];
    const push = (kind, key) => { if (key && !cands.some(c => c.key === key && c.kind === kind)) cands.push({ kind, key }); };
    for (const b2 of [base, 'ru', 'en', 'uz'].filter(Boolean)) for (const k of starts(subs, b2)) push('manual', k);
    if (base) { push('auto', ci(auto, `${base}-orig`)); push('auto', ci(auto, base)); }
    for (const b2 of ['ru', 'en', 'uz']) { push('auto', ci(auto, `${b2}-orig`)); push('auto', ci(auto, b2)); }
    let transcript = '', kind = null, key = null;
    for (const c of cands.slice(0, 4)) {
      await runSplit(cmd, [...pre, '--skip-download', '--no-warnings', '--no-playlist', c.kind === 'manual' ? '--write-subs' : '--write-auto-subs', '--sub-langs', c.key, '--sub-format', 'json3', '-o', path.join(dir, 'v.%(ext)s'), watch], 180000);
      const f = fs.readdirSync(dir).find(x => x.endsWith('.json3'));
      if (f) { try { transcript = json3Text(JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'))); } catch { transcript = ''; } fs.rmSync(path.join(dir, f), { force: true }); }
      if (transcript) { kind = c.kind; key = c.key; break; }
    }
    const chapters = (meta.chapters || []).map(c => `- [${mmss((c.start_time || 0) * 1000)}] ${c.title}`).join('\n');
    const md = [`# ${meta.title || id}`, '', `- URL: ${watch}`, `- Канал: ${meta.channel || meta.uploader || '—'}`, `- Длительность: ${mmss((meta.duration || 0) * 1000)}`, `- Дата: ${meta.upload_date || '—'}`,
      `- Язык: ${lang || '—'}; субтитры: ${key ? `${kind === 'manual' ? 'авторские' : 'автоматические'} (${key})` : 'нет'}`, '',
      '## Описание', '', String(meta.description || '—').slice(0, 4000), '', chapters ? `## Главы\n\n${chapters}\n` : '', '## Расшифровка', '', transcript || '(субтитров нет — правила придётся брать из описания и скриншотов)'].join('\n');
    const mdName = `video_${id}.md`; fs.writeFileSync(path.join(work, mdName), md, 'utf8');
    let thumb = null;
    try { if (meta.thumbnail && /^https:\/\/i\.ytimg\.com\//.test(meta.thumbnail)) { const tr = await fetch(meta.thumbnail, { signal: AbortSignal.timeout(15000) }); if (tr.ok) { thumb = `video_${id}.jpg`; fs.writeFileSync(path.join(work, thumb), Buffer.from(await tr.arrayBuffer())); } } } catch { /* optional */ }
    return { id, url: watch, title: meta.title || id, channel: meta.channel || meta.uploader || '', duration: meta.duration || 0, lang, subs: key ? `${kind}:${key}` : null,
      words: transcript ? transcript.split(/\s+/).length : 0, file: `work/${mdName}`, thumb: thumb ? `work/${thumb}` : null,
      chapterStarts: (meta.chapters || []).map(c => +c.start_time || 0).filter(Number.isFinite), transcript };
  } finally { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* temp */ } }
}
// ───────── watching the video: download it (video stream only, no ffmpeg needed) and let the Lab window pick key frames ─────────
// The page decodes the file in a hidden <video>, scans it for visual changes and posts JPEG frames back; Panda then Reads them.
const VFRAMES = new Map(); // token → job
const parseTranscript = txt => String(txt || '').split('\n').map(l => { const m = l.match(/^\[(?:(\d+):)?(\d+):(\d{2})\]\s*(.*)$/); return m ? { t: (+(m[1] || 0)) * 3600 + (+m[2]) * 60 + (+m[3]), text: m[4] } : null; }).filter(Boolean);
async function ytFrames(st, v) {
  if (!st || !st.emit) return { ok: false, why: 'нет открытого окна Lab, которое может посмотреть видео' };
  const Y = await ytdlp(); if (!Y.cmd) return { ok: false, why: 'нет yt-dlp' };
  const [cmd, pre] = Y.cmd;
  const dir = path.join(os.tmpdir(), `ql-ytv-${v.id}-${Date.now()}`); fs.mkdirSync(dir, { recursive: true });
  try {
    // both sides ≤ 1280 → 1280×720 for normal videos and 720×1280 for vertical shorts (charts stay readable); long videos smaller
    const m = v.duration > 2400 ? 854 : 1280, lim = `[width<=${m}][height<=${m}]`;
    const fmt = `bv*${lim}[vcodec^=avc1]/bv*${lim}[vcodec^=vp9]/bv*${lim}[vcodec^=vp09]/bv*${lim}/b${lim}/b`;
    st.emit({ type: 'status', text: 'Скачиваю видео, чтобы посмотреть кадры…' });
    const r = await runSplit(cmd, [...pre, '-f', fmt, '--no-playlist', '--no-warnings', '--no-part', '-o', path.join(dir, 'v.%(ext)s'), v.url], 900000);
    const f = fs.readdirSync(dir).find(x => /^v\.(mp4|webm|mkv|mov|m4v)$/i.test(x));
    if (!f) return { ok: false, why: `не удалось скачать видео: ${maskPII(String(r.err || '').trim().split('\n').slice(-1)[0] || 'нет файла').slice(0, 200)}` };
    return await framesFromFile(st, v, path.join(dir, f));
  } finally { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* temp */ } }
}
async function framesFromFile(st, v, file) {
  const token = Math.random().toString(36).slice(2) + Date.now().toString(36);
  const job = { token, id: v.id, file, frames: [], error: null, done: null };
  const finished = new Promise(res => { job.done = res; });
  VFRAMES.set(token, job);
  try {
    const max = v.duration <= 90 ? 16 : 20;
    st.emit({ type: 'video-frames', token, url: `/api/video/file/${token}`, duration: v.duration, chapters: v.chapterStarts || [], max });
    const ok = await Promise.race([finished.then(() => true), new Promise(r => setTimeout(() => r(false), 300000))]);
    if (!job.frames.length) return { ok: false, why: job.error || (ok ? 'окно Lab не смогло прочитать видео' : 'окно Lab не прислало кадры за 5 минут (закрыто?)') };
    const work = path.join(HOME, 'agent', 'work'), lines = parseTranscript(v.transcript);
    for (const old of fs.readdirSync(work).filter(x => x.startsWith(`video_${v.id}_f`))) { try { fs.unlinkSync(path.join(work, old)); } catch { /* ignore */ } }
    const frames = job.frames.sort((a, b) => a.t - b.t).slice(0, 24).map((fr, i) => {
      const name = `video_${v.id}_f${String(i + 1).padStart(2, '0')}_${mmss(fr.t * 1000).replace(':', 'm')}s.jpg`;
      fs.writeFileSync(path.join(work, name), fr.buf);
      const near = lines.filter(l => l.t <= fr.t + 2).slice(-1)[0];
      return { t: fr.t, file: `work/${name}`, said: near ? near.text.slice(0, 160) : '' };
    });
    const md = ['', `## Кадры (${frames.length}) — ключевые моменты, выбраны по смене картинки и главам`, '',
      ...frames.map(fr => `- [${mmss(fr.t * 1000)}] ${fr.file}${fr.said ? ` — рядом звучит: «${fr.said}»` : ''}`), ''].join('\n');
    fs.appendFileSync(path.join(work, `video_${v.id}.md`), md, 'utf8');
    return { ok: true, frames };
  } finally { VFRAMES.delete(token); }
}

// Python for MT5: official python.org installer, per-user, silent, adds itself to PATH. MetaTrader5 has cp313/cp314 win_amd64 wheels.
const PY_URL = 'https://www.python.org/ftp/python/3.13.16/python-3.13.16-amd64.exe';
async function installPython() {
  if (!IS_WIN) return { ok: false, out: 'Python для MT5 нужен только на Windows' };
  const tmp = path.join(os.tmpdir(), path.basename(PY_URL));
  try {
    console.log('python: downloading 3.13');
    await download(PY_URL, tmp, 10e6);
    const r = await runCmd(tmp, ['/quiet', 'InstallAllUsers=0', 'PrependPath=1', 'Include_launcher=1', 'InstallLauncherAllUsers=0', 'Include_test=0', 'Include_doc=0'], 600000);
    if (r.code !== 0) throw new Error(`установщик завершился с кодом ${r.code}${r.code === 1602 ? ' (отменено)' : ''}`);
    if (!winPythonDirs().length) throw new Error('Python установлен, но не найден');
    console.log(`python: installed ${winPythonDirs()[0]}`);
    return { ok: true, out: `Python установлен: ${maskPII(winPythonDirs()[0])}` };
  } catch (e) { console.log(`python install failed: ${e.message}`); return { ok: false, out: e.message }; }
  finally { try { fs.unlinkSync(tmp); } catch { /* temp */ } }
}
async function installMT5Module() {
  const tryPip = async () => {
    let last = { code: -1, out: 'Python 3 не найден' };
    for (const [bin, args] of pythonCandidates()) {
      last = await runCmd(bin, [...args, '-m', 'pip', 'install', '--upgrade', 'MetaTrader5'], 300000);
      if (last.code === 0) break;
    }
    return last;
  };
  let last = await tryPip();
  // no Python, or an old / 32-bit one without MetaTrader5 wheels → install Python 3.13 (per-user) and retry
  if (last.code !== 0 && IS_WIN && !CFG.pythonCmd && !winPythonDirs().some(d => /Python31[34]$/.test(d))) {
    const py = await installPython();
    if (!py.ok) return { ok: false, out: `Python: ${py.out}\n${maskPII(last.out).slice(-800)}` };
    last = await tryPip();
  }
  console.log(`MetaTrader5 module install: exit ${last.code}`);
  const ok = last.code === 0;
  if (ok) await mt5Reconnect();
  return { ok, out: maskPII(last.out).slice(-1500) };
}
async function mt5Reconnect() {
  if (MT5.starting) { try { await MT5.starting; } catch { /* ignore */ } }
  try { if (MT5.proc) MT5.proc.kill(); } catch { /* gone */ }
  MT5.proc = null; MT5.ready = false; MT5.error = null; MT5.lastStartTry = 0;
  await new Promise(r => setTimeout(r, 300));
  MT5.lastStartTry = 0;
  return startMT5();
}

const STATIC = {
  '/': ['public/index.html', 'text/html; charset=utf-8'],
  '/app.js': ['public/app.js', 'text/javascript; charset=utf-8'],
  '/drawings.js': ['public/drawings.js', 'text/javascript; charset=utf-8'],
  '/panels.js': ['public/panels.js', 'text/javascript; charset=utf-8'],
  '/chartui.js': ['public/chartui.js', 'text/javascript; charset=utf-8'],
  '/multichart.js': ['public/multichart.js', 'text/javascript; charset=utf-8'],
  '/replay.js': ['public/replay.js', 'text/javascript; charset=utf-8'],
  '/watch.js': ['public/watch.js', 'text/javascript; charset=utf-8'],
  '/library.js': ['public/library.js', 'text/javascript; charset=utf-8'],
  '/settings.js': ['public/settings.js', 'text/javascript; charset=utf-8'],
  '/onboard.js': ['public/onboard.js', 'text/javascript; charset=utf-8'],
  '/validate.js': ['public/validate.js', 'text/javascript; charset=utf-8'],
  '/repaint.js': ['public/repaint.js', 'text/javascript; charset=utf-8'],
  '/forward.js': ['public/forward.js', 'text/javascript; charset=utf-8'],
  '/desk.js': ['public/desk.js', 'text/javascript; charset=utf-8'],
  '/shell.js': ['public/shell.js', 'text/javascript; charset=utf-8'],
  '/fonts/inter-latin-wght-normal.woff2': ['public/fonts/inter-latin-wght-normal.woff2', 'font/woff2'],
  '/fonts/inter-cyrillic-wght-normal.woff2': ['public/fonts/inter-cyrillic-wght-normal.woff2', 'font/woff2'],
  '/fonts/jetbrains-mono-latin-400-normal.woff2': ['public/fonts/jetbrains-mono-latin-400-normal.woff2', 'font/woff2'],
  '/fonts/jetbrains-mono-cyrillic-400-normal.woff2': ['public/fonts/jetbrains-mono-cyrillic-400-normal.woff2', 'font/woff2'],
  '/fonts/jetbrains-mono-latin-500-normal.woff2': ['public/fonts/jetbrains-mono-latin-500-normal.woff2', 'font/woff2'],
  '/fonts/jetbrains-mono-cyrillic-500-normal.woff2': ['public/fonts/jetbrains-mono-cyrillic-500-normal.woff2', 'font/woff2'],
  '/desk-office.js': ['public/desk-office.js', 'text/javascript; charset=utf-8'],
  '/desk-builder.js': ['public/desk-builder.js', 'text/javascript; charset=utf-8'],
  '/watchlist.js': ['public/watchlist.js', 'text/javascript; charset=utf-8'],
  '/broker.js': ['public/broker.js', 'text/javascript; charset=utf-8'],
  '/search.js': ['public/search.js', 'text/javascript; charset=utf-8'],
  '/profile-core.js': ['public/profile-core.js', 'text/javascript; charset=utf-8'],
  '/profile.js': ['public/profile.js', 'text/javascript; charset=utf-8'],
  '/journal.js': ['public/journal.js', 'text/javascript; charset=utf-8'],
  '/i18n.js': ['public/i18n.js', 'text/javascript; charset=utf-8'],
  '/i18n-dict.js': ['public/i18n-dict.js', 'text/javascript; charset=utf-8'],
  '/style.css': ['public/style.css', 'text/css; charset=utf-8'],
  '/chat.html': ['public/chat.html', 'text/html; charset=utf-8'],
  '/vendor/lwc.js': ['node_modules/lightweight-charts/dist/lightweight-charts.standalone.production.js', 'text/javascript; charset=utf-8'],
};

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  try {
    if (req.method === 'GET' && url.pathname.startsWith('/vendor/monaco/')) {
      const root = path.join(__dirname, 'node_modules', 'monaco-editor', 'min');
      const full = path.normalize(path.join(root, decodeURIComponent(url.pathname.slice('/vendor/monaco/'.length))));
      if (!full.startsWith(root) || !fs.existsSync(full) || fs.statSync(full).isDirectory()) return sendJSON(res, 404, { error: 'not found' });
      const ext = path.extname(full).toLowerCase();
      const type = { '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.ttf': 'font/ttf', '.json': 'application/json', '.svg': 'image/svg+xml' }[ext] || 'application/octet-stream';
      res.writeHead(200, { 'content-type': type, 'cache-control': 'max-age=86400' });
      return fs.createReadStream(full).pipe(res);
    }
    if (req.method === 'GET' && STATIC[url.pathname]) {
      const [f, type] = STATIC[url.pathname];
      res.writeHead(200, { 'content-type': type, 'cache-control': 'no-cache' });
      return fs.createReadStream(path.join(__dirname, f)).pipe(res);
    }
    if (req.method === 'GET' && url.pathname === '/api/config') {
      return sendJSON(res, 200, { backend: CFG.backend, models: CFG.models, defaultModel: CFG.defaultModel, hasKey: !!CFG.apiKey, mock: CFG.mock, intervals: TF_PRESETS, mt5: { ready: MT5.ready, error: MT5.error, server: MT5.info?.server || null } });
    }
    if (req.method === 'GET' && url.pathname === '/api/health') return sendJSON(res, 200, await health({ force: url.searchParams.get('force') === '1' }));
    if (req.method === 'GET' && url.pathname === '/api/diagnostics') {
      const h = await health({ force: true });
      res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-cache' });
      return res.end(diagnosticsText(h));
    }
    if (req.method === 'POST' && /^\/api\/(health\/claude-test|claude\/login|claude\/install|claude\/auth|mt5\/reconnect|mt5\/install|git\/install|python\/install|ytdlp\/install)$/.test(url.pathname)) {
      if (!localOrigin(req)) return sendJSON(res, 403, { error: 'forbidden origin' });
      const pb = await readBody(req).catch(() => ({}));
      if (url.pathname === '/api/claude/auth') {
        const mode = pb.mode === 'apikey' ? 'apikey' : 'subscription', cur = claudeAuth();
        const next = { mode, ...(cur.key ? { key: cur.key } : {}) };
        if (pb.clearKey) delete next.key;
        if (typeof pb.key === 'string' && pb.key.trim()) {
          const k = pb.key.trim();
          if (!/^sk-ant-[A-Za-z0-9_-]{20,}$/.test(k)) return sendJSON(res, 400, { error: 'Это не похоже на ключ Anthropic (должен начинаться с sk-ant-)' });
          next.key = k;
        }
        W.settings.claudeAuth = next; saveSettings(); HC.test = null; AG.lastErr = ''; AG.lastOk = 0;
        console.log(`claude auth: ${mode}${next.key ? ' (key saved)' : ''}`);
        return sendJSON(res, 200, { ok: true, health: await health() });
      }
      if (url.pathname === '/api/health/claude-test') { await claudeVersion(true); return sendJSON(res, 200, { test: await claudeTest(), health: await health() }); }
      if (url.pathname === '/api/claude/login') return sendJSON(res, 200, openClaudeLogin());
      if (url.pathname === '/api/claude/install') return sendJSON(res, 200, { ...(await installClaude()), health: await health({ force: true }) });
      if (url.pathname === '/api/mt5/install') return sendJSON(res, 200, { ...(await installMT5Module()), health: await health() });
      if (url.pathname === '/api/git/install') return sendJSON(res, 200, { ...(await installGit()), health: await health() });
      if (url.pathname === '/api/python/install') return sendJSON(res, 200, { ...(await installPython()), health: await health() });
      if (url.pathname === '/api/ytdlp/install') return sendJSON(res, 200, { ...(await installYtdlp()), health: await health() });
      await mt5Reconnect(); return sendJSON(res, 200, { health: await health() });
    }
    if (req.method === 'GET' && url.pathname === '/api/klines') {
      const symbol = (url.searchParams.get('symbol') || 'BTCUSDT').toUpperCase();
      const interval = url.searchParams.get('interval') || '15m';
      const bars = await getBars(symbol, interval, url.searchParams.get('limit'));
      const src = sourceFor(symbol);
      return sendJSON(res, 200, { symbol, interval: normTf(interval), src, srcLabel: src === 'mt5' ? `MT5 · ${MT5.info?.server || ''}` : src === 'mock' ? 'MOCK' : 'Binance', bars: bars.map(toClientBar) });
    }
    if (req.method === 'GET' && url.pathname === '/api/stream') {
      const symbol = (url.searchParams.get('symbol') || 'BTCUSDT').toUpperCase();
      const interval = normTf(url.searchParams.get('interval')) || '15m';
      // one SSE connection can carry several series: ?subs=SYM|tf,SYM|tf (multi-chart; browsers allow only 6 connections per host)
      const subs = new Set();
      const raw = url.searchParams.get('subs');
      if (raw) for (const it of raw.split(',').slice(0, 16)) { const [sy, tf] = it.split('|'); const n = normTf(tf); if (sy && n) subs.add(`${sy.trim().toUpperCase()}|${n}`); }
      else subs.add(`${symbol}|${interval}`);
      res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-cache', connection: 'keep-alive' });
      res.write(': connected\n\n');
      const sink = sseSink(res);
      const offs = [...subs].map(k => { const [sy, tf] = k.split('|'); return subscribe(sy, tf, sink); });
      const ping = setInterval(() => res.write(': ping\n\n'), 15000);
      res.on('close', () => { clearInterval(ping); offs.forEach(f => f()); });
      return;
    }
    if (req.method === 'GET' && url.pathname === '/api/quote') {
      const symbol = (url.searchParams.get('symbol') || '').toUpperCase();
      try {
        const d = await getBars(symbol, '1d', 50);
        const t = d[d.length - 1], y = d[d.length - 2];
        const m = MT5.symbols.get(symbol);
        return sendJSON(res, 200, { ok: true, symbol: m ? m.name : symbol, desc: m ? m.desc : '', path: m ? m.path : '', src: sourceFor(symbol),
          last: t.close, open: t.open, high: t.high, low: t.low, prevClose: y ? y.close : null,
          change: y ? t.close - y.close : null, changePct: y && y.close ? (t.close - y.close) / y.close * 100 : null, digits: digitsFor(symbol, t.close) });
      } catch (e) { return sendJSON(res, 200, { ok: false, error: e.message }); }
    }
    if (req.method === 'GET' && url.pathname === '/api/symbols/find') {
      const q = url.searchParams.get('q') || '';
      return sendJSON(res, 200, { ok: true, q, items: await mt5Find(q, 20) });
    }
    if (req.method === 'GET' && url.pathname === '/api/mt5/state') {
      return sendJSON(res, 200, { ok: true, ready: MT5.ready, error: MT5.error, epoch: MT5.epoch, server: MT5.info?.server || null, login: MT5.info?.login ? '…' + String(MT5.info.login).slice(-3) : null,
        offsetHours: MT5.offset / 3600, offsetKnown: MT5.offsetKnown, change: MT5.change });
    }
    if (req.method === 'POST' && url.pathname === '/api/mt5/map') {
      if (!localOrigin(req)) return sendJSON(res, 403, { error: 'forbidden origin' });
      const b = await readBody(req), syms = [...new Set((Array.isArray(b.symbols) ? b.symbols : []).map(x => String(x || '').toUpperCase()).filter(Boolean))].slice(0, 60);
      const out = []; for (const sy of syms) out.push(await mapSymbol(sy));
      return sendJSON(res, 200, { ok: true, epoch: MT5.epoch, server: MT5.info?.server || null, items: out });
    }
    if (req.method === 'POST' && url.pathname === '/api/mt5/alias') {
      if (!localOrigin(req)) return sendJSON(res, 403, { error: 'forbidden origin' });
      const b = await readBody(req), from = String(b.from || '').toUpperCase(), to = String(b.to || '');
      if (!from || !to) return sendJSON(res, 200, { ok: false, error: 'нужны from и to' });
      const ok = MT5.symbols.has(to.toUpperCase()) || (await mt5Find(to, 5)).some(f => f.name === to);
      if (!ok) return sendJSON(res, 200, { ok: false, error: `Символа «${to}» у брокера ${brokerName(MT5.info)} нет` });
      return sendJSON(res, 200, { ok: true, moved: applySymbolMove(from, to) });
    }
    if (req.method === 'GET' && url.pathname === '/api/symbols') {
      if (!MT5.ready) await startMT5();
      return sendJSON(res, 200, {
        mt5: { ready: MT5.ready, error: MT5.error, server: MT5.info?.server || null, offsetHours: MT5.offset / 3600, offsetKnown: MT5.offsetKnown,
          symbols: [...MT5.symbols.values()].map(s => ({ name: s.name, desc: s.desc, path: s.path || '' })) },
        crypto: ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT', 'XRPUSDT', 'DOGEUSDT', 'PAXGUSDT'],
      });
    }
    if (req.method === 'GET' && url.pathname === '/api/journal') return sendJSON(res, 200, { ok: true, list: jrList() });
    if (req.method === 'GET' && url.pathname === '/api/videos') return sendJSON(res, 200, { ok: true, list: videoList() });
    if (req.method === 'GET' && url.pathname === '/api/journal/search') {
      const q = String(url.searchParams.get('q') || '').toLowerCase().trim(); if (q.length < 2) return sendJSON(res, 200, { ok: true, hits: [] });
      const hits = [];
      for (const it of jrList()) {
        const j = jrLoad(it.id); if (!j) continue;
        const e = j.events.find(x => (x.k === 'user' || x.k === 'ai') && String(x.text).toLowerCase().includes(q)) || (String(j.title).toLowerCase().includes(q) ? j.events[0] : null);
        if (!e) continue;
        const txt = String(e.text || ''), i = Math.max(0, txt.toLowerCase().indexOf(q) - 60);
        hits.push({ ...it, snippet: (i ? '…' : '') + txt.slice(i, i + 180).replace(/\s+/g, ' ') });
        if (hits.length >= 50) break;
      }
      return sendJSON(res, 200, { ok: true, hits });
    }
    if (req.method === 'GET' && url.pathname.startsWith('/api/journal/report/')) {
      try { return sendJSON(res, 200, { ok: true, report: JSON.parse(fs.readFileSync(path.join(JREP_DIR, `${jrId(url.pathname.slice(20))}.json`), 'utf8')) }); } catch { return sendJSON(res, 200, { ok: false, error: 'отчёт не найден' }); }
    }
    if (req.method === 'GET' && url.pathname.startsWith('/api/journal/')) {
      const j = jrLoad(url.pathname.slice(13)); return sendJSON(res, 200, j ? { ok: true, journal: j } : { ok: false, error: 'нет такого чата' });
    }
    if (req.method === 'POST' && (url.pathname === '/api/journal-delete' || url.pathname === '/api/journal-rename')) {
      if (!localOrigin(req)) return sendJSON(res, 403, { error: 'forbidden origin' });
      const b = await readBody(req), j = jrLoad(b.id); if (!j) return sendJSON(res, 200, { ok: false, error: 'нет такого чата' });
      if (url.pathname === '/api/journal-delete') {
        const trash = path.join(JOURNAL_DIR, '_deleted'); fs.mkdirSync(trash, { recursive: true });
        try { fs.renameSync(path.join(JOURNAL_DIR, `${j.id}.json`), path.join(trash, `${j.id}.json`)); } catch (e) { return sendJSON(res, 200, { ok: false, error: e.message }); }
        live.delete(j.id); return sendJSON(res, 200, { ok: true });
      }
      j.title = String(b.title || '').slice(0, 120) || j.title; jrSave(j); return sendJSON(res, 200, { ok: true });
    }
    if (req.method === 'GET' && url.pathname === '/api/research') return sendJSON(res, 200, { ok: true, list: rsList() });
    if (req.method === 'GET' && url.pathname.startsWith('/api/research/')) {
      const [id, , idea] = url.pathname.slice(14).split('/').map(rsSafe);
      if (idea) { try { return sendJSON(res, 200, { ok: true, report: JSON.parse(fs.readFileSync(path.join(RESEARCH_DIR, `${id}__${idea}.json`), 'utf8')) }); } catch { return sendJSON(res, 200, { ok: false, error: 'нет отчёта' }); } }
      const r = rsLoad(id); return sendJSON(res, 200, r ? { ok: true, research: r } : { ok: false, error: 'нет такого исследования' });
    }
    if (req.method === 'GET' && url.pathname === '/api/quotes') {
      try { return sendJSON(res, 200, { ok: true, quotes: await getQuotes(String(url.searchParams.get('symbols') || '').split(',')) }); }
      catch (e) { return sendJSON(res, 200, { ok: false, error: e.message }); }
    }
    if (req.method === 'GET' && url.pathname === '/api/alerts') return sendJSON(res, 200, { ok: true, alerts: AL.list, telegram: !!(tg().token && tg().chatId) });
    if (req.method === 'POST' && url.pathname.startsWith('/api/alerts/')) {
      if (!localOrigin(req)) return sendJSON(res, 403, { error: 'forbidden origin' });
      const b = await readBody(req), act = url.pathname.slice(12), a = AL.list.find(x => x.id === b.id);
      if (act === 'save') {
        const price = Number(b.price), symbol = String(b.symbol || '').toUpperCase().trim(), cond = COND_TXT[b.cond] ? b.cond : 'cross';
        if (!symbol || !Number.isFinite(price)) return sendJSON(res, 200, { ok: false, error: 'нужны символ и цена' });
        const it = a || { id: 'a' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), created: Date.now(), fired: 0 };
        Object.assign(it, { symbol, cond, price, note: String(b.note || '').slice(0, 200), once: b.once !== false, telegram: b.telegram !== false, enabled: true, side: null, firedAt: 0 });
        if (!a) AL.list.push(it);
        saveAlerts(); return sendJSON(res, 200, { ok: true, alert: it });
      }
      if (!a) return sendJSON(res, 200, { ok: false, error: 'нет такого алерта' });
      if (act === 'delete') { AL.list = AL.list.filter(x => x !== a); saveAlerts(); return sendJSON(res, 200, { ok: true }); }
      if (act === 'toggle') { a.enabled = !a.enabled; a.side = null; saveAlerts(); return sendJSON(res, 200, { ok: true, alert: a }); }
      return sendJSON(res, 404, { error: 'unknown action' });
    }
    if (req.method === 'GET' && url.pathname === '/api/validate/defaults') {
      try { return sendJSON(res, 200, { ok: true, ...(await validationDefaults(String(url.searchParams.get('symbol') || '').toUpperCase(), url.searchParams.get('interval'), String(url.searchParams.get('title') || ''))) }); }
      catch (e) { return sendJSON(res, 200, { ok: false, error: e.message }); }
    }
    if (req.method === 'POST' && url.pathname === '/api/validate') {
      if (!localOrigin(req)) return sendJSON(res, 403, { error: 'forbidden origin' });
      try { const j = startValidation(await readBody(req)); return sendJSON(res, 200, { ok: true, ...jobView(j) }); }
      catch (e) { return sendJSON(res, 200, { ok: false, error: e.message }); }
    }
    if (req.method === 'GET' && url.pathname.startsWith('/api/validate/job/')) {
      const j = VJOBS.get(url.pathname.slice(18)); if (!j) return sendJSON(res, 200, { ok: false, error: 'нет такой проверки (сервер перезапускался?)' });
      return sendJSON(res, 200, { ok: true, ...jobView(j) });
    }
    if (req.method === 'POST' && url.pathname === '/api/validate/cancel') {
      const j = VJOBS.get(String((await readBody(req)).id || '')); if (j && j.state === 'running') j.cancel = true;
      return sendJSON(res, 200, { ok: true });
    }
    if (req.method === 'POST' && url.pathname === '/api/repaint') {
      if (!localOrigin(req)) return sendJSON(res, 403, { error: 'forbidden origin' });
      try { const j = startRepaint(await readBody(req)); return sendJSON(res, 200, { ok: true, ...rjobView(j) }); }
      catch (e) { return sendJSON(res, 200, { ok: false, error: e.message }); }
    }
    if (req.method === 'GET' && url.pathname.startsWith('/api/repaint/job/')) {
      const j = RJOBS.get(url.pathname.slice(17)); if (!j) return sendJSON(res, 200, { ok: false, error: 'нет такой проверки (сервер перезапускался?)' });
      return sendJSON(res, 200, { ok: true, ...rjobView(j) });
    }
    if (req.method === 'POST' && url.pathname === '/api/repaint/cancel') {
      const j = RJOBS.get(String((await readBody(req)).id || '')); if (j && j.state === 'running') j.cancel = true;
      return sendJSON(res, 200, { ok: true });
    }
    // ───── desk
    if (url.pathname === '/api/desk' && req.method === 'GET') return sendJSON(res, 200, { ok: true, desks: [...DK.desks.values()].sort((a, b) => b.created - a.created).map(d => deskView(d)), mt5: { ready: MT5.ready, server: MT5.info?.server || '' } });
    if (url.pathname === '/api/desk/news' && req.method === 'GET') {
      const N = DK.news; return sendJSON(res, 200, { ok: true, calAt: N.calAt, calErr: N.calErr, cal: N.cal.filter(e => e.t > nowS() - 3600).slice(0, 80), headsAt: N.headsAt, heads: N.heads.slice(0, 60), headErr: N.headErr, mood: N.mood, moodAt: N.moodAt, moodErr: N.moodErr });
    }
    if (url.pathname === '/api/desk/news/refresh' && req.method === 'POST') {
      if (!localOrigin(req)) return sendJSON(res, 403, { error: 'forbidden origin' });
      const b = await readBody(req).catch(() => ({}));
      deskNewsTick({ any: true, cal: true, heads: true, mood: !!(b && b.mood) }).catch(e => console.log(`desk news: ${e.message}`));
      return sendJSON(res, 200, { ok: true });
    }
    if (url.pathname === '/api/desk/create' && req.method === 'POST') {
      if (!localOrigin(req)) return sendJSON(res, 403, { error: 'forbidden origin' });
      try { const d = await deskCreate(await readBody(req)); return sendJSON(res, 200, { ok: true, desk: deskView(d, true) }); }
      catch (e) { return sendJSON(res, 200, { ok: false, error: e.message }); }
    }
    if (url.pathname === '/api/desk/stream' && req.method === 'GET') {
      const id = url.searchParams.get('id') || ''; const d = DK.desks.get(id);
      if (!d) return sendJSON(res, 404, { error: 'нет такого деска' });
      res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-cache', connection: 'keep-alive' });
      res.write(': connected\n\n');
      const sink = sseSink(res); (DK.sinks.get(id) || DK.sinks.set(id, new Set()).get(id)).add(sink);
      sink('state', deskView(d));
      const ping = setInterval(() => res.write(': ping\n\n'), 15000);
      res.on('close', () => { clearInterval(ping); const set = DK.sinks.get(id); if (set) { set.delete(sink); if (!set.size) DK.sinks.delete(id); } });
      return;
    }
    { const m = url.pathname.match(/^\/api\/desk\/(d[a-z0-9]+)(?:\/(pause|resume|delete|settings|close|log|chart))?$/);
      if (m) {
        const d = DK.desks.get(m[1]);
        if (!d) return sendJSON(res, 404, { ok: false, error: 'нет такого деска' });
        if (!m[2] && req.method === 'GET') return sendJSON(res, 200, { ok: true, desk: deskView(d, true) });
        if (m[2] === 'chart' && req.method === 'GET') { // the office's wall screen: last bars of one market + this desk's trades and levels on it
          const k = url.searchParams.get('k') || Object.keys(d.mk)[0], mk = d.mk[k];
          if (!mk) return sendJSON(res, 200, { ok: false, error: 'нет такого рынка' });
          try {
            const bars = (await getBars(mk.symbol, mk.interval, 90)).slice(-90).map(b => ({ t: Math.floor(b.openTime / 1000), o: b.open, h: b.high, l: b.low, c: b.close }));
            const mine = x => x.symbol === mk.symbol && x.interval === mk.interval, from = bars.length ? bars[0].t : 0;
            const lastSu = [...(d.setups || [])].reverse().find(x => mine(x) && x.t >= from);
            return sendJSON(res, 200, { ok: true, k, symbol: mk.symbol, interval: mk.interval, digits: digitsFor(mk.symbol, bars.length ? bars[bars.length - 1].c : 1), bars,
              positions: d.positions.filter(mine).map(p => ({ side: p.side, et: p.et, entry: p.entry, sl: p.sl, tp: p.tp })),
              closed: d.closed.filter(x => mine(x) && x.xt >= from).slice(-12).map(c => ({ side: c.side, et: c.et, xt: c.xt, entry: c.entry, exit: c.exit, net: c.net })),
              setup: lastSu ? { t: lastSu.t, side: lastSu.side, decision: lastSu.decision } : null });
          } catch (e) { return sendJSON(res, 200, { ok: false, error: e.message }); }
        }
        if (m[2] === 'log' && req.method === 'GET') {
          let lines = []; try { lines = fs.readFileSync(path.join(DESK_DIR, `${d.id}.log.jsonl`), 'utf8').trim().split('\n').slice(-2000).map(l => JSON.parse(l)); } catch { /* none */ }
          return sendJSON(res, 200, { ok: true, log: lines });
        }
        if (req.method !== 'POST') return sendJSON(res, 405, { ok: false, error: 'method' });
        if (!localOrigin(req)) return sendJSON(res, 403, { error: 'forbidden origin' });
        const b = await readBody(req).catch(() => ({})) || {};
        if (m[2] === 'pause') { d.state = 'paused'; dkEmit(d, 'chief', 'warn', 'Деск на паузе: новых входов нет, открытые позиции' + (d.cfg.mode === 'mt5demo' ? ' остаются у брокера со своими стопами.' : ' стоят без сопровождения до возобновления.')); dkSave(d); }
        else if (m[2] === 'resume') {
          if (d.cfg.mode === 'mt5demo' && MT5.info?.server && d.broker && MT5.info.server !== d.broker) return sendJSON(res, 200, { ok: false, error: `Деск работал на ${d.broker}, а терминал сейчас на ${MT5.info.server}. Вернитесь на тот счёт или создайте новый деск.` });
          // bars that closed during the pause are not traded late: start from now
          for (const mk of Object.values(d.mk)) mk.lastStub = Math.max(mk.lastStub, nowS() - (INTERVALS[mk.interval] || 60));
          d.state = 'running'; d.lastError = null; dkEmit(d, 'chief', 'ok', 'Деск снова в работе.'); dkSave(d);
        } else if (m[2] === 'settings') {
          const cur = d.cfg, next = deskNormConfig({ ...cur, ...b, mode: cur.mode, markets: cur.markets, risk: { ...cur.risk, ...(b.risk || {}) }, analyst: { ...cur.analyst, ...(b.analyst || {}) }, news: { ...cur.news, ...(b.news || {}) }, account: cur.account });
          next.markets = cur.markets; d.cfg = next; if (b.name) d.name = String(b.name).slice(0, 60);
          dkEmit(d, 'chief', 'ok', `Настройки обновлены: риск ${next.risk.riskPct}%, до ${next.risk.maxOpen} позиций, дневной лимит ${next.risk.dailyLossPct}%, новости ${next.news.calendar ? 'вкл' : 'выкл'}.`); dkSave(d);
        } else if (m[2] === 'close') {
          const p = d.positions.find(x => x.id === b.pid); if (!p) return sendJSON(res, 200, { ok: false, error: 'позиция уже закрыта' });
          await dkClose(d, p, 'manual', p.last ?? p.entry); dkSave(d);
        } else if (m[2] === 'delete') {
          if (d.positions.length && !b.force) return sendJSON(res, 200, { ok: false, error: `Открыто позиций: ${d.positions.length}. Сначала закройте их${d.cfg.mode === 'mt5demo' ? ' (иначе они останутся на демо-счёте без сопровождения)' : ''}.`, open: d.positions.length });
          DK.desks.delete(d.id); for (const f of [`${d.id}.json`, `${d.id}.log.jsonl`]) { try { fs.renameSync(path.join(DESK_DIR, f), path.join(DESK_DIR, `_deleted_${f}`)); } catch { /* none */ } }
          return sendJSON(res, 200, { ok: true });
        }
        dkPush(d, 'state', deskView(d));
        return sendJSON(res, 200, { ok: true, desk: deskView(d, true) });
      }
    }
    // MOCK test hook: replay the last N closed bars through the desk as if they arrived live (signals, risk, sizing, paper exits)
    if ((CFG.mock || process.env.QL_TEST === '1') && req.method === 'POST' && url.pathname === '/api/debug/desk-replay') {
      const b = await readBody(req); const d = DK.desks.get(b.id); if (!d) return sendJSON(res, 404, { error: 'no desk' });
      if (b.calendar) DK.news.cal = b.calendar; if (b.mood !== undefined) DK.news.mood = b.mood;
      // every market's bars in time order, so the desk's clock only moves forward (several markets interleave like live)
      const steps = [];
      for (const [k, mk] of Object.entries(d.mk)) {
        const tf = (INTERVALS[mk.interval] || 60) * 1000;
        const all = closedBars(await getBars(mk.symbol, mk.interval, 5000, true, VAL_MAX_BARS), mk.interval), n = Math.min(Number(b.bars) || 200, all.length - 400);
        const startI = all.length - n; mk.lastBar = Math.floor(all[startI - 1].openTime / 1000); mk.lastStub = mk.lastBar; mk.histFrom = Math.floor(all[Math.max(0, startI - 1500)].openTime / 1000);
        for (let i = startI; i < all.length - 1; i++) steps.push({ k, i, all, tf, t: all[i].openTime + tf });
      }
      steps.sort((a, b) => a.t - b.t);
      d.day = null;
      d._sim = true;
      try {
        for (const st of steps) {
          const mk = d.mk[st.k], closed = st.all.slice(0, st.i + 1).filter(x => x.openTime >= mk.histFrom * 1000), forming = st.all[st.i + 1];
          d._simNow = Math.floor(st.t / 1000) + 2;
          dkDay(d);
          await dkMarket(d, st.k, { closed, forming, tf: st.tf, src: mk.src });
        }
      } finally { delete d._sim; delete d._simNow; }
      dkSave(d);
      return sendJSON(res, 200, { ok: true, desk: deskView(d, true) });
    }
    if (url.pathname === '/api/forward' && req.method === 'GET') return sendJSON(res, 200, { ok: true, tests: [...FW.tests.values()].sort((a, b) => b.created - a.created).map(t => fwView(t)) });
    if (url.pathname === '/api/forward/start' && req.method === 'POST') {
      if (!localOrigin(req)) return sendJSON(res, 403, { error: 'forbidden origin' });
      try { const t = await startForward(await readBody(req)); return sendJSON(res, 200, { ok: true, test: fwView(t, true) }); }
      catch (e) { return sendJSON(res, 200, { ok: false, error: e.message }); }
    }
    { const m = url.pathname.match(/^\/api\/forward\/(f[a-z0-9]+)(?:\/(stop|resume|delete|telegram))?$/);
      if (m) {
        const t = FW.tests.get(m[1]); if (!t) return sendJSON(res, 200, { ok: false, error: 'нет такого форвард-теста' });
        if (!m[2] && req.method === 'GET') return sendJSON(res, 200, { ok: true, test: fwView(t, true) });
        if (req.method === 'POST') {
          if (!localOrigin(req)) return sendJSON(res, 403, { error: 'forbidden origin' });
          const b = await readBody(req);
          if (m[2] === 'delete') { FW.tests.delete(t.id); try { fs.unlinkSync(path.join(FW_DIR, `${t.id}.json`)); } catch { /* gone */ } return sendJSON(res, 200, { ok: true }); }
          if (m[2] === 'stop') t.state = 'stopped';
          if (m[2] === 'resume') {
            if (t.src === 'mt5' && t.broker && MT5.info?.server && t.broker !== MT5.info.server) return sendJSON(res, 200, { ok: false, error: `Тест начат у брокера ${t.broker}, сейчас подключён ${MT5.info.server}. Сделки разных брокеров не смешиваются: вернитесь на ${t.broker} в MT5 или запустите новый форвард-тест.` });
            t.state = 'running'; t.stopReason = null;
          }
          if (m[2] === 'telegram') t.telegram = !!b.on;
          fwSave(t); return sendJSON(res, 200, { ok: true, test: fwView(t, true) });
        }
      }
    }
    if (req.method === 'POST' && url.pathname === '/api/run') {
      const b = await readBody(req);
      try {
        const r = await runPine({ code: String(b.code || ''), symbol: String(b.symbol || 'BTCUSDT').toUpperCase(), interval: b.interval || '15m', limit: b.limit, inputs: b.inputs, until: b.until });
        return sendJSON(res, 200, { ok: true, result: r });
      } catch (e) { return sendJSON(res, 200, { ok: false, error: e && e.message ? e.message : String(e), logs: e && e.logs || [] }); }
    }


    // ───── library / templates / layouts ─────
    if (req.method === 'GET' && url.pathname === '/api/library') return sendJSON(res, 200, listLibrary());
    if (req.method === 'GET' && url.pathname === '/api/library/file') {
      const f = path.basename(String(url.searchParams.get('f') || '')); const full = path.join(CFG.libraryDir, f);
      if (!/\.pine$/.test(f) || !fs.existsSync(full)) return sendJSON(res, 404, { error: 'not found' });
      return sendJSON(res, 200, { file: f, code: fs.readFileSync(full, 'utf8').replace(/^(\/\/\s*@(name|category|desc|tags)\b.*\n)+/, '') });
    }
    if (req.method === 'POST' && url.pathname === '/api/scripts/delete') {
      const b = await readBody(req); const f = path.basename(String(b.file || '')); const full = path.join(CFG.scriptsDir, f);
      if (!/\.pine$/.test(f) || !fs.existsSync(full)) return sendJSON(res, 200, { ok: false, error: 'нет такого файла' });
      const bin = path.join(CFG.scriptsDir, '_deleted'); fs.mkdirSync(bin, { recursive: true }); fs.renameSync(full, path.join(bin, f)); // recoverable
      return sendJSON(res, 200, { ok: true });
    }
    {
      const m = /^\/api\/(templates|layouts)(\/save|\/delete)?$/.exec(url.pathname);
      if (m) {
        const kind = m[1];
        if (req.method === 'GET' && !m[2]) return sendJSON(res, 200, collList(kind).map(({ data, ...x }) => ({ ...x, data: kind === 'templates' ? data : { summary: data && data.summary } })));
        if (req.method === 'POST' && m[2] === '/save') { const b = await readBody(req); try { return sendJSON(res, 200, { ok: true, item: collSave(kind, b) }); } catch (e) { return sendJSON(res, 200, { ok: false, error: e.message }); } }
        if (req.method === 'POST' && m[2] === '/delete') { const b = await readBody(req); return sendJSON(res, 200, { ok: collDelete(kind, b.id) }); }
      }
      const g = /^\/api\/layouts\/get$/.exec(url.pathname);
      if (g && req.method === 'GET') { const it = collList('layouts').find(x => x.id === url.searchParams.get('id')); return it ? sendJSON(res, 200, it) : sendJSON(res, 404, { error: 'not found' }); }
    }
    // ───── Watch mode + Telegram ─────
    if (req.method === 'GET' && url.pathname === '/api/watch') {
      const t = tg();
      return sendJSON(res, 200, { watches: W.list.map(watchPublic), events: W.events.slice(-60).reverse(),
        telegram: { token: t.token ? t.token.slice(0, 6) + '…' + t.token.slice(-4) : '', bot: t.bot || '', chatId: t.chatId || null, chatTitle: t.chatTitle || '' } });
    }
    if (req.method === 'GET' && url.pathname === '/api/watch/events') {
      const since = Number(url.searchParams.get('since') || 0);
      return sendJSON(res, 200, { events: W.events.filter(e => e.t > since && !e.test), now: Date.now() });
    }
    if (req.method === 'POST' && url.pathname === '/api/watch/save') return sendJSON(res, 200, await watchSave(await readBody(req)));
    if (req.method === 'POST' && url.pathname === '/api/watch/delete') {
      const b = await readBody(req); const n = W.list.length; W.list = W.list.filter(x => x.id !== b.id); saveWatches();
      return sendJSON(res, 200, { ok: W.list.length < n });
    }
    if (req.method === 'POST' && url.pathname === '/api/watch/toggle') {
      const b = await readBody(req); const w = W.list.find(x => x.id === b.id); if (!w) return sendJSON(res, 200, { ok: false, error: 'нет такого сигнала' });
      w.enabled = !!b.enabled; if (w.enabled) { w.lastBar = 0; w.nextTry = 0; w.error = null; } saveWatches(); // re-enable = silent re-sync on the next bar
      return sendJSON(res, 200, { ok: true, watch: watchPublic(w) });
    }
    if (req.method === 'POST' && url.pathname === '/api/watch/test') {
      const b = await readBody(req); const w = W.list.find(x => x.id === b.id); if (!w) return sendJSON(res, 200, { ok: false, error: 'нет такого сигнала' });
      try { const r = await evalWatch(w, { force: true }); const ev = await fireWatch(w, r, true); return sendJSON(res, 200, { ok: true, event: ev }); }
      catch (e) { return sendJSON(res, 200, { ok: false, error: e.message }); }
    }
    if (req.method === 'POST' && url.pathname === '/api/settings/telegram') {
      const b = await readBody(req);
      if (b.clear) { delete W.settings.telegram; saveSettings(); return sendJSON(res, 200, { ok: true }); }
      const token = String(b.token || tg().token || '').trim();
      if (!/^\d+:[\w-]{20,}$/.test(token)) return sendJSON(res, 200, { ok: false, error: 'токен должен выглядеть как 123456789:AA… (из @BotFather)' });
      try {
        const me = await tgCall('getMe', {}, token);
        const t = { ...tg(), token, bot: me.username };
        if (b.chatId) { t.chatId = b.chatId; t.chatTitle = String(b.chatId); }
        else if (b.findChat || !t.chatId) { const c = await tgFindChat(token); if (c) { t.chatId = c.id; t.chatTitle = c.title; } }
        W.settings.telegram = t; saveSettings();
        return sendJSON(res, 200, { ok: true, bot: me.username, chatId: t.chatId || null, chatTitle: t.chatTitle || '' });
      } catch (e) { return sendJSON(res, 200, { ok: false, error: e.message }); }
    }
    if (req.method === 'POST' && url.pathname === '/api/telegram/test') {
      try { await tgSend('✅ <b>Pandich Lab</b> подключён. Сюда будут приходить сигналы Watch.'); return sendJSON(res, 200, { ok: true }); }
      catch (e) { return sendJSON(res, 200, { ok: false, error: e.message }); }
    }
    if (req.method === 'GET' && url.pathname === '/api/pine/meta') return sendJSON(res, 200, pineMeta());
    if (req.method === 'GET' && url.pathname === '/api/scripts') return sendJSON(res, 200, listScripts());
    if (req.method === 'GET' && url.pathname === '/api/scripts/file') {
      const f = path.basename(String(url.searchParams.get('f') || ''));
      const full = path.join(CFG.scriptsDir, f);
      if (!/\.pine$/.test(f) || !fs.existsSync(full)) return sendJSON(res, 404, { error: 'not found' });
      return sendJSON(res, 200, { file: f, code: fs.readFileSync(full, 'utf8') });
    }
    if (req.method === 'POST' && url.pathname === '/api/scripts/save') {
      const b = await readBody(req);
      const code = String(b.code || ''); if (!code.trim()) return sendJSON(res, 200, { ok: false, error: 'empty code' });
      if (code.length > 200000) return sendJSON(res, 200, { ok: false, error: 'script is larger than 200 000 characters' });
      return sendJSON(res, 200, { ok: true, file: saveScript(String(b.name || 'script'), code) });
    }
    if (req.method === 'POST' && url.pathname === '/api/chat') {
      const b = await readBody(req);
      res.writeHead(200, { 'content-type': 'application/x-ndjson; charset=utf-8', 'cache-control': 'no-cache' });
      const rec = jrRecorder(b);
      const emit = ev => { res.write(JSON.stringify(ev) + '\n'); try { rec(ev); } catch { /* journal is best-effort */ } };
      try { await agentTurn(b, emit); AG.lastOk = Date.now(); emit({ type: 'done' }); }
      catch (e) { const m = e && e.message ? e.message : String(e); AG.lastErr = m; AG.lastErrAt = Date.now(); emit({ type: 'error', text: m, diag: true }); }
      if (rec.finish) rec.finish();
      return res.end();
    }
    if (req.method === 'POST' && url.pathname === '/api/admin/restart') {
      sendJSON(res, 200, { ok: true }); scheduleRestart('requested via /api/admin/restart'); return;
    }
    if (req.method === 'GET' && url.pathname === '/api/version') return sendJSON(res, 200, { ui: uiVersion(), started: STARTED_AT });
    if (req.method === 'POST' && url.pathname === '/api/admin/shutdown') {
      // used by start.bat to replace a running instance (server listens on 127.0.0.1 only)
      sendJSON(res, 200, { ok: true });
      console.log('Shutdown requested (new instance starting)');
      setTimeout(() => { try { if (MT5.proc) MT5.proc.kill(); } catch { /* gone */ } process.exit(0); }, 150);
      return;
    }
    if (req.method === 'POST' && url.pathname === '/api/reset') {
      const b = await readBody(req); const sid = String(b.sessionId || 'default');
      sessions.delete(sid); live.delete(sid); return sendJSON(res, 200, { ok: true });
    }
    // an auto-search turn may only submit attempts: charts, history, the journal and tests would show the held-out period
    if (url.pathname.startsWith('/api/agent/') && String(req.headers['x-ql-sid'] || '').startsWith('search-') && url.pathname !== '/api/agent/attempt')
      return sendJSON(res, 200, { ok: false, error: 'Auto-search turn: only `node ql.mjs attempt <file.pine> "<logic>"` works here (development data only). Charts, history, journal and tests are off on purpose.' });
    if (req.method === 'POST' && url.pathname === '/api/agent/attempt') {
      const b = await readBody(req), st = live.get(String(b.sid || '')), S = st && st.search ? SR.map.get(st.search) : null;
      if (!S) return sendJSON(res, 200, { ok: false, error: 'attempt works only inside an auto-search turn' });
      if (S.state !== 'running') return sendJSON(res, 200, { ok: false, error: `the search is ${S.state} — end the turn` });
      if (st.turnAttempts >= PER_TURN) return sendJSON(res, 200, { ok: false, error: `${PER_TURN} attempts per turn — end the turn now with one short line` });
      if (srBudgetLeft(S)) return sendJSON(res, 200, { ok: false, error: 'the budget is spent — end the turn' });
      const code = String(b.code || '');
      if (!/^\s*strategy\s*\(/m.test(code)) return sendJSON(res, 200, { ok: false, error: 'not a strategy(): every attempt is a complete Pine v6 strategy with entries and exits' });
      st.turnAttempts++;
      let grid = null;
      if (b.grid) { try { grid = typeof b.grid === 'string' ? JSON.parse(b.grid) : b.grid; } catch { st.turnAttempts--; return sendJSON(res, 200, { ok: false, error: 'grid: not valid JSON, e.g. --grid \'{"TP ATR":[0.5,1,1.5],"SL ATR":[1,2]}\'' }); } }
      try { return sendJSON(res, 200, { ok: true, summary: await srAttempt(S, st, code, b.logic, grid) }); }
      catch (e) { return sendJSON(res, 200, { ok: false, error: e.message }); }
    }
    // the app's auto-search screen
    if (req.method === 'GET' && url.pathname === '/api/search') return sendJSON(res, 200, { ok: true, criteria: Object.fromEntries(Object.entries(CRITERIA).map(([k, d]) => [k, { label: d.label, dir: d.dir, def: d.def, step: d.step, hint: d.hint }])), devShare: DEV_SHARE, holdMax: HOLD_MAX, maxBars: VAL_MAX_BARS, gridMax: GRID_MAX, presets: PRESETS, models: CFG.models, searches: srList().slice(0, 30).map(S => srView(S)) });
    if (req.method === 'POST' && url.pathname === '/api/search/start') {
      if (!localOrigin(req)) return sendJSON(res, 403, { error: 'forbidden origin' });
      if (CFG.backend === 'api') return sendJSON(res, 200, { ok: false, error: 'Автопоиск работает с Claude Code (подписка); в режиме API-ключа он не включён.' });
      try { const S = srStart(await readBody(req)); return sendJSON(res, 200, { ok: true, search: srView(S) }); }
      catch (e) { return sendJSON(res, 200, { ok: false, error: e.message }); }
    }
    { const m = url.pathname.match(/^\/api\/search\/(s[a-z0-9]+)(?:\/(stop|resume|delete|code|report))?(?:\/(\d+))?$/);
      if (m) {
        const S = srLoad(m[1]); if (!S) return sendJSON(res, 200, { ok: false, error: 'нет такого автопоиска' });
        if (!m[2] && req.method === 'GET') return sendJSON(res, 200, { ok: true, search: srView(S, true) });
        if ((m[2] === 'code' || m[2] === 'report') && req.method === 'GET') {
          const f = path.join(srDir(S.id), `A${Number(m[3])}${m[2] === 'code' ? '.pine' : '.report.json'}`);
          if (!fs.existsSync(f)) return sendJSON(res, 200, { ok: false, error: 'нет файла' });
          return sendJSON(res, 200, m[2] === 'code' ? { ok: true, code: fs.readFileSync(f, 'utf8') } : { ok: true, report: JSON.parse(fs.readFileSync(f, 'utf8')) });
        }
        if (req.method === 'POST') {
          if (!localOrigin(req)) return sendJSON(res, 403, { error: 'forbidden origin' });
          if (m[2] === 'stop') { if (SR.running.has(S.id)) { S.state = 'stopping'; S.stopReason = 'user'; srKillTurn(S); } else { S.state = 'stopped'; srSave(S); } return sendJSON(res, 200, { ok: true }); }
          if (m[2] === 'resume') {
            if (SR.running.has(S.id)) return sendJSON(res, 200, { ok: true });
            if (srBudgetLeft(S)) return sendJSON(res, 200, { ok: false, error: 'Бюджет этого автопоиска исчерпан — запустите новый.' });
            srLoop(S).catch(e => console.log(`search: ${e.message}`)); return sendJSON(res, 200, { ok: true });
          }
          if (m[2] === 'delete') { if (SR.running.has(S.id)) return sendJSON(res, 200, { ok: false, error: 'Сначала остановите автопоиск' }); SR.map.delete(S.id); try { fs.rmSync(srDir(S.id), { recursive: true, force: true }); } catch { /* gone */ } return sendJSON(res, 200, { ok: true }); }
        }
      }
    }
    // Called by agent/ql.mjs from inside the Claude Code session
    if (req.method === 'POST' && url.pathname === '/api/agent/run') {
      const b = await readBody(req);
      const st = liveFor(b.sid);
      if (!st || !st.chart) return sendJSON(res, 200, { ok: false, error: 'no active chat session' });
      const code = String(b.code || '');
      try {
        const r = await runPine({ code, ...st.chart });
        const summary = summarizeForAgent(r);
        st.lastGood = { code, res: r };
        if (st.emit) { st.emit({ type: 'run', ok: true, code, summary }); st.emit({ type: 'preview', name: r.title, code, result: r }); }
        return sendJSON(res, 200, { ok: true, summary });
      } catch (e) {
        const msg = e && e.message ? e.message : String(e);
        if (st.emit) st.emit({ type: 'run', ok: false, code, summary: `ERROR: ${msg}` });
        return sendJSON(res, 200, { ok: false, error: msg });
      }
    }
    // Panda: `node ql.mjs validate --file spec.json` — honest grid validation of a strategy on the chat's chart
    if (req.method === 'POST' && url.pathname === '/api/agent/journal') {
      const b = await readBody(req);
      return sendJSON(res, 200, { ok: true, summary: journalForAgent(String(b.q || '').slice(0, 300), jrId(b.sid)) });
    }
    if (req.method === 'POST' && url.pathname === '/api/agent/history') {
      const b = await readBody(req); const st = liveFor(b.sid);
      if (replayBlocked(st)) return sendJSON(res, 200, { ok: false, error: replayBlocked(st) });
      const symbol = String(b.symbol || (st && st.chart && st.chart.symbol) || '').toUpperCase(), interval = normTf(b.interval || (st && st.chart && st.chart.interval));
      const want = Math.max(1000, Math.min(VAL_MAX_BARS, Number(b.bars) || VAL_MAX_BARS));
      if (!symbol || !interval) return sendJSON(res, 200, { ok: false, error: 'usage: history <SYMBOL> <tf> [bars]' });
      if (!archiveInstrument((MT5.symbols.get(symbol) || {}).name || symbol)) return sendJSON(res, 200, { ok: false, error: `${symbol}: not in the quote archive (it covers forex majors/crosses, XAUUSD, XAGUSD, US/EU/JP indices, oil). Crypto already has long Binance history.` });
      const key = `${symbol}|${interval}|${want}`;
      let h = HJOBS.get(key);
      if (!h || h.state !== 'running') {
        h = { state: 'running', status: '', result: null, error: null };
        HJOBS.set(key, h);
        (async () => {
          let broker = []; try { broker = sourceFor(symbol) === 'mt5' ? await getBars(symbol, interval, want, true, VAL_MAX_BARS) : []; } catch { /* no MT5 → archive only */ }
          const d = x => new Date(x).toISOString().slice(0, 10);
          const brokerLine = `${symbol} ${interval}: broker ${broker.length} bars${broker.length ? ` (${d(broker[0].openTime)}…${d(broker[broker.length - 1].openTime)})` : ''}`;
          if (broker.length >= want) { h.result = `${brokerLine} — the broker already has the requested depth, validate uses it directly (no archive needed).`; h.state = 'done'; return; }
          let deep = null;
          try { deep = await deepBars(symbol, interval, want, broker, t => { h.status = t; if (st && st.emit) st.emit({ type: 'status', text: t }); }, 900000); }
          catch (e) { // the archive refused: still say what the broker has, so the test can go on with that
            console.log(`history: ${symbol} ${interval} archive failed: ${e.message}`);
            h.result = `${brokerLine}; the quote archive failed: ${e.message}. Test on the broker's bars${MT5.maxbars ? ` (MT5 Max bars in chart = ${MT5.maxbars}; raising it in MT5 Tools → Options → Charts gives more)` : ''} and say the period; files downloaded so far are cached.`;
            h.state = 'done'; return;
          }
          h.result = `${brokerLine}; `
            + (deep ? `quote archive ${deep.length} bars (${d(deep[0].openTime)}…${d(deep[deep.length - 1].openTime)}) — cached; validate/crosscheck on this symbol/TF now use it automatically (the chart keeps the broker's quotes).` : 'the archive has no more history than the broker.');
          h.state = 'done';
        })().catch(e => { h.state = 'error'; h.error = e.message; console.log(`history: ${symbol} ${interval} archive failed: ${e.message}`); });
      }
      const t0 = Date.now();
      while (h.state === 'running' && Date.now() - t0 < 100000) await new Promise(r => setTimeout(r, 500));
      if (h.state === 'running') return sendJSON(res, 200, { ok: true, summary: `STILL DOWNLOADING: ${h.status || '…'} Run the same history command again — downloaded files are cached.` });
      if (h.state === 'error') return sendJSON(res, 200, { ok: false, error: h.error });
      return sendJSON(res, 200, { ok: true, summary: h.result });
    }
    if (req.method === 'POST' && url.pathname === '/api/agent/examples') {
      const b = await readBody(req); const st = liveFor(b.sid);
      if (!st || !st.chart) return sendJSON(res, 200, { ok: false, error: 'no active chat session' });
      if (replayBlocked(st)) return sendJSON(res, 200, { ok: false, error: replayBlocked(st) });
      const sp = b.spec || {};
      const code = String(sp.code || (st.lastGood && st.lastGood.code) || '');
      try {
        let meta = [];
        try { meta = new Indicator(code).getInputsMeta(); } catch (e) { throw new Error(`compile: ${e.message}`); }
        const inputs = {};
        for (const [k, v] of Object.entries(sp.inputs || {})) {
          const m = meta.find(x => x.varId === k || x.title === k || x.name === k);
          if (!m) throw new Error(`no input "${k}". Inputs: ${meta.map(x => `${x.title || x.name} (${x.varId}, ${x.type})`).join('; ')}`);
          inputs[m.varId || m.id || m.title] = v;
        }
        const job = startExamples({ code, inputs, examples: sp.examples, chart: st.chart, st },
          j => { if (st.emit && j.state === 'running') st.emit({ type: 'status', text: `Сверяю с примерами автора: ${j.done}/${j.total}…` }); });
        if (st.emit) st.emit({ type: 'status', text: `Сверяю с примерами автора: 0/${job.total}…` });
        const t0 = Date.now();
        while (job.state === 'running' && Date.now() - t0 < 100000) await new Promise(r => setTimeout(r, 400));
        if (job.state === 'running') return sendJSON(res, 200, { ok: true, summary: `STILL RUNNING (${job.done}/${job.total}). Call: node ql.mjs examples-status ${job.id}` });
        if (job.state !== 'done') return sendJSON(res, 200, { ok: false, error: job.error || job.state });
        if (st.emit) { st.emit({ type: 'examples', report: job.report }); if (job.draws && job.draws.length) st.emit({ type: 'draw', items: job.draws }); job.shown = true; }
        return sendJSON(res, 200, { ok: true, summary: summarizeExamples(job.report) });
      } catch (e) { return sendJSON(res, 200, { ok: false, error: e.message }); }
    }
    if (req.method === 'POST' && url.pathname === '/api/agent/examples-status') {
      const b = await readBody(req); const st = liveFor(b.sid);
      const job = EJOBS.get(String(b.id || '')); if (!job) return sendJSON(res, 200, { ok: false, error: 'no such job' });
      const t0 = Date.now();
      while (job.state === 'running' && Date.now() - t0 < 100000) await new Promise(r => setTimeout(r, 400));
      if (job.state === 'running') return sendJSON(res, 200, { ok: true, summary: `STILL RUNNING (${job.done}/${job.total}). Call again: node ql.mjs examples-status ${job.id}` });
      if (job.state !== 'done') return sendJSON(res, 200, { ok: false, error: job.error || job.state });
      if (st && st.emit && !job.shown) { job.shown = true; st.emit({ type: 'examples', report: job.report }); if (job.draws && job.draws.length) st.emit({ type: 'draw', items: job.draws }); }
      return sendJSON(res, 200, { ok: true, summary: summarizeExamples(job.report) });
    }
    if (req.method === 'POST' && url.pathname === '/api/agent/crosscheck') {
      const b = await readBody(req); const st = liveFor(b.sid);
      if (!st || !st.chart) return sendJSON(res, 200, { ok: false, error: 'no active chat session' });
      if (replayBlocked(st)) return sendJSON(res, 200, { ok: false, error: replayBlocked(st) });
      const sp = b.spec || {};
      const code = String(sp.code || (st.lastGood && st.lastGood.code) || '');
      try {
        let meta = [];
        try { meta = new Indicator(code).getInputsMeta(); } catch (e) { throw new Error(`compile: ${e.message}`); }
        // inputs may be named by title or variable name (e.g. the validation's region centre)
        const inputs = {};
        for (const [k, v] of Object.entries(sp.inputs || {})) {
          const m = meta.find(x => x.varId === k || x.title === k || x.name === k);
          if (!m) throw new Error(`no input "${k}". Inputs: ${meta.map(x => `${x.title || x.name} (${x.varId}, ${x.type})`).join('; ')}`);
          inputs[m.varId || m.id || m.title] = v;
        }
        const job = startCrosscheck({ code, inputs, markets: sp.markets, tfs: sp.tfs, bars: sp.bars, onStatus: t => st.emit && st.emit({ type: 'status', text: t }) },
          j => { if (st.emit && j.state === 'running') st.emit({ type: 'status', text: `Проверяю на других рынках: ${j.done}/${j.total}…` }); });
        if (st.emit) st.emit({ type: 'status', text: `Проверяю на других рынках: 0/${job.total}…` });
        const t0 = Date.now();
        while (job.state === 'running' && Date.now() - t0 < 100000) await new Promise(r => setTimeout(r, 400));
        if (job.state === 'running') return sendJSON(res, 200, { ok: true, summary: `STILL RUNNING (${job.done}/${job.total}). Call: node ql.mjs crosscheck-status ${job.id}` });
        if (job.state !== 'done') return sendJSON(res, 200, { ok: false, error: job.error || job.state });
        if (st.emit) st.emit({ type: 'crosscheck', report: job.report });
        return sendJSON(res, 200, { ok: true, summary: summarizeCrosscheck(job.report) });
      } catch (e) { return sendJSON(res, 200, { ok: false, error: e.message }); }
    }
    if (req.method === 'POST' && url.pathname === '/api/agent/crosscheck-status') {
      const b = await readBody(req); const st = liveFor(b.sid);
      const job = XJOBS.get(String(b.id || '')); if (!job) return sendJSON(res, 200, { ok: false, error: 'no such job' });
      const t0 = Date.now();
      while (job.state === 'running' && Date.now() - t0 < 100000) await new Promise(r => setTimeout(r, 400));
      if (job.state === 'running') return sendJSON(res, 200, { ok: true, summary: `STILL RUNNING (${job.done}/${job.total}). Call again: node ql.mjs crosscheck-status ${job.id}` });
      if (job.state !== 'done') return sendJSON(res, 200, { ok: false, error: job.error || job.state });
      if (st && st.emit && !job.shown) { job.shown = true; st.emit({ type: 'crosscheck', report: job.report }); }
      return sendJSON(res, 200, { ok: true, summary: summarizeCrosscheck(job.report) });
    }
    if (req.method === 'POST' && url.pathname === '/api/agent/validate') {
      const b = await readBody(req); const st = liveFor(b.sid);
      if (!st || !st.chart) return sendJSON(res, 200, { ok: false, error: 'no active chat session' });
      if (replayBlocked(st)) return sendJSON(res, 200, { ok: false, error: replayBlocked(st) });
      const sp = b.spec || {};
      const code = String(sp.code || (st.lastGood && st.lastGood.code) || '');
      try {
        let meta = [];
        try { meta = new Indicator(code).getInputsMeta(); } catch (e) { throw new Error(`compile: ${e.message}`); }
        // axes may name an input by its title or variable name; values or "from:to:step"
        const axes = (sp.axes || []).map(a => {
          const m = meta.find(x => x.varId === a.key || x.title === a.key || x.name === a.key || x.title === a.input || x.varId === a.input);
          if (!m) throw new Error(`no input "${a.key || a.input}". Inputs: ${meta.map(x => `${x.title || x.name} (${x.varId}, ${x.type})`).join('; ')}`);
          let values = a.values;
          if (!Array.isArray(values) && a.range) { const [f, t, s] = String(a.range).split(':').map(Number); values = []; for (let v = f; s > 0 && v <= t + s * 1e-9 && values.length < 60; v += s) values.push(+v.toFixed(10)); }
          if (!Array.isArray(values) || !values.length) throw new Error(`axis "${a.key}": give values [..] or range "from:to:step"`);
          return { key: m.varId || m.id || m.title, label: m.title || m.name, values: m.type === 'int' ? values.map(v => Math.round(v)) : values };
        });
        const d = await validationDefaults(st.chart.symbol, st.chart.interval);
        const costs = { ...d.suggest, ...(sp.costs || {}) };
        if (st.emit) st.emit({ type: 'status', text: `Проверяю стратегию: ${axes.reduce((p, a) => p * a.values.length, 1)} прогонов…` });
        const rs = st.research ? rsLoad(st.research) : null, idea = rs && sp.idea ? rs.ideas.find(i => i.id === rsSafe(sp.idea)) : null;
        if (rs && sp.idea && !idea) throw new Error(`no idea "${sp.idea}" in research ${rs.id}: ${rs.ideas.map(i => i.id).join(', ')}`);
        if (idea) { idea.status = 'running'; rsSave(rs); if (st.emit) st.emit({ type: 'research', research: rs }); }
        const job = startValidation({ code, symbol: st.chart.symbol, interval: st.chart.interval, bars: sp.bars || Math.min(d.maxBars, 10000), axes, costs, baseInputs: sp.baseInputs || {}, research: idea ? rs.id : null, idea: idea ? idea.id : null, deep: sp.deep, onStatus: t => st.emit && st.emit({ type: 'status', text: t }) },
          j => { if (st.emit && j.state === 'running') st.emit({ type: 'status', text: `Проверяю стратегию: ${j.done}/${j.total}…` }); });
        const t0 = Date.now();
        while (job.state === 'running' && Date.now() - t0 < 100000) await new Promise(r => setTimeout(r, 400));
        if (job.state === 'running') return sendJSON(res, 200, { ok: true, summary: `STILL RUNNING (${job.done}/${job.total}). Call: node ql.mjs validate-status ${job.id}` });
        if (job.state !== 'done') { if (idea) { idea.status = 'error'; idea.note = String(job.error || job.state).slice(0, 300); rsSave(rs); if (st.emit) st.emit({ type: 'research', research: rs }); } return sendJSON(res, 200, { ok: false, error: job.error || job.state }); }
        if (idea) { if (st.emit) st.emit({ type: 'research', research: rsLoad(rs.id) }); }
        else if (st.emit) st.emit({ type: 'validation', job: job.id, report: job.report, code });
        return sendJSON(res, 200, { ok: true, summary: summarizeValidation(job.report) });
      } catch (e) { return sendJSON(res, 200, { ok: false, error: e.message }); }
    }
    // Panda: `node ql.mjs repaint [file.pine] [check]` — does the script repaint / draw back in time on the chat's chart?
    if (req.method === 'POST' && url.pathname === '/api/agent/repaint' || req.method === 'POST' && url.pathname === '/api/agent/repaint-status') {
      const b = await readBody(req); const st = liveFor(b.sid);
      if (!st || !st.chart) return sendJSON(res, 200, { ok: false, error: 'no active chat session' });
      if (!url.pathname.endsWith('-status') && replayBlocked(st)) return sendJSON(res, 200, { ok: false, error: replayBlocked(st) });
      try {
        let job = url.pathname.endsWith('-status') ? RJOBS.get(String(b.id || '')) : null, code = '';
        if (url.pathname.endsWith('-status') && !job) throw new Error('unknown job id');
        if (!job) {
          code = String(b.code || (st.lastGood && st.lastGood.code) || '');
          if (!code.trim()) throw new Error('no script: pass a .pine file or run one first');
          if (st.emit) st.emit({ type: 'status', text: 'Проверяю перерисовку…' });
          job = startRepaint({ code, symbol: st.chart.symbol, interval: st.chart.interval, check: b.check, bars: b.bars, inputs: b.inputs },
            j => { if (st.emit && j.state === 'running') st.emit({ type: 'status', text: `Проверяю перерисовку: ${j.done}/${j.total}…` }); });
        }
        const t0 = Date.now();
        while (job.state === 'running' && Date.now() - t0 < 100000) await new Promise(r => setTimeout(r, 400));
        if (job.state === 'running') return sendJSON(res, 200, { ok: true, summary: `STILL RUNNING (${job.done}/${job.total}). Call: node ql.mjs repaint-status ${job.id}` });
        if (job.state !== 'done') return sendJSON(res, 200, { ok: false, error: job.error || job.state });
        if (st.emit) st.emit({ type: 'repaint', job: job.id, report: job.report });
        return sendJSON(res, 200, { ok: true, summary: summarizeRepaint(job.report) });
      } catch (e) { return sendJSON(res, 200, { ok: false, error: e.message }); }
    }
    // Panda: `node ql.mjs youtube <url>` — title, description, chapters and transcript of a YouTube video → work/video_<id>.md
    // the Lab page streams the downloaded video (Range requests for seeking) and posts key frames back
    if (req.method === 'GET' && url.pathname.startsWith('/api/video/file/')) {
      const job = VFRAMES.get(url.pathname.slice(16));
      if (!job || !fs.existsSync(job.file)) return sendJSON(res, 404, { error: 'not found' });
      const size = fs.statSync(job.file).size, ext = path.extname(job.file).slice(1).toLowerCase();
      const type = ext === 'webm' ? 'video/webm' : ext === 'mkv' ? 'video/x-matroska' : 'video/mp4';
      const m = String(req.headers.range || '').match(/bytes=(\d*)-(\d*)/);
      if (m) {
        const start = m[1] ? +m[1] : Math.max(0, size - (+m[2] || 0)), end = m[1] && m[2] ? Math.min(+m[2], size - 1) : size - 1;
        if (start >= size || start > end) { res.writeHead(416, { 'content-range': `bytes */${size}` }); return res.end(); }
        res.writeHead(206, { 'content-type': type, 'content-length': end - start + 1, 'content-range': `bytes ${start}-${end}/${size}`, 'accept-ranges': 'bytes', 'cache-control': 'no-store' });
        return fs.createReadStream(job.file, { start, end }).pipe(res);
      }
      res.writeHead(200, { 'content-type': type, 'content-length': size, 'accept-ranges': 'bytes', 'cache-control': 'no-store' });
      return fs.createReadStream(job.file).pipe(res);
    }
    if (req.method === 'POST' && url.pathname === '/api/video/frames') {
      if (!localOrigin(req)) return sendJSON(res, 403, { error: 'forbidden origin' });
      const b = await readBody(req); const job = VFRAMES.get(String(b.token || ''));
      if (!job) return sendJSON(res, 200, { ok: false, error: 'no such job' });
      if (b.dataUrl) {
        const mm = String(b.dataUrl).match(/^data:image\/jpeg;base64,(.+)$/);
        if (mm && job.frames.length < 24) job.frames.push({ t: Math.max(0, Number(b.t) || 0), buf: Buffer.from(mm[1], 'base64') });
      }
      if (b.done) { if (b.error) job.error = String(b.error).slice(0, 200); job.done(); }
      return sendJSON(res, 200, { ok: true });
    }
    if (CFG.mock && req.method === 'POST' && url.pathname === '/api/debug/forward-rewind') { // test hook (MOCK only): pretend the forward started N bars ago, then step once
      const b = await readBody(req), t = FW.tests.get(String(b.id)); if (!t) return sendJSON(res, 404, { ok: false, error: 'no test' });
      const tf = INTERVALS[t.interval] || 60, back = Math.max(10, Number(b.bars) || 300);
      t.startBar = t.lastBar = t.lastBar - back * tf; t.histFrom = t.startBar - 1500 * tf; t.preOpen = []; t.journal = [];
      await forwardStep(t); return sendJSON(res, 200, { ok: true, test: fwView(t, true) });
    }
    if (CFG.mock && req.method === 'POST' && url.pathname === '/api/debug/frames') { // test hook (MOCK only): a local file instead of a YouTube download
      const b = await readBody(req); const st = liveFor(b.sid);
      const r = await framesFromFile(st, { id: 'test', duration: Number(b.duration) || 20, chapterStarts: [], transcript: '' }, String(b.file));
      return sendJSON(res, 200, r.ok ? { ok: true, frames: r.frames } : { ok: false, error: r.why });
    }
    if (req.method === 'POST' && url.pathname === '/api/agent/youtube') {
      const b = await readBody(req); const st = liveFor(b.sid);
      try {
        if (st && st.emit) st.emit({ type: 'status', text: 'Читаю видео YouTube…' });
        const v = await ytFetch(b.url);
        if (st && st.emit) st.emit({ type: 'video', video: { ...v, transcript: undefined, chapterStarts: undefined } });
        let fr = { ok: false, why: 'skipped' };
        if (b.frames !== false) { try { fr = await ytFrames(st, v); } catch (e) { fr = { ok: false, why: e.message }; } }
        if (st && st.emit && fr.ok) st.emit({ type: 'status', text: `Посмотрел видео: ${fr.frames.length} кадров` });
        const framesNote = fr.ok ? `\nFRAMES: ${fr.frames.length} key frames of the video are saved and listed at the end of ${v.file} (section «Кадры»). READ THEM (Read tool, they are images): for a video without speech read all; otherwise read every frame from the strategy/entry/example chapters. Describe what the author draws (levels, zones, Fibonacci, entry/SL/TP) and cite frames as [m:ss кадр] in the rule card.`
          : `\nFRAMES: not available (${fr.why}). If the rules are only shown on screen, ask the user for 3–5 screenshots.`;
        return sendJSON(res, 200, { ok: true, summary: `VIDEO "${v.title}" by ${v.channel || '?'}, ${Math.round(v.duration / 60)} min, language ${v.lang || '?'}, subtitles ${v.subs || 'NONE'} (${v.words} words).\nRead ${v.file} (title, description, chapters, timestamped transcript)${v.thumb ? ` and look at the thumbnail ${v.thumb}` : ''}, then follow the "Strategy from a video" section of your instructions.` + framesNote });
      } catch (e) {
        if (e.code === 'NO_YTDLP' && st && st.emit) st.emit({ type: 'ytdlp-missing' });
        return sendJSON(res, 200, { ok: false, error: e.message + (e.code === 'NO_YTDLP' ? ' Tell the user: press «Установить yt-dlp» in the chat card (or Settings → «Видео YouTube»), then send the link again.' : '') });
      }
    }
    // Panda: `node ql.mjs forward-start [file.pine]` / `node ql.mjs forward-status`
    if (req.method === 'POST' && url.pathname === '/api/agent/forward-start') {
      const b = await readBody(req); const st = liveFor(b.sid);
      if (!st || !st.chart) return sendJSON(res, 200, { ok: false, error: 'no active chat session' });
      if (replayBlocked(st)) return sendJSON(res, 200, { ok: false, error: replayBlocked(st) });
      try {
        const code = String(b.code || (st.lastGood && st.lastGood.code) || '');
        const t = await startForward({ code, symbol: st.chart.symbol, interval: st.chart.interval, inputs: b.inputs || {}, name: b.name });
        if (st.emit) st.emit({ type: 'forward', test: fwView(t) });
        return sendJSON(res, 200, { ok: true, summary: `Forward test ${t.id} started for "${t.name}" ${t.symbol} ${t.interval} with frozen inputs ${JSON.stringify(t.inputs)}. Baseline from backtest: ${t.base.n} trades, win ${(t.base.win * 100).toFixed(0)}%, avg net ${t.base.avg.toFixed(2)}, DD95 ${t.base.dd95.toFixed(2)}. Paper trades are recorded on every closed bar while Pandich Lab is running; first checkpoint at ${t.rules.minTrades} closed trades.` });
      } catch (e) { return sendJSON(res, 200, { ok: false, error: e.message }); }
    }
    // Panda: `node ql.mjs desk-start [file.pine] [--mode paper|signals] [--markets SYM:tf,…] [--risk 1] [--name …]`, desk-status, desk-pause <id>, desk-resume <id>
    if (req.method === 'POST' && url.pathname === '/api/agent/desk-start') {
      const b = await readBody(req); const st = liveFor(b.sid);
      if (!st || !st.chart) return sendJSON(res, 200, { ok: false, error: 'no active chat session' });
      if (replayBlocked(st)) return sendJSON(res, 200, { ok: false, error: replayBlocked(st) });
      if (b.mode === 'mt5demo') return sendJSON(res, 200, { ok: false, error: 'An MT5 demo desk sends real orders to the demo account: only the user starts it, in the Desk window (Деск → Новый деск). You can start "paper" or "signals".' });
      try {
        const markets = Array.isArray(b.markets) && b.markets.length ? b.markets : [{ symbol: st.chart.symbol, interval: st.chart.interval }];
        const d = await deskCreate({ name: b.name || 'Panda', code: String(b.code || (st.lastGood && st.lastGood.code) || ''), inputs: b.inputs || {}, source: 'panda', mode: b.mode === 'signals' ? 'signals' : 'paper', markets,
          risk: Number(b.risk) > 0 ? { riskPct: Number(b.risk) } : {}, account: { start: Number(b.start) > 0 ? Number(b.start) : 10000 } });
        return sendJSON(res, 200, { ok: true, summary: `Desk ${d.id} "${d.name}" started: ${d.cfg.mode}, ${d.cfg.markets.map(mkKey).join(', ')}, risk ${d.cfg.risk.riskPct}% per trade, max ${d.cfg.risk.maxOpen} positions, daily loss limit ${d.cfg.risk.dailyLossPct}%.\n` +
          Object.values(d.mk).map(x => `${x.symbol} ${x.interval} backtest (costs included): ${x.base.n} trades, PF ${x.base.pf ?? '—'}, win ${x.base.win ?? '—'}%, net ${x.base.net}`).join('\n') +
          `\nIt trades the strategy's own rules on every closed bar; stop/target come from strategy.exit(stop, limit), else ATR. Tell the user: the desk is in the «Деск» button of the top bar (the panda office, positions, every step). A backtest line above is one run, not proof of an edge.` });
      } catch (e) { return sendJSON(res, 200, { ok: false, error: e.message }); }
    }
    if (req.method === 'POST' && url.pathname === '/api/agent/desk-status') return sendJSON(res, 200, { ok: true, summary: deskSummary() });
    if (req.method === 'POST' && /^\/api\/agent\/desk-(pause|resume)$/.test(url.pathname)) {
      const b = await readBody(req), d = DK.desks.get(String(b.id || '')), act = url.pathname.endsWith('pause') ? 'pause' : 'resume';
      if (!d) return sendJSON(res, 200, { ok: false, error: `no desk "${b.id}". ${deskSummary()}` });
      if (act === 'pause') { d.state = 'paused'; dkEmit(d, 'chief', 'warn', 'Деск на паузе (Panda).'); }
      else { if (d.cfg.mode === 'mt5demo') return sendJSON(res, 200, { ok: false, error: 'An MT5 demo desk is resumed only by the user in the Desk window.' }); for (const mk of Object.values(d.mk)) mk.lastStub = Math.max(mk.lastStub, nowS() - (INTERVALS[mk.interval] || 60)); d.state = 'running'; d.lastError = null; dkEmit(d, 'chief', 'ok', 'Деск снова в работе.'); }
      dkSave(d); dkPush(d, 'state', deskView(d));
      return sendJSON(res, 200, { ok: true, summary: `Desk ${d.id} is ${d.state}.` });
    }
    if (req.method === 'POST' && url.pathname === '/api/agent/forward-status') {
      const list = [...FW.tests.values()];
      if (!list.length) return sendJSON(res, 200, { ok: true, summary: 'No forward tests yet.' });
      return sendJSON(res, 200, { ok: true, summary: list.map(t => summarizeForward(t, fwCompare(t.base, t.journal, t.startBar, t.lastBar, t.rules))).join('\n\n') });
    }
    if (req.method === 'POST' && url.pathname === '/api/agent/research-plan') {
      const b = await readBody(req); const st = liveFor(b.sid);
      if (!st || !st.chart) return sendJSON(res, 200, { ok: false, error: 'no active chat session' });
      if (replayBlocked(st)) return sendJSON(res, 200, { ok: false, error: replayBlocked(st) });
      const p = b.plan || {}, ideas = Array.isArray(p.ideas) ? p.ideas : [];
      if (!ideas.length) return sendJSON(res, 200, { ok: false, error: 'plan.ideas is empty: give 3–5 ideas {id,name,mechanism,entry,exit,refute,testable}' });
      let r = p.append && st.research ? rsLoad(st.research) : null;
      if (r) {
        const used = new Set(r.ideas.map(i => i.id)), bad = ideas.filter(x => x.parent && !r.ideas.some(i => i.id === rsSafe(x.parent)));
        if (bad.length) return sendJSON(res, 200, { ok: false, error: `"parent" must be an idea of this research (${r.ideas.map(i => i.id).join(', ')})` });
        if (ideas.some(x => x.parent && !String(x.why || '').trim())) return sendJSON(res, 200, { ok: false, error: 'a derived idea needs "why": which result of its parent suggests it' });
        if (r.ideas.length + ideas.length > 10) return sendJSON(res, 200, { ok: false, error: `research is capped at 10 ideas (now ${r.ideas.length}): every new idea adds trials — summarise instead` });
        for (const [k, x] of ideas.entries()) {
          const it = rsIdea(x, r.ideas.length + k); if (used.has(it.id)) it.id = `I${r.ideas.length + k + 1}`; used.add(it.id); r.ideas.push(it);
          rsLog(r, 'append', it.id, `${it.name}${it.parent ? ` (from ${it.parent}: ${it.why})` : ''}`);
        }
      }
      else {
        r = { id: 'r' + Date.now().toString(36), created: Date.now(), goal: String(p.goal || '').slice(0, 300), symbol: st.chart.symbol, interval: st.chart.interval, ideas: ideas.slice(0, 8).map(rsIdea), trials: 0, byTitle: {} };
        const ids = new Set(); r.ideas.forEach((it, k) => { if (ids.has(it.id)) it.id = `I${k + 1}`; ids.add(it.id); it.parent = ''; it.why = ''; });
        rsLog(r, 'plan', '', r.ideas.map(i => `${i.id} ${i.name}`).join('; '));
        RS.set(r.id, r); st.research = r.id;
      }
      rsSave(r); if (st.emit) st.emit({ type: 'research', research: r });
      return sendJSON(res, 200, { ok: true, summary: `Research ${r.id} registered (frozen): ${r.ideas.map(i => `${i.id} ${i.name}${i.status === 'skipped' ? ' [skipped: ' + i.testable + ']' : ''}`).join('; ')}. Trials so far: ${r.trials}.\nNow for each planned idea: write work/<id>.pine with strategy("<id> <short name>", …), run it, then validate with "idea":"<id>" in the JSON, then record the lesson: node ql.mjs research-note <id> "<…>". Finish with: node ql.mjs research-summary` });
    }
    if (req.method === 'POST' && url.pathname === '/api/agent/research-skip') {
      const b = await readBody(req); const st = liveFor(b.sid); const r = st && st.research ? rsLoad(st.research) : null;
      const it = r && r.ideas.find(i => i.id === rsSafe(b.id)); if (!it) return sendJSON(res, 200, { ok: false, error: 'no such idea in the current research' });
      it.status = 'skipped'; it.note = String(b.reason || '').slice(0, 300); rsLog(r, 'skip', it.id, it.note); rsSave(r); if (st.emit) st.emit({ type: 'research', research: r });
      return sendJSON(res, 200, { ok: true, summary: `${it.id} skipped` });
    }
    if (req.method === 'POST' && url.pathname === '/api/agent/research-note') {
      const b = await readBody(req); const st = liveFor(b.sid); const r = st && st.research ? rsLoad(st.research) : null;
      const it = r && r.ideas.find(i => i.id === rsSafe(b.id)); if (!it) return sendJSON(res, 200, { ok: false, error: 'no such idea in the current research' });
      const text = String(b.text || '').trim(); if (!text) return sendJSON(res, 200, { ok: false, error: 'empty note: write what the result says about the mechanism' });
      if (it.status !== 'done') return sendJSON(res, 200, { ok: false, error: `${it.id} has no result yet (status ${it.status}) — a lesson comes after its validation` });
      (it.lessons ||= []).push({ at: Date.now(), text: text.slice(0, 500), trials: r.trials }); rsLog(r, 'lesson', it.id, text); rsSave(r);
      if (st.emit) st.emit({ type: 'research', research: r });
      const left = r.ideas.filter(i => i.status === 'planned').map(i => i.id);
      return sendJSON(res, 200, { ok: true, summary: `lesson for ${it.id} recorded (trials so far: ${r.trials}). ${left.length ? `Still planned: ${left.join(', ')}.` : 'All planned ideas are done.'} A new idea suggested by this lesson is a new hypothesis: register it with research-plan "append": true and "parent":"${it.id}","why":"…" BEFORE testing — never re-tune ${it.id}'s parameters.` });
    }
    if (req.method === 'POST' && url.pathname === '/api/agent/research-summary') {
      const b = await readBody(req); const st = liveFor(b.sid); const r = st && st.research ? rsLoad(st.research) : null;
      if (!r) return sendJSON(res, 200, { ok: false, error: 'no research in this chat — start with research-plan' });
      if (st.emit) st.emit({ type: 'research', research: r, final: true });
      return sendJSON(res, 200, { ok: true, summary: rsSummary(r) });
    }
    if (req.method === 'POST' && url.pathname === '/api/agent/validate-status') {
      const b = await readBody(req); const st = liveFor(b.sid); const j = VJOBS.get(String(b.id || ''));
      if (!j) return sendJSON(res, 200, { ok: false, error: 'unknown job id' });
      const t0 = Date.now(); while (j.state === 'running' && Date.now() - t0 < 100000) await new Promise(r => setTimeout(r, 400));
      if (j.state === 'running') return sendJSON(res, 200, { ok: true, summary: `STILL RUNNING (${j.done}/${j.total}). Call validate-status again.` });
      if (j.state !== 'done') return sendJSON(res, 200, { ok: false, error: j.error || j.state });
      if (st && st.emit) st.emit({ type: 'validation', job: j.id, report: j.report });
      return sendJSON(res, 200, { ok: true, summary: summarizeValidation(j.report) });
    }
    if (req.method === 'POST' && url.pathname === '/api/agent/context') {
      const b = await readBody(req); const st = liveFor(b.sid);
      if (!st || !st.chart) return sendJSON(res, 200, { ok: false, error: 'no active chat session' });
      try { if (st.emit) st.emit({ type: 'status', text: 'Смотрю на график…' }); return sendJSON(res, 200, { ok: true, summary: await chartContext(st) }); }
      catch (e) { return sendJSON(res, 200, { ok: false, error: e.message }); }
    }
    if (req.method === 'POST' && url.pathname === '/api/agent/bars') {
      const b = await readBody(req); const st = liveFor(b.sid);
      if (!st || !st.chart) return sendJSON(res, 200, { ok: false, error: 'no active chat session' });
      const interval = normTf(b.interval) || st.chart.interval;
      const symbol = String(b.symbol || st.chart.symbol).toUpperCase();
      const n = Math.max(10, Math.min(500, Number(b.n) || 150));
      try {
        if (st.emit) st.emit({ type: 'status', text: `Смотрю ${symbol} ${interval}…` });
        const bars = replayCut(st, await getBars(symbol, interval, Math.max(n, 50) + (st.chart.until ? 2000 : 0)), interval);
        if (!bars.length) throw new Error('no bars before the Replay cursor');
        const sl = bars.slice(-n), d = digitsFor(symbol, sl[sl.length - 1].close);
        return sendJSON(res, 200, { ok: true, summary: `${symbol} ${interval}, ATR(14) ${(atr(bars) || 0).toFixed(d)}\n${barsCSV(sl, d)}` });
      } catch (e) { return sendJSON(res, 200, { ok: false, error: e.message }); }
    }
    if (req.method === 'POST' && url.pathname === '/api/agent/draw') {
      const b = await readBody(req); const st = liveFor(b.sid);
      if (!st || !st.chart) return sendJSON(res, 200, { ok: false, error: 'no active chat session' });
      try {
        const specs = Array.isArray(b.items) ? b.items : [b.items];
        const items = []; for (const sp of specs.slice(0, 50)) items.push(await buildDrawing(st, sp));
        if (st.emit) st.emit({ type: 'draw', items });
        return sendJSON(res, 200, { ok: true, summary: `Drew ${items.length} object(s): ${items.map(i => i.type).join(', ')}` });
      } catch (e) { return sendJSON(res, 200, { ok: false, error: e.message }); }
    }
    if (req.method === 'POST' && url.pathname === '/api/agent/draw-clear') {
      const b = await readBody(req); const st = liveFor(b.sid);
      if (st && st.emit) st.emit({ type: 'draw-clear' });
      return sendJSON(res, 200, { ok: true, summary: 'Removed drawings previously made by Panda' });
    }
    if (req.method === 'POST' && url.pathname === '/api/agent/watch-add') {
      const b = await readBody(req); const st = liveFor(b.sid);
      if (!st || !st.chart) return sendJSON(res, 200, { ok: false, error: 'no active chat session' });
      const code = String(b.code || (st.lastGood && st.lastGood.code) || '');
      if (!code) return sendJSON(res, 200, { ok: false, error: 'no script yet: run one first or pass a .pine file' });
      if (!/\balert(condition)?\s*\(/.test(code) && !/\bstrategy\s*\(/.test(code)) return sendJSON(res, 200, { ok: false, error: 'the script has no alert() / alertcondition() and is not a strategy() — Watch would never fire. Add alert() on bar close first.' });
      const name = String(b.name || (code.match(/^\s*(?:indicator|strategy)\s*\(\s*(?:title\s*=\s*)?["']([^"']+)/m) || [])[1] || 'Сигнал').slice(0, 80);
      const r = await watchSave({ code, name, symbol: st.chart.symbol, interval: st.chart.interval, onStrategy: /\bstrategy\s*\(/.test(code) && !/\balert(condition)?\s*\(/.test(code) });
      if (!r.ok) return sendJSON(res, 200, r);
      const t = tg();
      if (st.emit) st.emit({ type: 'watch', watch: r.watch });
      return sendJSON(res, 200, { ok: true, summary: `Watch signal «${r.watch.name}» is ON for ${st.chart.symbol} ${st.chart.interval}: checked on every closed bar, even with the app window closed. Notifications: ${t.token && t.chatId ? 'Telegram + app' : 'app only — Telegram is not set up (Watch panel → bell icon)'}. On the last closed bar it would${r.probe.hits && r.probe.hits.length ? '' : ' not'} fire.` });
    }
    if (req.method === 'POST' && url.pathname === '/api/agent/layout') {
      const b = await readBody(req); const st = liveFor(b.sid);
      const id = String(b.layout || '').trim();
      if (!['1', '2h', '2v', '3', '4', '6', '8'].includes(id)) return sendJSON(res, 200, { ok: false, error: 'usage: layout <1|2h|2v|3|4|6|8>' });
      if (st && st.emit) st.emit({ type: 'layout', layout: id });
      return sendJSON(res, 200, { ok: true, summary: `Screen layout is now ${id === '1' ? 'one chart' : id}. Each chart keeps its own symbol/TF; you keep working on the active chart (the one the user clicked).` });
    }
    if (req.method === 'POST' && url.pathname === '/api/agent/replay') {
      const b = await readBody(req); const st = liveFor(b.sid);
      if (!st || !st.chart) return sendJSON(res, 200, { ok: false, error: 'no active chat session' });
      const q = String(b.at || '').trim();
      const back = /^\d+$/.test(q) ? Number(q) : null, t = back === null ? Date.parse(q.replace(' ', 'T') + (/[zZ]|[+-]\d\d:?\d\d$/.test(q) ? '' : 'Z')) : NaN;
      if (back === null && !Number.isFinite(t)) return sendJSON(res, 200, { ok: false, error: 'usage: replay <bars back, e.g. 300> | replay "2026-11-20 08:00" (UTC)' });
      if (st.emit) st.emit({ type: 'replay', back, t: Number.isFinite(t) ? Math.floor(t / 1000) : null });
      return sendJSON(res, 200, { ok: true, summary: `Bar Replay started on the user's chart ${st.chart.symbol} ${st.chart.interval} ${back !== null ? `${back} bars back` : `at ${q} UTC`}. The user plays it with Space / → and trades with Shift+B / Shift+S; tell them that.` });
    }
    if (req.method === 'POST' && url.pathname === '/api/agent/chart') {
      const b = await readBody(req);
      const st = liveFor(b.sid);
      if (!st || !st.chart) return sendJSON(res, 200, { ok: false, error: 'no active chat session' });
      const symbol = String(b.symbol || st.chart.symbol).toUpperCase();
      const interval = normTf(b.interval) || st.chart.interval;
      try {
        const bars = await getBars(symbol, interval, st.chart.limit);
        st.chart.symbol = symbol; st.chart.interval = interval;
        if (st.emit) st.emit({ type: 'chart', symbol, interval });
        return sendJSON(res, 200, { ok: true, summary: `Chart is now ${symbol} ${interval}, ${bars.length} bars, last close ${bars[bars.length - 1].close}` });
      } catch (e) { return sendJSON(res, 200, { ok: false, error: `cannot load ${symbol} ${interval}: ${e.message}` }); }
    }
    sendJSON(res, 404, { error: 'not found' });
  } catch (e) {
    if (!res.headersSent) sendJSON(res, 500, { error: e && e.message ? e.message : String(e) }); else res.end();
  }
});

// ── self-update: run_server.bat restarts node on any non-zero exit code.
// When server.mjs / mt5bridge.py change on disk, check syntax and restart with exit code 99.
const STARTED_AT = new Date().toISOString();
function uiVersion() {
  let v = 0;
  for (const f of ['index.html', 'app.js', 'style.css', 'drawings.js', 'panels.js']) { try { v = Math.max(v, fs.statSync(path.join(__dirname, 'public', f)).mtimeMs); } catch { /* missing */ } }
  return String(Math.round(v));
}
let restarting = false;
function scheduleRestart(reason) {
  if (restarting) return; restarting = true;
  console.log(`Restart: ${reason}`);
  setTimeout(() => { try { if (MT5.proc) MT5.proc.kill(); } catch { /* gone */ } process.exit(99); }, 300);
}
let watchTimer = null;
for (const f of DESKTOP ? [] : ['server.mjs', 'mt5bridge.py']) { // the desktop app updates itself and supervises the server
  try {
    fs.watch(path.join(__dirname, f), () => {
      clearTimeout(watchTimer);
      watchTimer = setTimeout(() => {
        if (f === 'server.mjs') {
          const chk = spawn(process.execPath, ['--check', path.join(__dirname, 'server.mjs')], { windowsHide: true });
          let err = ''; chk.stderr.on('data', c => { err += c; });
          chk.on('close', code => code === 0 ? scheduleRestart('server.mjs changed') : console.error(`server.mjs changed but has a syntax error — staying on the running version:\n${err.slice(0, 600)}`));
        } else scheduleRestart(`${f} changed`);
      }, 1500);
    });
  } catch { /* watch unsupported */ }
}

// If the port is taken by an older Pandich Lab instance, ask it to exit and retry (start.bat does the same via curl)
let listenTries = 0;
server.on('error', async e => {
  if (e.code !== 'EADDRINUSE') { console.error(e); process.exit(1); }
  if (++listenTries > 4) {
    console.error(`\n[!] Порт ${CFG.port} занят другим процессом. Закрой старое окно «Quant Lab server»/«Pandich Lab server» (или процесс node в Диспетчере задач) и запусти start.bat снова.`);
    process.exit(1);
  }
  console.log(`Порт ${CFG.port} занят — прошу предыдущий экземпляр завершиться (попытка ${listenTries})…`);
  try { await fetch(`http://127.0.0.1:${CFG.port}/api/admin/shutdown`, { method: 'POST', signal: AbortSignal.timeout(2000) }); } catch { /* old instance may not support it */ }
  setTimeout(() => server.listen(CFG.port, '127.0.0.1'), 1500);
});
server.listen(CFG.port, '127.0.0.1', () => {
  writeSkill(CFG.port);
  console.log(`Pandich Lab → http://localhost:${CFG.port}  (AI: ${CFG.backend === 'api' ? 'Anthropic API key' : 'Claude Code / подписка'}, model: ${CFG.defaultModel}, data: ${CFG.mock ? 'MOCK' : 'Binance + MT5'})`);
  startMT5();
});
