// Pandich Lab — automatic strategy search: pure logic (no I/O), unit-tested in tests/search/run.mjs.
// The history is split once: the first DEV_SHARE is where Panda develops and sees full numbers; the rest is held out and
// opened only for candidates that pass every criterion on the development part, at most HOLD_MAX times per search —
// each opening is recorded, and Panda learns only pass / fail from it.
import { tradeCost, metrics } from './validate.mjs';

export const DEV_SHARE = 0.7, HOLD_MAX = 5, PER_TURN = 3;

// criteria catalog: what the user can require; `dir` = how the value must compare with the threshold
export const CRITERIA = {
  pf: { label: 'Профит-фактор', dir: 'min', def: 1.3, step: 0.05, hint: 'прибыль сделок / убыток сделок, после издержек', fmt: v => v.toFixed(2), short: 'PF' },
  ddPct: { label: 'Макс. просадка, % капитала', dir: 'max', def: 25, step: 1, hint: 'худшее падение equity от пика', fmt: v => v.toFixed(1) + '%', short: 'DD' },
  trades: { label: 'Сделок (минимум)', dir: 'min', def: 100, step: 10, hint: 'меньше — результат не отличить от случайности', fmt: v => String(Math.round(v)), short: 'сделок' },
  sharpe: { label: 'Sharpe (годовой)', dir: 'min', def: 0.8, step: 0.1, hint: 'доходность на единицу риска, по дням', fmt: v => v.toFixed(2), short: 'Sharpe' },
  win: { label: 'Доля прибыльных, %', dir: 'min', def: null, step: 1, hint: 'не цель сама по себе: при большом RR может быть низкой', fmt: v => v.toFixed(0) + '%', short: 'win' },
  net: { label: 'Чистая прибыль > 0', dir: 'min', def: 0, step: 1, hint: 'после спреда, комиссии и проскальзывания', fmt: v => v.toFixed(2), short: 'net' },
  payoff: { label: 'Средний убыток / средний выигрыш', dir: 'max', def: null, step: 0.5, hint: 'при винрейте 90% безубыток — 9: больше — убыток съедает девять выигрышей', fmt: v => v.toFixed(2), short: 'убыток/выигрыш' },
};
// presets: «high win rate» always keeps the payoff limit and the no-stop / averaging guards (a 90% win rate is easy to fake)
export const PRESETS = {
  normal: { label: 'Обычный', criteria: { pf: 1.3, ddPct: 25, trades: 100, sharpe: 0.8, net: 0 } },
  winrate: { label: 'Высокий винрейт', criteria: { win: 90, pf: 1.3, payoff: 6, net: 0, trades: 100 }, locked: ['payoff', 'pf', 'net'], guards: true },
};
export const GRID_MAX = 12;
export function normCriteria(c = {}, useDefaults = true) {
  const out = {};
  for (const [k, d] of Object.entries(CRITERIA)) {
    const v = c[k] === undefined ? (useDefaults ? d.def : null) : c[k];
    if (v === null || v === '' || v === false) continue;
    const n = Number(v); if (Number.isFinite(n)) out[k] = n;
  }
  if (!('trades' in out)) out.trades = 30; // below this nothing is measurable
  return out;
}
// the held-out part is shorter: the trade count scales with its share
export function holdCriteria(c, devShare = DEV_SHARE) {
  const h = { ...c };
  if (Number.isFinite(h.trades)) h.trades = Math.max(10, Math.ceil(h.trades * (1 - devShare) / devShare));
  return h;
}

export function splitBars(bars, devShare = DEV_SHARE) {
  const cut = Math.max(50, Math.min(bars.length - 50, Math.floor(bars.length * devShare)));
  const sec = b => Math.floor(b.openTime / 1000);
  return { cut, devFrom: sec(bars[0]), devTo: sec(bars[cut]), holdFrom: sec(bars[cut]), holdTo: Math.floor(bars[bars.length - 1].closeTime / 1000) + 1, total: bars.length };
}

