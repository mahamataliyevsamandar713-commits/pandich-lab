#!/usr/bin/env node
// Statistics checks: node tests/stats/run.mjs
// MinTRL — reference values from the formula of purgedcv.min_track_record_length (Bailey & López de Prado 2012, eq. 11),
// plus the inversion property PSR(n*) >= 1 - alpha > PSR(n* - 1).
import { minTRL, psr, atrAt, tradeAutopsy, catSummary, regSummary, summarizeForward, compare, RULES } from '../../forward.mjs';
import { buildReport } from '../../validate.mjs';
const rows = [];
const check = (name, ok, msg) => { rows.push(ok); console.log(`${ok ? '✓' : '✗'} ${name} — ${msg}`); };
for (const [sr, tg, sk, ku, want] of [[0.7, 0.5, 0, 3, 86], [0.15, 0, -0.5, 5, 133], [0.08, 0, 0.3, 4, 416], [0.5, 0.2, 0, 3, 35]]) {
  const n = minTRL(sr, tg, 0.05, sk, ku), pa = psr(sr, n, tg, sk, ku), pb = psr(sr, n - 1, tg, sk, ku);
  check(`minTRL(${sr}, ${tg}, skew ${sk}, kurt ${ku})`, n === want && pa >= 0.95 && pb < 0.95, `n* = ${n} (want ${want}), PSR ${pa.toFixed(4)} / ${pb.toFixed(4)}`);
}
check('minTRL below target', minTRL(0.3, 0.5) === Infinity, String(minTRL(0.3, 0.5)));

