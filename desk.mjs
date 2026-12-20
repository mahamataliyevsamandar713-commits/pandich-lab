// Pandich Lab — «Деск»: pure logic of the trading desk (no I/O, no clock unless passed in).
// A desk = one Pine strategy() on several markets. On every new closed bar of a market the pipeline runs:
//   Сканер (new entries/exits of the strategy on the bar that just closed) → Аналитик (market regime vs the backtest)
//   → Календарь (pause around important news) → Новостник (headline mood, info only unless the filter is on)
//   → Риск-менеджер (limits) → Казначей (position size from % risk) → Шеф (decision) → Исполнитель (signal / paper / MT5 demo).
// Trading decisions are made by the rules of the strategy only. Claude is used for writing strategies and for the headline mood.

export const AGENTS = ['news', 'calendar', 'scanner', 'analyst', 'risk', 'treasurer', 'executor', 'chief'];
export const AGENT_NAMES = { news: 'Новостник', calendar: 'Календарь', scanner: 'Сканер', analyst: 'Аналитик', risk: 'Риск-менеджер', treasurer: 'Казначей', executor: 'Исполнитель', chief: 'Шеф' };
export const MODES = ['signals', 'paper', 'mt5demo'];
export const MAX_MARKETS = 8;

export const DEFAULTS = {
  mode: 'paper',
  risk: {
    riskPct: 1,          // % of equity lost if the stop is hit
    maxOpen: 3,          // open positions on the whole desk
    maxPerSymbol: 1,     // open positions per symbol
    dailyLossPct: 3,     // the desk stops opening trades for the rest of the UTC day after this loss (% of equity at day start)
    maxTradesDay: 10,    // entries per UTC day
    maxSpreadX: 3,       // skip when the spread now is wider than this × the usual spread (MT5 only; 0 = off)
    slMode: 'strategy',  // 'strategy' (strategy.exit stop / plot "SL", else ATR) | 'atr' | 'pct'
    slAtr: 1.5, slPct: 0.5,
    tpMode: 'strategy',  // 'strategy' (strategy.exit limit / plot "TP", else none) | 'r' | 'none'
    tpR: 2,
    followExits: true,   // close when the strategy itself exits (market exits, reversals)
    allowMinLot: false,  // if the minimum lot risks more than riskPct: false = skip, true = trade the minimum lot
    sessionFrom: '', sessionTo: '', // optional UTC window "07:00"–"21:00" for new entries
  },
  analyst: { minPf: 0 },  // 0 = info only; e.g. 1.0 = skip setups in regimes where the backtest lost money
  news: {
    calendar: true, impact: ['High'], before: 30, after: 30, // minutes around an event of the symbol's currencies
    headlines: true, moodEvery: 30, moodFilter: false, moodBlock: 0.6, // filter: skip a long when mood ≤ −0.6 (short when ≥ +0.6)
    feeds: ['https://www.fxstreet.com/rss/news', 'https://cointelegraph.com/rss'],
  },
  telegram: true,
  account: { start: 10000, currency: 'USD' },
  magic: 0, // MT5 demo: set from the desk id when 0
};

const num = (x, d, lo = -Infinity, hi = Infinity) => { const v = Number(x); return Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d; };
const bool = (x, d) => (x === undefined || x === null ? d : !!x);
const hhmm = x => (/^([01]\d|2[0-3]):[0-5]\d$/.test(String(x || '')) ? String(x) : '');