// closed trades → net after costs → metrics on a window; the metric value used for every criterion
export function evaluate(rawTrades, { from, to, costs, days, ann, capital, k = 1, entryFrom = null }) {
  const trades = rawTrades.filter(t => t.xt && (entryFrom === null || t.et >= entryFrom)).map(t => ({ ...t, net: (t.profit ?? 0) - tradeCost(t, costs, k) }));
  const m = metrics(trades, from, to, { days, ann, capital });
  const inW = trades.filter(t => t.xt >= from && t.xt < to), wins = inW.filter(t => t.net > 0), losses = inW.filter(t => t.net <= 0);
  const avgWin = wins.length ? wins.reduce((a, t) => a + t.net, 0) / wins.length : NaN, avgLoss = losses.length ? -losses.reduce((a, t) => a + t.net, 0) / losses.length : NaN;
  m.avgWin = avgWin; m.avgLoss = avgLoss; m.payoff = avgWin > 0 && Number.isFinite(avgLoss) ? avgLoss / avgWin : (losses.length ? Infinity : 0);
  m.expectancy = inW.length ? m.net / inW.length : NaN; m.expR = avgLoss > 0 ? m.expectancy / avgLoss : NaN;
  m.worst = inW.length ? Math.min(...inW.map(t => t.net)) : NaN;
  const val = { pf: m.pf, ddPct: m.ddPct, trades: m.n, sharpe: m.sharpe, win: m.win * 100, net: m.net, payoff: m.payoff };
  const eq = []; let e = 0; for (const t of inW) { e += t.net; eq.push([t.xt, +e.toFixed(4)]); }
  return { m, val, eq, trades: inW };
}
export function gates(val, crit) {
  const out = [];
  for (const [k, need] of Object.entries(crit)) {
    const d = CRITERIA[k]; if (!d) continue;
    const v = val[k], ok = Number.isFinite(v) ? (d.dir === 'min' ? (k === 'net' ? v > need : v >= need) : v <= need) : (k === 'pf' && v === Infinity);
    if (!Number.isFinite(v) && k === 'payoff') { out.push({ k, ok: false, v: null, need, text: `${d.short} — (нет выигрышей)` }); continue; }
    out.push({ k, ok, v: Number.isFinite(v) ? v : (v === Infinity ? Infinity : null), need, text: `${d.short} ${Number.isFinite(v) ? d.fmt(v) : v === Infinity ? '∞' : '—'} (${k === 'net' ? '> ' + d.fmt(need) : (d.dir === 'min' ? '≥ ' : '≤ ') + d.fmt(need)})` });
  }
  // order: the trade count first (nothing else means anything without it), then as the user listed them
  return out.sort((a, b) => (a.k === 'trades' ? -1 : b.k === 'trades' ? 1 : 0));
}
// 0–100: how close an attempt came (each criterion capped at 1; a miss gives partial credit) — ranks near misses for Panda
export function closeness(gs) {
  if (!gs.length) return 0;
  const part = g => {
    if (g.ok) return 1; if (g.v === null) return 0;
    const d = CRITERIA[g.k];
    if (g.k === 'net') return g.v > 0 ? 1 : 0;
    if (d.dir === 'min') return g.need > 0 ? Math.max(0, Math.min(1, g.v / g.need)) : 0;
    return g.v > 0 ? Math.max(0, Math.min(1, g.need / g.v)) : 1;
  };
  return Math.round(gs.reduce((s, g) => s + part(g), 0) / gs.length * 100);
}
export const firstFail = gs => gs.find(g => !g.ok) || null;

