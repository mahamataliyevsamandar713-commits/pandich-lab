// Pandich Lab — paper forward test: a strategy() with frozen parameters runs on every new closed bar; each fill is written to
// a journal the moment it appears (as a trader would have seen it) and compared with what the backtest promised.
// Pure statistics here; the server does data, runs and storage.
import { monteCarlo, normInv, normCdf } from './validate.mjs';

const fin = Number.isFinite;
const mean = a => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : NaN);
const sd = a => { if (a.length < 2) return NaN; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const pct = (a, q) => { const b = a.filter(fin).sort((x, y) => x - y); return b.length ? b[Math.min(b.length - 1, Math.floor(q * b.length))] : NaN; };

// stop / warning rules — frozen into the test when it starts (written BEFORE the first paper trade)
export const RULES = { minTrades: 20, warnZ: 1.96, critZ: 2.58, warnP: 0.05, critP: 0.01, ddWarn: 0.7, streakWarn: 1, streakCrit: 1.5 };

function lossStreak(nets) { let cur = 0, mx = 0; for (const x of nets) { cur = x < 0 ? cur + 1 : 0; mx = Math.max(mx, cur); } return { max: mx, cur }; }
function streak95(nets, runs = 2000) {
  if (nets.length < 5) return NaN;
  let s = 7; const R = () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
  const out = [];
  for (let r = 0; r < runs; r++) { const a = [...nets]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(R() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } out.push(lossStreak(a).max); }
  return pct(out, 0.95);
}
// Poisson tail probabilities for a count n with expectation lam
function poisson(n, lam) {
  if (!(lam > 0)) return { low: 1, high: 1 };
  let p = Math.exp(-lam), cdf = 0;
  for (let k = 0; k <= n; k++) { if (k > 0) p *= lam / k; cdf += p; }
  const pn = p; // P(X = n)
  return { low: Math.min(1, cdf), high: Math.min(1, 1 - cdf + pn) };
}

// Minimum track record length (Bailey & López de Prado 2012, eq. 11; same as purgedcv.min_track_record_length):
// observations needed so that PSR(target) >= 1 - alpha. sr = per-observation Sharpe, kurt = raw kurtosis (normal = 3).
export function minTRL(sr, target = 0, alpha = 0.05, skew = 0, kurt = 3) {
  if (![sr, target, alpha, skew, kurt].every(fin) || !(alpha > 0 && alpha < 1)) return NaN;
  if (sr <= target) return Infinity;
  const z = normInv(1 - alpha); if (z <= 0) return 2;
  const den = 1 - skew * sr + (kurt - 1) / 4 * sr * sr; if (!(den > 0)) return NaN;
  return 1 + Math.ceil((z * Math.sqrt(den) / (sr - target)) ** 2);
}
// probabilistic Sharpe ratio for n observations (the inverse of minTRL)
export function psr(sr, n, target = 0, skew = 0, kurt = 3) {
  const den = 1 - skew * sr + (kurt - 1) / 4 * sr * sr; if (!(den > 0) || n < 2) return NaN;
  return normCdf((sr - target) * Math.sqrt(n - 1) / Math.sqrt(den));
}
const moments = a => { const n = a.length, m = mean(a), s = sd(a); if (n < 3 || !(s > 0)) return { skew: 0, kurt: 3 };
  let m3 = 0, m4 = 0; for (const x of a) { const d = (x - m) / s; m3 += d ** 3; m4 += d ** 4; } return { skew: m3 / n, kurt: m4 / n }; };

// baseline from backtest trades that already carry .net (after costs); times in unix seconds
export function baseline(trades, from, to, capital) {
  const tr = trades.filter(t => t.xt).sort((a, b) => a.xt - b.xt), nets = tr.map(t => t.net);
  const days = Math.max(1, (to - from) / 86400);
  let eq = 0, pk = 0, dd = 0; for (const x of nets) { eq += x; pk = Math.max(pk, eq); dd = Math.max(dd, pk - eq); }
  const gp = nets.filter(x => x > 0).reduce((s, x) => s + x, 0), gl = -nets.filter(x => x < 0).reduce((s, x) => s + x, 0);
  const mc = monteCarlo(nets, capital);
  // how many forward trades prove an edge like the backtest's (per-trade Sharpe > 0 at 95%)
  const srT = sd(nets) > 0 ? mean(nets) / sd(nets) : NaN, mo = moments(nets), trl = minTRL(srT, 0, 0.05, mo.skew, mo.kurt);
  return { srTrade: srT, minTRL: trl, skew: mo.skew, kurt: mo.kurt, n: tr.length, days, perDay: tr.length / days, win: tr.length ? nets.filter(x => x > 0).length / tr.length : NaN, avg: mean(nets), sdNet: sd(nets),
    net: eq, pf: gl > 0 ? gp / gl : (gp > 0 ? Infinity : NaN), dd, dd95: mc ? mc.dd95 : NaN, dd50: mc ? mc.dd50 : NaN, streak95: streak95(nets), capital, from, to };
}

// forward journal → checks against the baseline
export function compare(base, journal, fwdFrom, fwdTo, rules = RULES) {
  const closed = journal.filter(t => t.xt && !t.vanished).sort((a, b) => a.xt - b.xt), nets = closed.map(t => t.net);
  const n = closed.length, days = Math.max(0, (fwdTo - fwdFrom) / 86400);
  let eq = 0, pk = 0, dd = 0; const curve = []; for (const t of closed) { eq += t.net; pk = Math.max(pk, eq); dd = Math.max(dd, pk - eq); curve.push({ t: t.xt, eq }); }
  const win = n ? nets.filter(x => x > 0).length / n : NaN, avg = mean(nets), st = lossStreak(nets);
  const gp = nets.filter(x => x > 0).reduce((s, x) => s + x, 0), gl = -nets.filter(x => x < 0).reduce((s, x) => s + x, 0);
  const checks = [];
  const add = (key, label, bt, fw, status, note) => checks.push({ key, label, bt, fw, status, note });
  // 1. trade frequency (Poisson)
  const expN = base.perDay * days, entries = journal.filter(t => !t.vanished).length;
  if (days >= 3 && expN >= 3) {
    const p = poisson(entries, expN), pl = Math.min(p.low, p.high);
    add('freq', 'Сделок за период', +expN.toFixed(1), entries, pl < rules.critP ? 'crit' : pl < rules.warnP ? 'warn' : 'ok', p.low < p.high ? 'реже, чем в бэктесте' : 'чаще, чем в бэктесте');
  } else add('freq', 'Сделок за период', fin(expN) ? +expN.toFixed(1) : null, entries, 'na', 'мало времени для сравнения');
  // 2. win rate (binomial z, only "worse" matters)
  if (n >= 10 && base.win > 0 && base.win < 1) {
    const z = (win * n - n * base.win) / Math.sqrt(n * base.win * (1 - base.win));
    add('win', 'Доля прибыльных', base.win, win, z < -rules.critZ ? 'crit' : z < -rules.warnZ ? 'warn' : 'ok', `z = ${z.toFixed(2)}`);
  } else add('win', 'Доля прибыльных', base.win, fin(win) ? win : null, 'na', `нужно ≥ 10 закрытых сделок (сейчас ${n})`);
  // 3. mean net per trade (t-test against the backtest mean with the backtest spread)
  if (n >= 10 && base.sdNet > 0) {
    const t = (avg - base.avg) / (base.sdNet / Math.sqrt(n));
    add('avg', 'Средний результат сделки', base.avg, avg, t < -rules.critZ ? 'crit' : t < -rules.warnZ ? 'warn' : 'ok', `t = ${t.toFixed(2)}`);
  } else add('avg', 'Средний результат сделки', base.avg, fin(avg) ? avg : null, 'na', `нужно ≥ 10 закрытых сделок (сейчас ${n})`);
  // 4. drawdown vs Monte Carlo of the backtest
  if (fin(base.dd95) && base.dd95 > 0) add('dd', 'Просадка', base.dd95, dd, dd > base.dd95 ? 'crit' : dd > rules.ddWarn * base.dd95 ? 'warn' : 'ok', 'бэктест: 95-й перцентиль Монте-Карло');
  // 5. losing streak
  if (fin(base.streak95) && base.streak95 > 0) add('streak', 'Серия убытков подряд', base.streak95, st.max, st.max > rules.streakCrit * base.streak95 ? 'crit' : st.max > rules.streakWarn * base.streak95 ? 'warn' : 'ok', st.cur ? `сейчас подряд: ${st.cur}` : 'бэктест: 95-й перцентиль');
  // 6. track record length: enough trades to prove an edge like the backtest's?
  if (fin(base.minTRL)) add('trl', 'Сделок для вывода о перевесе (95%)', base.minTRL, n, 'na', n >= base.minTRL ? 'достаточно, если перевес как в бэктесте' : `нужно ещё ${base.minTRL - n}`);
  else if (base.minTRL === Infinity) add('trl', 'Сделок для вывода о перевесе (95%)', '∞', n, 'na', 'в бэктесте средняя сделка ≤ 0 — перевес доказать нельзя');
  // 7. trades that appeared after the fact or vanished — the strategy repaints live
  const late = journal.filter(t => t.late).length, gone = journal.filter(t => t.vanished).length;
  add('repaint', 'Сделки задним числом / исчезнувшие', 0, late + gone, late + gone ? 'crit' : 'ok', late + gone ? `задним числом: ${late}, исчезли: ${gone}` : 'всё, что появлялось, осталось на месте');
  const crit = checks.filter(c => c.status === 'crit'), warn = checks.filter(c => c.status === 'warn');
  const verdict = crit.length ? { code: 'crit', title: 'КРИТИЧНО', text: 'Форвард заметно хуже бэктеста (пункты с ✕ ниже). По правилам, заданным до старта, — остановить и разобраться.', items: crit.map(c => c.key) }
    : warn.length ? { code: 'warn', title: 'ПРЕДУПРЕЖДЕНИЕ', text: 'Есть отклонения от бэктеста (пункты с ! ниже). Продолжать наблюдение, решений не принимать.', items: warn.map(c => c.key) }
    : n < rules.minTrades ? { code: 'early', title: 'РАНО СУДИТЬ', text: `Закрыто ${n} из ${rules.minTrades} сделок до первой контрольной точки. Пока отклонений, выходящих за правила, нет.` }
    : { code: 'ok', title: 'ДЕРЖИТСЯ', text: `${n} сделок без отклонений за пределы правил. ${fin(base.minTRL) ? (n >= base.minTRL ? `Сделок уже не меньше, чем нужно для вывода о перевесе (${base.minTRL}), если он как в бэктесте.` : `Для вывода о перевесе нужно около ${base.minTRL} сделок — пока это не доказательство, но и не повод его отвергать.`) : 'Это ещё не доказательство перевеса, но и не повод его отвергать.'}` };
  return { n, entries, open: journal.filter(t => !t.xt && !t.vanished).length, days, net: eq, win, avg, pf: gl > 0 ? gp / gl : (gp > 0 ? Infinity : NaN), dd, streak: st, curve, checks, verdict, gaps: journal.filter(t => t.gap).length };
}

export function summarizeForward(test, cmp) {
  const f = (x, d = 2) => (fin(x) ? (+x).toFixed(d) : '—');
  const L = [`FORWARD ${test.id} "${test.name}" ${test.symbol} ${test.interval} (${test.state}) since ${new Date(test.startBar * 1000).toISOString().slice(0, 16)}: ${cmp.verdict.title} — ${cmp.verdict.text}`];
  L.push(`closed ${cmp.n}, open ${cmp.open}, net ${f(cmp.net)}, win ${f(cmp.win * 100, 0)}%, PF ${f(cmp.pf)}, max DD ${f(cmp.dd)}; backtest: ${test.base.n} trades, win ${f(test.base.win * 100, 0)}%, avg ${f(test.base.avg)}, DD95 ${f(test.base.dd95)}${test.base.minTRL !== undefined ? `; minimum track record (95%, per-trade Sharpe ${f(test.base.srTrade, 3)}): ${fin(test.base.minTRL) ? test.base.minTRL : 'never (no edge in backtest)'} trades` : ''}`);
  const cs = catSummary(test.journal.filter(j => j.xt && !j.vanished));
  if (cs) L.push(`post-mortem (forward vs backtest share): ${cs.filter(c => c.n || (test.base.cats || []).find(b => b.k === c.k && b.n)).map(c => { const b = (test.base.cats || []).find(x => x.k === c.k); return `${c.k} ${c.n} (${f(c.share * 100, 0)}%${b ? ` vs ${f(b.share * 100, 0)}%` : ''}) net ${f(c.net)}`; }).join('; ')}`);
  for (const c of cmp.checks) L.push(`  [${c.status}] ${c.label}: backtest ${typeof c.bt === 'number' ? f(c.bt, 3) : c.bt ?? '—'} vs forward ${typeof c.fw === 'number' ? f(c.fw, 3) : c.fw ?? '—'} (${c.note})`);
  return L.join('\n');
}

// ── trade post-mortem by rules (no AI): how each closed trade went, in ATR at entry ──
// MFE / MAE = best / worst excursion between entry and exit; ATR(14) of the bar before entry.
export const CATS = [
  ['loss_fast', 'Убыток: сразу против нас', 'в плюс не выходила (< 0,3 ATR) — вопрос ко входу'],
  ['loss_mid', 'Убыток после колебаний', 'была в плюсе 0,3–1 ATR'],
  ['loss_giveback', 'Убыток: была в плюсе ≥ 1 ATR', 'прибыль была и ушла — вопрос к выходу / сопровождению'],
  ['scratch', '≈ ноль', 'выход у цены входа (< 0,15 ATR): безубыток, издержки'],
  ['win_giveback', 'Прибыль, но отдали больше половины хода', 'взяли < 50% лучшего хода — выход поздний'],
  ['win_kept', 'Прибыль: взяли ≥ половины хода', ''],
];
export function atrAt(bars) {
  const t = [], a = []; let x = null;
  for (let i = 0; i < bars.length; i++) {
    const b = bars[i], tr = i ? Math.max(b.high - b.low, Math.abs(b.high - bars[i - 1].close), Math.abs(b.low - bars[i - 1].close)) : b.high - b.low;
    x = x === null ? tr : (x * 13 + tr) / 14; t.push(Math.floor(b.openTime / 1000)); a.push(i >= 14 ? x : null);
  }
  const idx = et => { let lo = 0, hi = t.length - 1, k = -1; while (lo <= hi) { const m = (lo + hi) >> 1; if (t[m] <= et) { k = m; lo = m + 1; } else hi = m - 1; } return k; };
  return { atr: et => { const k = idx(et); return k > 0 ? a[k - 1] : null; }, idx, t };
}
// one trade: { et, xt, ep, xp, size, net } → { mfe, mae, cat } (ATR units); null when the bars do not cover it
export function tradeAutopsy(tr, bars, A = atrAt(bars)) {
  const atr = A.atr(tr.et); if (!(atr > 0) || !tr.xt) return null;
  const i0 = A.idx(tr.et), i1 = A.idx(tr.xt); if (i0 < 0 || i1 < i0) return null;
  const dir = tr.size > 0 ? 1 : -1; let hi = -Infinity, lo = Infinity;
  for (let i = i0; i <= i1; i++) { hi = Math.max(hi, bars[i].high); lo = Math.min(lo, bars[i].low); }
  const mfe = Math.max(0, (dir > 0 ? hi - tr.ep : tr.ep - lo) / atr), mae = Math.max(0, (dir > 0 ? tr.ep - lo : hi - tr.ep) / atr), got = (tr.xp - tr.ep) * dir / atr;
  const cat = Math.abs(got) < 0.15 ? 'scratch' : tr.net < 0 ? (mfe < 0.3 ? 'loss_fast' : mfe >= 1 ? 'loss_giveback' : 'loss_mid') : (mfe > 0 && got >= 0.5 * mfe ? 'win_kept' : 'win_giveback');
  return { mfe: +mfe.toFixed(2), mae: +mae.toFixed(2), got: +got.toFixed(2), cat };
}
// shares of each category in a set of trades that carry .cat (and .net)
export function catSummary(trades) {
  const c = trades.filter(t => t.cat), n = c.length; if (!n) return null;
  return CATS.map(([k, label, note]) => { const g = c.filter(t => t.cat === k); return { k, label, note, n: g.length, share: g.length / n, net: g.reduce((s, t) => s + (t.net || 0), 0) }; });
}
// results by the regime stored on each trade (.reg = { trend, vol, sess })
export function regSummary(trades) {
  const out = {};
  for (const t of trades) for (const [d, v] of Object.entries(t.reg || {})) { if (!v) continue; const o = ((out[d] ||= {})[v] ||= { n: 0, net: 0, w: 0 }); o.n++; o.net += t.net || 0; if ((t.net || 0) > 0) o.w++; }
  return out;
}