// user settings → a clean config (unknown keys dropped, numbers clamped)
export function normConfig(spec = {}) {
  const r = { ...DEFAULTS.risk, ...(spec.risk || {}) }, a = { ...DEFAULTS.analyst, ...(spec.analyst || {}) }, n = { ...DEFAULTS.news, ...(spec.news || {}) };
  const markets = [];
  for (const m of Array.isArray(spec.markets) ? spec.markets : []) {
    const symbol = String(m && m.symbol || '').trim().toUpperCase(), interval = String(m && m.interval || '').trim();
    if (symbol && interval && !markets.some(x => x.symbol === symbol && x.interval === interval)) markets.push({ symbol, interval });
  }
  return {
    mode: MODES.includes(spec.mode) ? spec.mode : DEFAULTS.mode,
    markets: markets.slice(0, MAX_MARKETS),
    risk: {
      riskPct: num(r.riskPct, 1, 0.01, 10), maxOpen: Math.round(num(r.maxOpen, 3, 1, 20)), maxPerSymbol: Math.round(num(r.maxPerSymbol, 1, 1, 5)),
      dailyLossPct: num(r.dailyLossPct, 3, 0, 50), maxTradesDay: Math.round(num(r.maxTradesDay, 10, 1, 200)), maxSpreadX: num(r.maxSpreadX, 3, 0, 50),
      slMode: ['strategy', 'atr', 'pct'].includes(r.slMode) ? r.slMode : 'strategy', slAtr: num(r.slAtr, 1.5, 0.1, 20), slPct: num(r.slPct, 0.5, 0.01, 20),
      tpMode: ['strategy', 'r', 'none'].includes(r.tpMode) ? r.tpMode : 'strategy', tpR: num(r.tpR, 2, 0.1, 20),
      followExits: bool(r.followExits, true), allowMinLot: bool(r.allowMinLot, false), sessionFrom: hhmm(r.sessionFrom), sessionTo: hhmm(r.sessionTo),
    },
    analyst: { minPf: num(a.minPf, 0, 0, 100) },
    news: {
      calendar: bool(n.calendar, true), impact: (Array.isArray(n.impact) ? n.impact : ['High']).filter(x => ['High', 'Medium', 'Low'].includes(x)),
      before: Math.round(num(n.before, 30, 0, 240)), after: Math.round(num(n.after, 30, 0, 240)),
      headlines: bool(n.headlines, true), moodEvery: Math.round(num(n.moodEvery, 30, 10, 720)), moodFilter: bool(n.moodFilter, false), moodBlock: num(n.moodBlock, 0.6, 0.1, 1),
      feeds: (Array.isArray(n.feeds) ? n.feeds : DEFAULTS.news.feeds).map(String).filter(u => /^https:\/\/[^\s]+$/.test(u)).slice(0, 8),
    },
    telegram: bool(spec.telegram, true),
    account: { start: num(spec.account && spec.account.start, 10000, 10, 1e9), currency: 'USD' },
  };
}