// what Panda gets at the start of every turn: the task, the score so far, and why recent attempts failed — never held-out numbers
export function brief(S, { now = Date.now() } = {}) {
  const L = [], left = Math.max(0, S.limits.minutes * 60000 - (S.elapsedMs || 0) - (S.state === 'running' && S.runStart ? now - S.runStart : 0));
  const A = S.attempts;
  L.push(`[Auto-search ${S.id}] Task: ${S.task}`);
  if (S.base) L.push(S.base.code ? `MODE: VARIATIONS of the user's ${S.base.isStrategy ? 'strategy' : 'indicator'} "${S.base.name}" — Read ${S.base.file} first. Keep its core signal (the entry moment) in EVERY attempt; vary filters, exits, confirmations and parameters. Replacing the entry with another family (e.g. Bollinger/RSI reversion instead of the base's own trigger) is NOT a variation — if the core signal cannot meet the criteria, say so in the research note instead.${!S.base.isStrategy && !A_(S).length ? ' It is an indicator: your FIRST attempt turns its signals into a strategy as they are (no changes), so the base itself gets scored.' : ''}` : `MODE: VARIATIONS of the user's idea (text above): first formalise it as one strategy as literally as possible, then vary filters, exits and parameters around it.`);
  if (S.preset === 'winrate') L.push('PRESET high win rate: a hard stop on every trade, one position at a time (no averaging, pyramiding or grid) — the app rejects attempts that break this. A tiny target with a huge stop fails the loss/win limit.');
  L.push(`Market: ${S.symbol} ${S.interval}. Direction: ${S.direction}. ${S.style ? 'Style: ' + S.style + '.' : ''}`);
  L.push(`Development data: ${S.bars.devBars} bars (${iso(S.bars.devFrom)} … ${iso(S.bars.devTo)}). The last ${Math.round((1 - S.devShare) * 100)}% of history is HELD OUT: you never see it; a candidate that passes every criterion is checked there by the app (pass / fail only).`);
  L.push(`Criteria on development data (after spread, slippage, commission): ${Object.entries(S.criteria).map(([k, v]) => `${CRITERIA[k].short} ${CRITERIA[k].dir === 'min' ? '≥' : '≤'} ${CRITERIA[k].fmt(v)}`).join(', ')}.`);
  L.push(`Budget: attempt ${A.length + 1} of ${S.limits.attempts}, ~${Math.round(left / 60000)} min left. Submit up to ${PER_TURN} attempts this turn: node ql.mjs attempt work/<name>.pine "<one-line logic>" [--grid '{"<input title>":[v1,v2],…}'] (a grid: up to ${GRID_MAX} parameter sets scored at once, each counts as a trial). Trials so far: ${S.trials || 0}.`);
  L.push(`Held-out openings used: ${S.holdLooks}/${HOLD_MAX}. A candidate with exactly the same trades as an earlier one does not spend an opening — but it also teaches nothing new: change the logic, not just the name.`);
  if (A.length) {
    const fam = {}; for (const a of A) fam[a.family || '?'] = (fam[a.family || '?'] || 0) + 1;
    const axes = {}; for (const a of A) for (const k of Object.keys(a.grid || {})) axes[k] = (axes[k] || 0) + 1;
    if (Object.keys(axes).length) L.push(`Grid axes already swept (attempts): ${Object.entries(axes).map(([k, v]) => `${k} ×${v}`).join(', ')}.`);
    L.push(`Logic families tried (attempts): ${Object.entries(fam).map(([k, v]) => `${k} ×${v}`).join(', ')}.`);
    const best = [...A].filter(a => a.dev).sort((a, b) => b.score - a.score).slice(0, 5);
    L.push('Closest so far (development data):');
    for (const a of best) L.push(`  #${a.n} ${a.title}${a.inputs && Object.keys(a.inputs).length ? ' ' + JSON.stringify(a.inputs) : ''} — ${a.logic} | ${a.gates.map(g => (g.ok ? '✓ ' : '✗ ') + g.text).join('; ')} | score ${a.score}${a.stage === 'hold-fail' ? ' | HELD-OUT: FAILED' : a.stage === 'hold-pass' || a.stage === 'validated' ? ' | HELD-OUT: PASSED' : a.stage === 'repaint' ? ' | REPAINTS — rejected' : ''}`);
    const top = best.find(a => a.regDev);
    if (top) L.push(`Regimes of #${top.n} on development data (bar before entry; trend = efficiency ratio above its trailing median, volatility = ATR percentile, session = UTC hour): ${regimeLine(top.regDev)}. A regime filter (e.g. skip ranges, skip the volatile third, one session) is a legitimate variation — but it costs trades.`);
    L.push('Last attempts:');
    for (const a of A.slice(-8)) L.push(`  #${a.n} ${a.title}: ${a.error ? 'ERROR ' + a.error : a.fail ? 'failed ' + a.fail : stageText(a.stage)}`);
  }
  L.push('Change the LOGIC when a family keeps failing on the same criterion; a parameter tweak of a failed idea is still an attempt and still counts in the multiple-testing correction.');
  return L.join('\n');
}
const A_ = S => S.attempts || [];
const iso = s => new Date(s * 1000).toISOString().slice(0, 10);
export function stageText(st) {
  return ({ 'dev-fail': 'failed on development data', 'dev-pass': 'passed development criteria — queued for the held-out check', repaint: 'repaints — rejected', 'hold-fail': 'held-out check FAILED', 'hold-pass': 'held-out check passed — full validation running', 'hold-spent': 'passed development criteria, but the held-out data is used up', validated: 'held out + full validation done', error: 'error' })[st] || st;
}
// a short logic family name for diversity stats: first word(s) of the title before a digit/colon
export function familyOf(title, logic) {
  const s = String(title || logic || '').replace(/^A?\d+\s*[·:.-]?\s*/i, '').toLowerCase();
  return (s.match(/[a-zа-яё]+(?:[ -][a-zа-яё]+)?/i) || ['?'])[0].slice(0, 24);
}