// CPCV / PBO on synthetic grids: a real edge peaking mid-grid → low PBO, positive paths; pure noise → PBO ≈ 0.5; no extra trials
function synth(seed, edge) {
  let x = seed >>> 0 || 1; const R = () => { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; return x / 4294967296; };
  const gauss = () => Math.sqrt(-2 * Math.log(R() + 1e-12)) * Math.cos(2 * Math.PI * R());
  const d0 = 19000, days = []; for (let d = d0; days.length < 756; d++) if ((d + 4) % 7 < 5) days.push(d);
  const axes = [{ key: 'p', label: 'p', values: [1, 2, 3, 4, 5, 6, 7, 8, 9], numeric: true }];
  const cells = axes[0].values.map((v, i) => {
    const mu = edge ? 0.2 * Math.exp(-((i - 4) ** 2) / 6) : 0, trades = [];
    for (const d of days) if (R() < 0.6) { const pr = mu + gauss(); trades.push({ et: d * 86400 + 3600, xt: d * 86400 + 7200, size: 1, ep: 100, xp: 100 + pr, profit: pr }); }
    return { inputs: { p: v }, trades };
  });
  return buildReport({ axes, cells, bars: { from: days[0] * 86400, to: (days[days.length - 1] + 1) * 86400, days, ann: 252, capital: 1000, count: 756 * 24 }, costs: { spread: 0.01 }, trialsBefore: 5, minTrades: 10 });
}
{
  const e = synth(11, true), C = e.cpcv;
  check('CPCV: real edge → PBO < 0.3, median path > 0', C && C.splits === 15 && C.paths.length === 5 && C.pbo < 0.3 && C.pathMedian > 0, C ? `splits ${C.validSplits}/${C.splits}, paths ${C.paths.length}, median ${C.pathMedian.toFixed(2)}, PBO ${(C.pbo * 100).toFixed(0)}%, PBO best cell ${(C.pboBest * 100).toFixed(0)}%` : 'no cpcv');
  const pb = [], gate = [];
  for (let s = 1; s <= 30; s++) { const r = synth(1000 + s, false); if (r.cpcv && Number.isFinite(r.cpcv.pbo)) pb.push(r.cpcv.pbo); }
  const m = pb.reduce((a, b) => a + b, 0) / pb.length;
  check('CPCV: noise → mean PBO ≈ 0.5 ± 0.15', pb.length >= 20 && Math.abs(m - 0.5) <= 0.15, `${pb.length} noise grids with a region, mean PBO ${(m * 100).toFixed(0)}%`);
  check('CPCV adds no trials', e.trials === 9 + 5, `trials ${e.trials} = 9 cells + 5 earlier`);
  const g = (e.gates || []).find(x => x.id === 'cpcv');
  check('CPCV gate present and passes on the edge', g && g.status === 'pass', g ? `${g.status}: ${g.value}` : 'no gate');
}
// ── forward post-mortem: MFE / MAE in ATR at entry, categories, regimes ──
{
  const bars = Array.from({ length: 60 }, (_, i) => ({ openTime: i * 3600e3, open: 100, high: 101, low: 99, close: 100 })); // ATR = 2
  bars[30].high = 104; bars[40].low = 95; // a 2-ATR swing up at bar 30, a 2.5-ATR dip at bar 40
  const A = atrAt(bars), H = 3600;
  const tr = (e, x, ep, xp, size, net) => ({ et: e * H, xt: x * H, ep, xp, size, net });
  const fast = tradeAutopsy(tr(20, 25, 100.8, 98.5, 1, -2.3), bars, A), give = tradeAutopsy(tr(28, 41, 100, 97, 1, -3), bars, A),
    keep = tradeAutopsy(tr(29, 31, 100, 103, 1, 3), bars, A), half = tradeAutopsy(tr(29, 33, 100, 101.2, 1, 1.2), bars, A), zero = tradeAutopsy(tr(50, 55, 100, 100.1, 1, -0.05), bars, A), sh = tradeAutopsy(tr(38, 42, 100, 97, -1, 3), bars, A);
  check('post-mortem: against us at once / was ≥ 1 ATR up then lost / took most of the move / gave back / scratch / a short', fast.cat === 'loss_fast' && give.cat === 'loss_giveback' && give.mfe === 2 && keep.cat === 'win_kept' && half.cat === 'win_giveback' && zero.cat === 'scratch' && sh.cat === 'win_kept' && sh.mfe > 2,
    [fast, give, keep, half, zero, sh].map(x => `${x.cat} ${x.mfe}/${x.mae}`).join(', '));
  const J = [{ cat: 'loss_fast', net: -2, reg: { trend: 'флэт', sess: 'Азия' } }, { cat: 'loss_fast', net: -1, reg: { trend: 'флэт', sess: 'США' } }, { cat: 'win_kept', net: 4, reg: { trend: 'тренд', sess: 'США' } }, { cat: 'scratch', net: 0, reg: { trend: 'тренд', sess: 'США' } }];
  const cs = catSummary(J), rg = regSummary(J);
  check('post-mortem summary: shares and nets per category, results per regime', cs.find(c => c.k === 'loss_fast').share === 0.5 && cs.find(c => c.k === 'loss_fast').net === -3 && rg.trend['флэт'].net === -3 && rg.sess['США'].n === 3 && rg.sess['США'].w === 1, JSON.stringify(rg.sess));
  const test = { id: 'f1', name: 'x', symbol: 'XAUUSD', interval: '1h', state: 'running', startBar: 0, base: { n: 50, win: 0.5, avg: 1, dd95: 10, cats: [{ k: 'loss_fast', share: 0.2, n: 10 }] }, journal: J.map((j, i) => ({ ...j, xt: i + 1, et: i })) };
  check('Panda\'s forward summary has the post-mortem with backtest shares', /post-mortem .*loss_fast 2 \(50% vs 20%\) net -3/.test(summarizeForward(test, compare(test.base, test.journal, 0, 10, RULES))), (summarizeForward(test, compare(test.base, test.journal, 0, 10, RULES)).match(/post-mortem[^\n]*/) || [''])[0]);
}
console.log(`\n${rows.filter(Boolean).length}/${rows.length} passed`);
process.exitCode = rows.every(Boolean) ? 0 : 1;