// ───────── markets / currencies ─────────
const FX = ['USD', 'EUR', 'GBP', 'JPY', 'AUD', 'NZD', 'CAD', 'CHF', 'CNY', 'SEK', 'NOK', 'MXN', 'ZAR', 'TRY', 'SGD', 'HKD', 'PLN'];
const INDEX_CCY = [[/^(NAS|USTEC|US100|NDX|US30|DJ|DOW|US500|SPX|SP500|USOIL|WTI|OIL|XTI|BRENT|UKOIL|XBR)/, ['USD']], [/^(GER|DE40|DAX|EU50|STOXX|FRA40|ESP35)/, ['EUR']], [/^(UK100|FTSE)/, ['GBP']], [/^(JP225|JPN|NIKKEI)/, ['JPY']], [/^(AUS200|ASX)/, ['AUD']], [/^(HK50|HSI)/, ['HKD', 'CNY']]];
// a clean name without the broker's suffix: XAUUSDm → XAUUSD, EURUSD.raw → EURUSD, BTCUSDT stays
export function baseName(symbol) {
  const s = String(symbol || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const m = /^([A-Z]{6})(M|R|C|E|PRO|ECN|RAW|MICRO|MINI|GB|Z|I|X)?$/.exec(s);
  if (m && (FX.includes(m[1].slice(0, 3)) || FX.includes(m[1].slice(3)) || /^X(AU|AG|PT|PD)/.test(m[1]))) return m[1];
  return s;
}
// currencies whose news move the symbol (calendar "country" codes)
export function currenciesOf(symbol) {
  const s = baseName(symbol);
  if (/^X(AU|AG|PT|PD)/.test(s)) return ['USD'];
  if (/USDT$|USDC$|BUSD$|^BTC|^ETH|^SOL|^XRP|^BNB|^DOGE|^ADA|^LTC/.test(s)) return ['USD'];
  for (const [re, c] of INDEX_CCY) if (re.test(s)) return c;
  if (s.length === 6 && FX.includes(s.slice(0, 3)) && FX.includes(s.slice(3))) return [s.slice(0, 3), s.slice(3)];
  return ['USD'];
}
// short asset key for the headline mood: XAUUSDm → XAUUSD, BTCUSDT → BTC
export function assetKey(symbol) {
  const s = baseName(symbol);
  const c = /^(BTC|ETH|SOL|XRP|BNB|DOGE|ADA|LTC)/.exec(s);
  return c ? c[1] : s;
}

// ───────── time ─────────
export const dayKey = tSec => new Date(tSec * 1000).toISOString().slice(0, 10);
export function inSession(tSec, from, to) {
  if (!from || !to) return true;
  const d = new Date(tSec * 1000), m = d.getUTCHours() * 60 + d.getUTCMinutes();
  const [fh, fm] = from.split(':').map(Number), [th, tm] = to.split(':').map(Number), a = fh * 60 + fm, b = th * 60 + tm;
  return a <= b ? m >= a && m < b : m >= a || m < b; // window across midnight
}

// ───────── scanner ─────────
// The forming bar is replaced by a flat "stub" at its open: a market order placed by the strategy on the bar that just closed
// fills at the stub's open (next bar open, as in the backtest), but nothing the stub could "see" inside the bar leaks in.
export function stubBar(lastClosed, tfMs, open) {
  const t = lastClosed.openTime + tfMs, o = Number.isFinite(open) ? open : lastClosed.close;
  return { openTime: t, closeTime: t + tfMs - 1, open: o, high: o, low: o, close: o, volume: 0, stub: true };
}
export const trKey = t => `${t.entry_time}|${t.entry_id || ''}|${t.size > 0 ? 'L' : 'S'}`;
// what the strategy did at the stub's open: new entries and exits of earlier trades
export function stubActions(strategy, stubT) {
  const all = [...(strategy.closedtrades || []), ...(strategy.opentrades || [])];
  const entries = all.filter(t => t.entry_time === stubT).map(t => ({ key: trKey(t), side: t.size > 0 ? 'long' : 'short', entryId: t.entry_id || '', price: t.entry_price }));
  const exits = all.filter(t => t.exit_time === stubT && t.entry_time < stubT).map(t => ({ key: trKey(t), price: t.exit_price, exitId: t.exit_id || '' }));
  return { entries, exits };
}
// entries the strategy made after `after` (unix sec) on closed bars — seen too late (app was closed): logged, never traded
export function missedEntries(strategy, after, stubT) {
  return [...(strategy.closedtrades || []), ...(strategy.opentrades || [])].filter(t => t.entry_time > after && t.entry_time < stubT).map(t => ({ key: trKey(t), t: t.entry_time, side: t.size > 0 ? 'long' : 'short' }));
}
// exits of trades the desk mirrors, on closed bars since `after` (stop/limit inside a bar): paper mode copies the strategy's own exit
export function exitsSince(strategy, keys, after) {
  const set = new Set(keys);
  return (strategy.closedtrades || []).filter(t => t.exit_time && t.exit_time > after && set.has(trKey(t))).map(t => ({ key: trKey(t), t: t.exit_time, price: t.exit_price, exitId: t.exit_id || '' }));
}

// stop / target of the strategy for one entry: pending exit orders (strategy.exit stop/limit or loss/profit ticks),
// else the last value of a plot titled SL / TP (or desk_sl / desk_tp) on the signal bar
export function strategyBracket({ pending = [], series = [], entryId, side, fill, mintick, signalT }) {
  const dir = side === 'long' ? 1 : -1;
  let sl = null, tp = null;
  for (const o of pending) {
    if (o.category !== 'exit' || (o.from_entry && entryId && o.from_entry !== entryId)) continue;
    if (Number.isFinite(o.stop)) sl = o.stop; else if (Number.isFinite(o.loss) && mintick > 0) sl = fill - dir * o.loss * mintick;
    if (Number.isFinite(o.limit)) tp = o.limit; else if (Number.isFinite(o.profit) && mintick > 0) tp = fill + dir * o.profit * mintick;
  }
  const at = (titles) => {
    const s = series.find(x => titles.includes(String(x.title || '').toLowerCase()));
    if (!s) return null;
    const p = s.data.filter(d => d.t <= signalT && d.v !== null && Number.isFinite(d.v)).pop();
    return p && p.t === signalT ? p.v : null;
  };
  if (sl === null) sl = at(['desk_sl', 'sl', 'stop', 'stop loss']);
  if (tp === null) tp = at(['desk_tp', 'tp', 'target', 'take profit']);
  // a level on the wrong side of the fill is not a stop/target
  if (sl !== null && (sl - fill) * dir >= 0) sl = null;
  if (tp !== null && (tp - fill) * dir <= 0) tp = null;
  return { sl, tp };
}
// the desk's own stop / target when the strategy has none (or the user chose ATR / %)
export function resolveBracket({ risk, side, fill, atr, strat }) {
  const dir = side === 'long' ? 1 : -1;
  let sl = null, slFrom = '', tp = null, tpFrom = '';
  if (risk.slMode === 'strategy' && strat && strat.sl !== null) { sl = strat.sl; slFrom = 'стратегия'; }
  else if (risk.slMode === 'pct') { sl = fill * (1 - dir * risk.slPct / 100); slFrom = `${risk.slPct}%`; }
  else if (Number.isFinite(atr) && atr > 0) { sl = fill - dir * risk.slAtr * atr; slFrom = `${risk.slAtr} ATR`; }
  if (sl === null) return { sl: null, tp: null, slFrom: '', tpFrom: '', error: 'нет стопа: у стратегии нет стопа, а ATR ещё не посчитан' };
  const R = Math.abs(fill - sl);
  if (risk.tpMode === 'strategy' && strat && strat.tp !== null) { tp = strat.tp; tpFrom = 'стратегия'; }
  else if (risk.tpMode === 'r' || (risk.tpMode === 'strategy' && risk.slMode !== 'strategy')) { tp = fill + dir * risk.tpR * R; tpFrom = `${risk.tpR}R`; }
  return { sl, tp, slFrom, tpFrom, R };
}
export function atrLast(bars, len = 14) {
  if (!bars || bars.length < len + 1) return NaN;
  let a = null;
  for (let i = 1; i < bars.length; i++) { const b = bars[i], p = bars[i - 1]; const tr = Math.max(b.high - b.low, Math.abs(b.high - p.close), Math.abs(b.low - p.close)); a = a === null ? tr : (a * (len - 1) + tr) / len; }
  return a;
}

// ───────── analyst ─────────
const DIM_RU = { trend: 'тренд/флэт', vol: 'волатильность', sess: 'сессия' };
export const ANALYST_MIN_BASE = 30; // fewer backtest trades than this → no rating at all (a PF per regime on a handful of trades is noise)
export function analystScore(regime, base, minN = 15, baseN = Infinity) {
  if (!regime || !base) return { score: null, label: 'нет данных', text: 'режим рынка не определён' };
  if (baseN < ANALYST_MIN_BASE) return { score: null, label: 'мало данных', text: `${Object.values(regime).filter(Boolean).join(' · ')}. В бэктесте всего ${baseN} сделок — оценки режима не даю (нужно от ${ANALYST_MIN_BASE})`, regime };
  const parts = [], used = [];
  for (const dim of ['trend', 'vol', 'sess']) {
    const k = regime[dim]; if (!k) continue;
    const c = base[dim] && base[dim][k];
    if (!c || c.n < minN) { parts.push(`${k}: мало сделок (${c ? c.n : 0})`); continue; }
    const pf = c.pf === 'inf' ? 5 : c.pf === null ? 0 : c.pf;
    used.push({ pf, n: c.n }); parts.push(`${k}: PF ${c.pf ?? '—'} на ${c.n} сд.`);
  }
  const lbl = Object.values(regime).filter(Boolean).join(' · ');
  if (!used.length) return { score: null, label: 'мало данных', text: `${lbl}. В бэктесте ${parts.join(', ')}`, regime };
  const score = +(used.reduce((s, u) => s + u.pf * u.n, 0) / used.reduce((s, u) => s + u.n, 0)).toFixed(2);
  const label = score >= 1.3 ? 'сильный' : score >= 1 ? 'средний' : 'слабый';
  return { score, label, text: `${lbl}. В бэктесте ${parts.join(', ')} → ${label} (${score})`, regime };
}
export { DIM_RU };

// ───────── calendar ─────────
// events: [{title, country, t (unix sec), impact}]
export function calendarBlock(events, currencies, nowSec, cfg) {
  if (!cfg.calendar || !events || !events.length) return null;
  const set = new Set(currencies.concat(['ALL']));
  for (const e of events) {
    if (!cfg.impact.includes(e.impact) || !set.has(String(e.country).toUpperCase())) continue;
    const d = (e.t - nowSec) / 60;
    if (d <= cfg.before && d >= -cfg.after) return { ...e, minutes: Math.round(d) };
  }
  return null;
}
export function nextEvents(events, currencies, nowSec, impacts, limit = 3) {
  const set = new Set(currencies.concat(['ALL']));
  return (events || []).filter(e => e.t >= nowSec - 1800 && impacts.includes(e.impact) && set.has(String(e.country).toUpperCase())).sort((a, b) => a.t - b.t).slice(0, limit);
}
// ForexFactory-style weekly JSON → [{title, country, t, impact, forecast, previous}]
export function parseCalendar(arr) {
  if (!Array.isArray(arr)) return [];
  return arr.map(e => ({ title: String(e.title || '').slice(0, 120), country: String(e.country || '').toUpperCase(), t: Math.floor(Date.parse(e.date) / 1000), impact: String(e.impact || ''), forecast: e.forecast ?? '', previous: e.previous ?? '' }))
    .filter(e => Number.isFinite(e.t) && e.title);
}

// ───────── headlines ─────────
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", '#39': "'", nbsp: ' ' };
const unEnt = s => String(s).replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/&(#\d+|#x[0-9a-f]+|[a-z]+\d*);/gi, (m, k) => (ENT[k.toLowerCase()] ?? (k[0] === '#' ? String.fromCodePoint(k[1] === 'x' || k[1] === 'X' ? parseInt(k.slice(2), 16) : parseInt(k.slice(1), 10)) : m)));
export function parseRss(xml, source = '') {
  const items = [];
  for (const m of String(xml).matchAll(/<item\b[\s\S]*?<\/item>|<entry\b[\s\S]*?<\/entry>/gi)) {
    const it = m[0];
    const g = tag => { const r = new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)</${tag}>`, 'i').exec(it); return r ? unEnt(r[1]).replace(/<[^>]+>/g, '').trim() : ''; };
    const title = g('title').replace(/\s+/g, ' ');
    const t = Math.floor(Date.parse(g('pubDate') || g('published') || g('updated') || g('dc:date')) / 1000);
    if (title) items.push({ title: title.slice(0, 200), t: Number.isFinite(t) ? t : null, source });
  }
  return items;
}
// model answer → {assets: {KEY: {score, why}}, summary}; anything odd is dropped
export function parseMood(text, keys) {
  const s = String(text || ''); const a = s.indexOf('{'), b = s.lastIndexOf('}');
  if (a < 0 || b <= a) return null;
  let j; try { j = JSON.parse(s.slice(a, b + 1)); } catch { return null; }
  const out = { assets: {}, summary: String(j.summary || '').slice(0, 300) };
  for (const k of keys) {
    const v = j.assets && (j.assets[k] || j.assets[k.toLowerCase()]);
    if (!v) continue;
    const score = Math.max(-1, Math.min(1, Number(v.score)));
    if (Number.isFinite(score)) out.assets[k] = { score: +score.toFixed(2), why: String(v.why || '').slice(0, 200), n: Math.max(0, Math.round(Number(v.n) || 0)) };
  }
  return out;
}
export function moodPrompt(headlines, keys) {
  return [
    'You rate the news mood for traders. Do not use any tools. Answer with JSON only.',
    `Assets: ${keys.join(', ')}.`,
    'For each asset give a score from -1 (headlines clearly bearish for its price) to +1 (clearly bullish); 0 when the headlines say nothing about it. n = how many headlines were relevant. why = one short sentence in Russian.',
    'Format: {"assets": {"<ASSET>": {"score": 0.0, "n": 0, "why": "..."}}, "summary": "<one sentence in Russian>"}',
    'Headlines (newest first, UTC):',
    ...headlines.map(h => `- [${h.t ? new Date(h.t * 1000).toISOString().slice(5, 16).replace('T', ' ') : '?'}] ${h.title}`),
  ].join('\n');
}
export function moodBlock(mood, key, side, cfg) {
  if (!cfg.moodFilter || !mood || !mood.assets || !mood.assets[key]) return null;
  const s = mood.assets[key].score;
  if (side === 'long' && s <= -cfg.moodBlock) return { score: s, why: mood.assets[key].why };
  if (side === 'short' && s >= cfg.moodBlock) return { score: s, why: mood.assets[key].why };
  return null;
}

// ───────── risk manager ─────────
// state: { equity, dayStartEquity, dayPnl, dayTrades, halted, open: [{symbol}] }, now (unix sec), spread & usual spread (price units)
export function riskCheck(cfg, st, { symbol, now, spread, usualSpread }) {
  const r = cfg.risk, why = [];
  if (st.halted) why.push(`дневной лимит убытка достигнут (${r.dailyLossPct}%), новые входы — завтра`);
  if (st.dayTrades >= r.maxTradesDay) why.push(`сегодня уже ${st.dayTrades} входов (лимит ${r.maxTradesDay})`);
  if (st.open.length >= r.maxOpen) why.push(`открыто ${st.open.length} из ${r.maxOpen} позиций`);
  const onSym = st.open.filter(p => p.symbol === symbol).length;
  if (onSym >= r.maxPerSymbol) why.push(`по ${symbol} уже открыто ${onSym} (лимит ${r.maxPerSymbol})`);
  if (!inSession(now, r.sessionFrom, r.sessionTo)) why.push(`вне окна торговли ${r.sessionFrom}–${r.sessionTo} UTC`);
  if (r.maxSpreadX > 0 && Number.isFinite(spread) && Number.isFinite(usualSpread) && usualSpread > 0 && spread > r.maxSpreadX * usualSpread)
    why.push(`спред ${+spread.toPrecision(3)} шире обычного ×${(spread / usualSpread).toFixed(1)} (лимит ×${r.maxSpreadX})`);
  return { ok: !why.length, why };
}
export function dailyHalt(cfg, st) {
  return cfg.risk.dailyLossPct > 0 && st.dayStartEquity > 0 && -st.dayPnl >= st.dayStartEquity * cfg.risk.dailyLossPct / 100;
}

// ───────── treasurer ─────────
// spec: { valuePerUnit (account money per 1.0 price move per 1 lot/unit), min, max, step, units: 'lot'|'unit' }
export function floorStep(x, step) { if (!(step > 0)) return x; const k = Math.floor(x / step + 1e-9); return +(k * step).toFixed(Math.max(0, Math.ceil(-Math.log10(step)) + 1)); }
export function sizePosition({ equity, riskPct, entry, sl, spec, allowMinLot }) {
  const dist = Math.abs(entry - sl);
  if (!(dist > 0)) return { ok: false, why: 'стоп совпадает с ценой входа' };
  if (!(spec && spec.valuePerUnit > 0)) return { ok: false, why: 'нет данных о стоимости пункта инструмента' };
  const riskMoney = equity * riskPct / 100, perLot = dist * spec.valuePerUnit;
  let qty = floorStep(riskMoney / perLot, spec.step);
  if (spec.max > 0) qty = Math.min(qty, spec.max);
  const u = spec.units === 'lot' ? 'лот' : 'ед.';
  if (!(qty >= (spec.min || 0)) || qty <= 0) {
    const minRisk = (spec.min || spec.step) * perLot, minPct = equity > 0 ? minRisk / equity * 100 : Infinity;
    if (!allowMinLot) return { ok: false, why: `минимальный объём ${spec.min || spec.step} ${u} рискует ${minPct.toFixed(2)}% > ${riskPct}% — стоп слишком широкий для счёта` };
    qty = spec.min || spec.step;
  }
  if (spec.minNotional > 0 && qty * entry < spec.minNotional) return { ok: false, why: `объём ${qty} меньше минимальной суммы сделки ${spec.minNotional}` };
  return { ok: true, qty, riskMoney: +(qty * perLot).toFixed(2), riskPctReal: equity > 0 ? +(qty * perLot / equity * 100).toFixed(2) : null, units: spec.units };
}
// Binance spot: quantity step from the price (no exchangeInfo call), 1 unit of price = 1 quote currency
export function unitSpec(price) {
  const step = price >= 10000 ? 1e-5 : price >= 1000 ? 1e-4 : price >= 100 ? 1e-3 : price >= 1 ? 0.01 : 1;
  return { valuePerUnit: 1, min: step, max: 0, step, units: 'unit', minNotional: 5 };
}

// ───────── paper account ─────────
// position: { side, qty, entry, sl, tp, valuePerUnit, commPct }
export function pnlOf(p, exitPrice) { const dir = p.side === 'long' ? 1 : -1; return (exitPrice - p.entry) * dir * p.qty * p.valuePerUnit; }
export function commOf(p, price) { return p.commPct > 0 ? Math.abs(price * p.qty * p.valuePerUnit) * p.commPct / 100 : 0; }
// SL/TP on a closed bar (Bid bars; long exits at Bid, short exits at Ask = Bid + spread). Both levels in one bar → stop (worst case).
export function barExit(p, bar, spread = 0) {
  const dir = p.side === 'long' ? 1 : -1, sh = p.side === 'short' ? spread : 0;
  const lo = bar.low + sh, hi = bar.high + sh, op = bar.open + sh;
  const hitSl = p.sl !== null && (dir > 0 ? lo <= p.sl : hi >= p.sl), hitTp = p.tp !== null && (dir > 0 ? hi >= p.tp : lo <= p.tp);
  if (hitSl) return { why: 'sl', price: dir > 0 ? Math.min(op, p.sl) : Math.max(op, p.sl) }; // a gap through the stop fills at the open
  if (hitTp) return { why: 'tp', price: dir > 0 ? Math.max(op, p.tp) : Math.min(op, p.tp) };
  return null;
}
// SL/TP on a live quote
export function quoteExit(p, q) {
  if (!q || !Number.isFinite(q.bid)) return null;
  const px = p.side === 'long' ? q.bid : (Number.isFinite(q.ask) && q.ask > 0 ? q.ask : q.bid);
  if (p.sl !== null && (p.side === 'long' ? px <= p.sl : px >= p.sl)) return { why: 'sl', price: px };
  if (p.tp !== null && (p.side === 'long' ? px >= p.tp : px <= p.tp)) return { why: 'tp', price: px };
  return null;
}
export function equityOf(balance, positions, priceOf) {
  let u = 0; for (const p of positions) { const px = priceOf(p); if (Number.isFinite(px)) u += pnlOf(p, px); }
  return balance + u;
}
export const EXIT_RU = { sl: 'стоп', tp: 'тейк', strategy: 'выход стратегии', manual: 'закрыта вручную', broker: 'закрыта брокером', reverse: 'разворот стратегии' };

// ───────── summary for the UI / Panda ─────────
export function stats(closed) {
  const n = closed.length, w = closed.filter(c => c.net > 0), gw = w.reduce((s, c) => s + c.net, 0), gl = -closed.filter(c => c.net <= 0).reduce((s, c) => s + c.net, 0);
  return { n, win: n ? +(100 * w.length / n).toFixed(1) : null, pf: gl > 0 ? +(gw / gl).toFixed(2) : gw > 0 ? 'inf' : null, net: +closed.reduce((s, c) => s + c.net, 0).toFixed(2) };
}