// guards of the «high win rate» preset: the classic ways to fake it (no real stop; averaging / pyramiding / grid)
// trades: the window's trades with net; a loss far larger than the typical one = no hard stop (loss in % of entry price, so a
// higher gold price does not look like a bigger loss); overlapping positions = averaging, pyramiding or a grid
// ATR(14, Wilder) by bar open time in seconds — the yardstick for loss sizes
function atrIndex(bars) {
  if (!bars || bars.length < 20) return null;
  const t = [], a = []; let atr = null, pc = null;
  for (let i = 0; i < bars.length; i++) {
    const b = bars[i], tr = pc === null ? b.high - b.low : Math.max(b.high - b.low, Math.abs(b.high - pc), Math.abs(b.low - pc));
    atr = atr === null ? tr : (atr * 13 + tr) / 14; pc = b.close;
    t.push(Math.round((b.openTime ?? b.time * 1000) / 1000)); a.push(i >= 14 ? atr : null);
  }
  return et => { let lo = 0, hi = t.length - 1, k = -1; while (lo <= hi) { const m = (lo + hi) >> 1; if (t[m] <= et) { k = m; lo = m + 1; } else hi = m - 1; } return k > 0 ? a[k - 1] : null; }; // ATR of the bar before entry: known at decision time
}
// high-win-rate guards. Partial closes of one position (same entry time and price) are one position; a loss is measured
// in ATR at entry, and scratch exits (breakeven / costs only, < 0.15 ATR) are not stop losses, so they do not shrink the typical loss.
export function guardFails(trades, bars = null) {
  const out = [], atrAt = atrIndex(bars);
  const size = t => { const mv = Math.abs(t.xp - t.ep), a = atrAt ? atrAt(t.et) : null; return a ? mv / a : mv / Math.abs(t.ep) * 100; };
  const scratch = atrAt ? 0.15 : 0.02; // ATR units, or % of price without bars
  const losses = trades.filter(t => t.net < 0 && t.ep).map(size).filter(v => Number.isFinite(v) && v >= scratch).sort((a, b) => a - b);
  if (losses.length >= 5) {
    // with a hard stop the large losses bunch at the stop: the worst one stays near the upper quartile. Without one the tail runs on.
    const q = losses[Math.floor((losses.length - 1) * 0.75)], worst = losses[losses.length - 1];
    if (q > 0 && worst > 3 * q && (!atrAt || worst > 4)) out.push({ k: 'stop', ok: false, v: worst / q, need: 3, text: `худший убыток ${atrAt ? worst.toFixed(1) + ' ATR, ' : ''}${(worst / q).toFixed(1)}× обычного крупного (≤ 3×): похоже, жёсткого стопа нет` });
  }
  const pos = new Map();
  for (const t of trades) { const k = `${t.et}|${t.ep}`, p = pos.get(k); if (p) p.xt = Math.max(p.xt, t.xt); else pos.set(k, { et: t.et, xt: t.xt }); }
  const s = [...pos.values()].sort((a, b) => a.et - b.et);
  let open = -Infinity;
  for (const p of s) { if (p.et < open) { out.push({ k: 'overlap', ok: false, v: null, need: null, text: 'несколько позиций одновременно (усреднение / пирамидинг / сетка)' }); break; } open = Math.max(open, p.xt); }
  return out;
}
// "TP ATR":[0.5,1] × "SL ATR":[1,2] → [{ "TP ATR":0.5, "SL ATR":1 }, …]
export function gridCells(grid) {
  const keys = Object.keys(grid || {}); let cells = [{}];
  for (const k of keys) { const vs = Array.isArray(grid[k]) ? grid[k] : [grid[k]]; cells = cells.flatMap(c => vs.map(v => ({ ...c, [k]: v }))); }
  return cells;
}

// ── market regime of each trade, from the bar BEFORE entry (known at decision time) ──
// trend: Kaufman efficiency ratio over 20 bars against its own trailing median (500 bars) — above = «тренд», below = «флэт»
// volatility: ATR(14) percentile in the trailing 500 bars — < 33 «тихо», > 67 «бурно», else «обычно»
// session: UTC hour of entry — Азия 0–7, Европа 7–13, США 13–21, вечер 21–24
export const REGIME_KEYS = { trend: ['тренд', 'флэт'], vol: ['тихо', 'обычно', 'бурно'], sess: ['Азия', 'Европа', 'США', 'вечер'] };
const W_ER = 20, W_LOOK = 500;
export function regimeIndex(bars) {
  if (!bars || bars.length < W_ER + 30) return null;
  const n = bars.length, t = new Array(n), er = new Float64Array(n).fill(NaN), atr = new Float64Array(n).fill(NaN);
  let a = null;
  for (let i = 0; i < n; i++) {
    const b = bars[i]; t[i] = Math.round((b.openTime ?? b.time * 1000) / 1000);
    const tr = i ? Math.max(b.high - b.low, Math.abs(b.high - bars[i - 1].close), Math.abs(b.low - bars[i - 1].close)) : b.high - b.low;
    a = a === null ? tr : (a * 13 + tr) / 14; if (i >= 14) atr[i] = a;
    if (i >= W_ER) { let path = 0; for (let k = i - W_ER + 1; k <= i; k++) path += Math.abs(bars[k].close - bars[k - 1].close); er[i] = path > 0 ? Math.abs(b.close - bars[i - W_ER].close) / path : 0; }
  }
  // trailing rank of x[i] among x[i-W_LOOK..i-1], computed only where asked
  const rank = (x, i) => { let lo = 0, eq = 0, cnt = 0; for (let k = Math.max(0, i - W_LOOK); k < i; k++) if (Number.isFinite(x[k])) { cnt++; if (x[k] < x[i]) lo++; else if (x[k] === x[i]) eq++; } return cnt >= 50 ? (lo + eq / 2) / cnt : NaN; }; // mid-rank: ties count half
  const memo = new Map();
  return et => {
    let lo = 0, hi = n - 1, k = -1; while (lo <= hi) { const m = (lo + hi) >> 1; if (t[m] <= et) { k = m; lo = m + 1; } else hi = m - 1; }
    const i = k - 1; // the closed bar before the entry bar
    const h = new Date(et * 1000).getUTCHours(), sess = h < 7 ? 'Азия' : h < 13 ? 'Европа' : h < 21 ? 'США' : 'вечер';
    if (i < W_ER + 1) return { sess };
    if (!memo.has(i)) {
      const re = Number.isFinite(er[i]) ? rank(er, i) : NaN, ra = Number.isFinite(atr[i]) ? rank(atr, i) : NaN;
      memo.set(i, { trend: Number.isFinite(re) ? (re >= 0.5 ? 'тренд' : 'флэт') : undefined, vol: Number.isFinite(ra) ? (ra < 1 / 3 ? 'тихо' : ra > 2 / 3 ? 'бурно' : 'обычно') : undefined });
    }
    return { ...memo.get(i), sess };
  };
}
// net results by regime: { trend: { тренд: {n, win, pf, net}, … }, vol: …, sess: … }; trades need et and net
export function byRegime(trades, regimeOf) {
  if (!regimeOf || !trades || !trades.length) return null;
  const out = {};
  for (const [dim, keys] of Object.entries(REGIME_KEYS)) out[dim] = Object.fromEntries(keys.map(k => [k, { n: 0, w: 0, gw: 0, gl: 0, net: 0 }]));
  for (const tr of trades) {
    const r = regimeOf(tr.et);
    for (const dim of Object.keys(REGIME_KEYS)) { const c = r[dim] && out[dim][r[dim]]; if (!c) continue; c.n++; c.net += tr.net; if (tr.net > 0) { c.w++; c.gw += tr.net; } else c.gl -= tr.net; }
  }
  for (const dim of Object.keys(out)) for (const k of Object.keys(out[dim])) { const c = out[dim][k]; out[dim][k] = { n: c.n, win: c.n ? +(100 * c.w / c.n).toFixed(1) : null, pf: c.gl > 0 ? +(c.gw / c.gl).toFixed(2) : c.gw > 0 ? 'inf' : null, net: +c.net.toFixed(2) }; }
  return out;
}
// one line for the brief: where the money is made and lost (development data only)
export function regimeLine(R) {
  if (!R) return '';
  const parts = [];
  for (const [dim, m] of Object.entries(R)) parts.push(Object.entries(m).filter(([, c]) => c.n).map(([k, c]) => `${REGIME_EN[k]} ${c.n}tr net ${c.net} PF ${c.pf ?? '—'}`).join(', '));
  return parts.filter(Boolean).join(' | ');
}
const REGIME_EN = { 'тренд': 'trend', 'флэт': 'range', 'тихо': 'quiet', 'обычно': 'normal-vol', 'бурно': 'volatile', 'Азия': 'Asia', 'Европа': 'Europe', 'США': 'US', 'вечер': 'late' };
