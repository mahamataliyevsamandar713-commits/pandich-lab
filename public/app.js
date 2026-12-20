/* Pandich Lab front-end: lightweight-charts v5 + PineTS output renderer + Panda chat */
(() => {
'use strict';
const LWC = window.LightweightCharts;
// Panda can live in its own window (2nd monitor): the chat panel then sits in that window's document, so $ looks there too.
const POP = { win: null, panel: null, ph: null, poll: 0, bounds: 0 };
const $ = id => document.getElementById(id) || (POP.panel ? POP.panel.ownerDocument.getElementById(id) : null);
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage unavailable */ } },
};
// Multi-chart: extra cells are this same page in an iframe with ?cell=N&mc=<id>. Cell state lives under ql.cN.* keys.
const QS = new URLSearchParams(location.search);
const CELL = Math.max(0, parseInt(QS.get('cell'), 10) || 0);
const EMBED = CELL > 0 && window.parent !== window;
const MC_ID = EMBED ? (QS.get('mc') || '') : 'mc-' + Math.random().toString(36).slice(2);
if (EMBED) document.body.classList.add('embed');
const K = k => EMBED ? k.replace(/^ql\./, `ql.c${CELL}.`) : k;
const cget = (k, d) => store.get(K(k), EMBED ? store.get(k, d) : d); // a new cell starts as a copy of the main chart

// first launch on this machine: no saved state yet (checked before anything below writes to storage) — onboard.js shows the welcome tour
const FRESH = !EMBED && (() => { try { return !Object.keys(localStorage).some(k => k.startsWith('ql.') && k !== 'ql.lang'); } catch { return false; } })();

// ───────── state ─────────
const S = {
  cell: CELL, embed: EMBED,
  symbol: cget('ql.symbol', 'BTCUSDT'),
  interval: cget('ql.interval', '15m'),
  limit: cget('ql.limit', 1500),
  bars: [],
  scripts: cget('ql.scripts', []).map(s => ({ ...s, result: null, error: null })),
  selectedId: null,
  sessionId: store.get('ql.session', 'sess-' + Math.random().toString(36).slice(2)),
  busy: false,
  abort: null,
};
store.set('ql.session', S.sessionId);
let uid = Date.now();
const newId = () => 's' + (uid++).toString(36);
const saveScripts = () => store.set(K('ql.scripts'), S.scripts.map(({ id, name, code, inputs, style, visible }) => ({ id, name, code, inputs, style, visible })));

// ───────── chart ─────────
const chartEl = $('chart');
const chart = LWC.createChart(chartEl, {
  autoSize: true,
  layout: { background: { color: '#131416' }, textColor: '#9a9da5', attributionLogo: true, panes: { separatorColor: '#2a2c31' } },
  grid: { vertLines: { color: '#1c1d21' }, horzLines: { color: '#1c1d21' } },
  rightPriceScale: { borderColor: '#2a2c31' },
  timeScale: { borderColor: '#2a2c31', timeVisible: true, secondsVisible: false, rightOffset: 8 },
  crosshair: { mode: LWC.CrosshairMode.Normal },
});
const candles = chart.addSeries(LWC.CandlestickSeries, {
  upColor: '#26a69a', downColor: '#ef5350', borderUpColor: '#26a69a', borderDownColor: '#ef5350', wickUpColor: '#26a69a', wickDownColor: '#ef5350',
});
const volume = chart.addSeries(LWC.HistogramSeries, { priceScaleId: 'vol', priceFormat: { type: 'volume' }, lastValueVisible: false, priceLineVisible: false });
chart.priceScale('vol').applyOptions({ scaleMargins: { top: 0.85, bottom: 0 } });
const watermark = LWC.createTextWatermark(chart.panes()[0], { horzAlign: 'center', vertAlign: 'center', lines: [{ text: '', color: 'rgba(255,255,255,0.06)', fontSize: 40 }] });
const markersApi = LWC.createSeriesMarkers(candles, []);
// shared handle for drawings.js (drawing tools)
window.QL = { chart, candles, getBars: () => S.bars, getSymbol: () => S.symbol, getInterval: () => S.interval };
let indicatorSeries = []; // ISeriesApi[] created for scripts
let priceLines = [];      // { series, line }

// ───────── helpers ─────────
function esc(s) { return String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }
// Markdown for Panda's answers: fenced/inline code, headings, lists, tables (GFM), quotes, hr, **bold**, *italic*, ~~strike~~, https links.
// Everything is escaped first; only the tags below are produced.
function mdInline(t) {
  const ic = [];
  let h = esc(t).replace(/`([^`\n]+)`/g, (_, c) => { ic.push(`<code>${c}</code>`); return `\u0001${ic.length - 1}\u0001`; });
  h = h.replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, (_, a, u) => `<a href="${u}" target="_blank" rel="noopener">${a}</a>`)
    .replace(/\*\*(?=\S)([^*\n]*?\S)\*\*/g, '<b>$1</b>')
    .replace(/(^|[^*\w])\*(?=[^\s*])([^*\n]*?[^\s*])\*(?![*\w])/g, '$1<i>$2</i>')
    .replace(/~~(?=\S)([^~\n]*?\S)~~/g, '<s>$1</s>');
  return h.replace(/\u0001(\d+)\u0001/g, (_, i) => ic[+i]);
}
function md(src) {
  const codes = [];
  const s = String(src == null ? '' : src).replace(/\r\n?/g, '\n')
    .replace(/```[\w+#-]*[^\S\n]*\n?([\s\S]*?)```/g, (_, c) => { codes.push(`<pre>${esc(c.replace(/\n$/, ''))}</pre>`); return `\n\u0000${codes.length - 1}\u0000\n`; });
  const L = s.split('\n'), out = []; let para = [];
  const flush = () => { if (para.length) { out.push(`<p>${para.map(mdInline).join('<br>')}</p>`); para = []; } };
  const cells = r => { let t = r.trim(); if (t.startsWith('|')) t = t.slice(1); if (t.endsWith('|') && !t.endsWith('\\|')) t = t.slice(0, -1); const r2 = []; let cur = '', tick = false; for (let k = 0; k < t.length; k++) { const ch = t[k]; if (ch === '\\' && t[k + 1] === '|') { cur += '|'; k++; } else if (ch === '`') { tick = !tick; cur += ch; } else if (ch === '|' && !tick) { r2.push(cur.trim()); cur = ''; } else cur += ch; } r2.push(cur.trim()); return r2; };
  const isSep = l => /\|/.test(l) && cells(l).every(c => /^:?-+:?$/.test(c));
  const LI = /^(\s*)([-*+]|\d{1,3}[.)])\s+(.*)$/;
  for (let i = 0; i < L.length; i++) {
    const l = L[i]; let m;
    if ((m = l.match(/^\u0000(\d+)\u0000$/))) { flush(); out.push(codes[+m[1]]); continue; }
    if (!l.trim()) { flush(); continue; }
    if ((m = l.match(/^\s{0,3}(#{1,6})\s+(.+?)\s*#*\s*$/))) { flush(); out.push(`<div class="md-h md-h${Math.min(3, m[1].length)}">${mdInline(m[2])}</div>`); continue; }
    if (/^\s{0,3}([-*_])(\s*\1){2,}\s*$/.test(l)) { flush(); out.push('<hr>'); continue; }
    if (l.includes('|') && i + 1 < L.length && isSep(L[i + 1])) {
      flush();
      const head = cells(l), al = cells(L[i + 1]).map(c => /^:-+:$/.test(c) ? 'center' : /-:$/.test(c) ? 'right' : '');
      const st = j => al[j] ? ` style="text-align:${al[j]}"` : '';
      const rows = []; i += 2;
      while (i < L.length && L[i].includes('|') && L[i].trim()) rows.push(cells(L[i++]));
      i--;
      out.push(`<div class="md-tw"><table class="md-t"><thead><tr>${head.map((c, j) => `<th${st(j)}>${mdInline(c)}</th>`).join('')}</tr></thead><tbody>${
        rows.map(r => `<tr>${head.map((_, j) => `<td${st(j)}>${mdInline(r[j] || '')}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`);
      continue;
    }
    if (/^\s{0,3}>/.test(l)) {
      flush(); const q = [];
      while (i < L.length && /^\s{0,3}>/.test(L[i])) q.push(L[i++].replace(/^\s{0,3}>\s?/, ''));
      i--; out.push(`<blockquote>${q.map(mdInline).join('<br>')}</blockquote>`); continue;
    }
    if ((m = l.match(LI))) {
      flush();
      const ordered = /\d/.test(m[2]), items = [];
      while (i < L.length) {
        const mm = L[i].match(LI);
        if (mm && (mm[1].length >= 2 || /\d/.test(mm[2]) === ordered)) { items.push({ lvl: Math.min(3, Math.floor(mm[1].length / 2)), t: mm[3] }); i++; }
        else if (items.length && L[i].trim() && /^\s{2,}/.test(L[i]) && !LI.test(L[i])) { items[items.length - 1].t += '\n' + L[i].trim(); i++; }
        else break;
      }
      i--;
      const tag = ordered ? 'ol' : 'ul', start = ordered ? parseInt(m[2], 10) : 1;
      out.push(`<${tag}${ordered && start !== 1 ? ` start="${start}"` : ''}>${items.map(it => `<li${it.lvl ? ` class="md-l${it.lvl}"` : ''}>${it.t.split('\n').map(mdInline).join('<br>')}</li>`).join('')}</${tag}>`);
      continue;
    }
    para.push(l);
  }
  flush();
  return `<div class="md">${out.join('').replace(/\u0000(\d+)\u0000/g, (_, i) => codes[+i])}</div>`;
}
function fmt(n, d = 2) { return (n === null || n === undefined || !Number.isFinite(+n)) ? '—' : (+n).toFixed(d); }
async function api(path, body) {
  const r = await fetch(path, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : undefined);
  return r.json();
}
S.logs = [];
function log(text, level = 'info', src = 'app') {
  S.logs.push({ t: Date.now(), text: String(text), level, src }); if (S.logs.length > 500) S.logs.splice(0, S.logs.length - 500);
  window.dispatchEvent(new CustomEvent('ql:log'));
}

// ───────── data ─────────
async function loadBars() {
  $('dataStatus').textContent = 'загрузка…';
  try {
    const r = await fetch(`/api/klines?symbol=${encodeURIComponent(S.symbol)}&interval=${S.interval}&limit=${S.limit}`);
    const j = await r.json();
    if (!r.ok || !j.bars) throw new Error(j.error || 'нет данных');
    S.bars = j.bars;
    if (j.interval) S.interval = j.interval;
    chart.applyOptions({ timeScale: { secondsVisible: /s$/.test(S.interval) } }); // seconds charts show hh:mm:ss
    S.srcLabel = j.srcLabel || '';
    setVolumeData();
    applyCandles();
    watermark.applyOptions({ lines: [{ text: `${S.symbol} · ${S.interval}`, color: 'rgba(255,255,255,0.06)', fontSize: 40 }] });
    updateStatus();
    const kv = S.keepView; S.keepView = null;
    if (kv) { // timeframe changed: keep the same moment in view with a similar number of bars
      const c = T2L(kv.centerTime);
      if (c !== null && c < S.bars.length - 1) { S.keptRange = { from: c - kv.span / 2, to: c + kv.span / 2 }; chart.timeScale().setVisibleLogicalRange(S.keptRange); }
      else chart.timeScale().scrollToRealTime();
    } else chart.timeScale().scrollToRealTime();
    window.dispatchEvent(new Event('ql:data'));
    startStream();
  } catch (e) {
    stopStream();
    $('dataStatus').textContent = 'ошибка данных: ' + shortErr(e.message); $('dataStatus').title = e.message;
    log('Данные: ' + e.message);
  }
}

const volColor = b => b.close >= b.open ? 'rgba(38,166,154,0.35)' : 'rgba(239,83,80,0.35)';
function setVolumeData() { volume.setData(S.bars.map(b => ({ time: b.time, value: b.volume, color: volColor(b) }))); }

// ───────── live stream ─────────
// One SSE connection per browser tab (owned by the main window) carries every cell's series: browsers allow only 6
// connections per host, so 8 charts with their own EventSource would starve each other.
const QLHub = EMBED ? null : (() => {
  const subs = new Map(); // cellId → { key, onMsg, onErr }
  let es = null, cur = '', timer = null;
  function connect() {
    const keys = [...new Set([...subs.values()].map(x => x.key))].sort();
    const want = keys.join(',');
    if (want === cur && es) return;
    if (es) { es.close(); es = null; }
    cur = want; if (!keys.length) return;
    es = new EventSource('/api/stream?subs=' + encodeURIComponent(want));
    es.onmessage = ev => { let m; try { m = JSON.parse(ev.data); } catch { return; } for (const x of [...subs.values()]) if (x.key === m.key) { try { x.onMsg(m); } catch { /* cell gone */ } } };
    es.addEventListener('error', ev => { if (!ev || !ev.data) return; let m; try { m = JSON.parse(ev.data); } catch { return; } for (const x of [...subs.values()]) if (x.key === m.key) { try { x.onErr(m.error); } catch { /* cell gone */ } } });
  }
  const sched = () => { clearTimeout(timer); timer = setTimeout(connect, 60); };
  return {
    sub(cell, symbol, interval, onMsg, onErr) { subs.set(cell, { key: `${symbol}|${interval}`, onMsg, onErr }); sched(); },
    unsub(cell) { if (subs.delete(cell)) sched(); },
    get size() { return subs.size; },
  };
})();
const hub = () => { try { return EMBED ? window.parent.QLHub : QLHub; } catch { return null; } };
let streamOn = false, rerunTimer = null, lastTickAt = 0, liveRunAt = 0;
// network errors carry raw URLs and server replies — the toolbar shows a short phrase, the full text goes to the tooltip and the log
function shortErr(e) { return /HTTP|fetch failed|ECONN|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|timeout|aborted/i.test(String(e)) ? 'нет связи с источником, повторяю…' : String(e).slice(0, 60); }
function updateStatus(extra, full) {
  const last = S.bars[S.bars.length - 1];
  $('dataStatus').title = full || '';
  const live = streamOn && Date.now() - lastTickAt < 10000;
  $('dataStatus').innerHTML = `<span class="live-dot ${live ? 'on' : ''}"></span>${esc(EMBED ? (S.srcLabel || '').split(' · ')[0] : (S.srcLabel || ''))}${EMBED ? '' : ` · ${S.bars.length} баров`} · ${last ? fmt(last.close, priceDigits()) : '—'}${extra ? ' · ' + esc(extra) : ''}`;
}
function priceDigits() {
  const last = S.bars[S.bars.length - 1]; if (!last) return 2;
  const v = Math.abs(last.close); return v >= 1000 ? 2 : v >= 10 ? 3 : v >= 1 ? 4 : 6;
}
function stopStream() { const h = hub(); if (h) h.unsub(CELL); streamOn = false; }
function startStream() {
  const h = hub(); if (!h) return;
  const sym = S.symbol, tf = S.interval;
  streamOn = true;
  h.sub(CELL, sym, tf, m => {
    if (sym !== S.symbol || tf !== S.interval) return;
    let appended = false;
    for (const b of m.bars) appended = applyLiveBar(b) || appended;
    lastTickAt = Date.now();
    updateStatus();
    if (appended || m.newBar) { // indicators recompute on bar close; on seconds charts at most every 2 s (a bar closes every second)
      if (/s$/.test(tf)) { if (!rerunTimer) rerunTimer = setTimeout(() => { rerunTimer = null; liveRunAt = Date.now(); runAll(); }, Math.max(300, 2000 - (Date.now() - liveRunAt))); }
      else { clearTimeout(rerunTimer); rerunTimer = setTimeout(() => { rerunTimer = null; runAll(); }, 300); }
    }
  }, err => updateStatus('поток: ' + shortErr(err), String(err)));
}
window.addEventListener('pagehide', stopStream);
function applyLiveBar(b) {
  const n = S.bars.length; if (!n) return false;
  const last = S.bars[n - 1];
  if (b.time < last.time) { // late update of a just-closed bar
    for (let i = n - 2; i >= Math.max(0, n - 6); i--) if (S.bars[i].time === b.time) { S.bars[i] = b; break; }
    return false;
  }
  const appended = b.time > last.time;
  if (appended) S.bars.push(b); else S.bars[n - 1] = b;
  updateMainBar(appended);
  volume.update({ time: b.time, value: b.volume, color: b.close >= b.open ? 'rgba(38,166,154,0.35)' : 'rgba(239,83,80,0.35)' });
  return appended;
}
setInterval(() => { if (streamOn) updateStatus(); }, 5000);
// "update available" banner when the UI files on disk change (new version deployed)
let uiVer = null;
setInterval(async () => {
  try {
    const v = await api('/api/version');
    if (uiVer === null) { uiVer = v.ui; return; }
    if (v.ui !== uiVer && !document.getElementById('updBanner')) {
      const d = document.createElement('div'); d.id = 'updBanner'; d.className = 'upd-banner';
      d.innerHTML = 'Pandich Lab обновлён <button>Обновить страницу</button><button class="x" title="Позже">✕</button>';
      d.querySelector('button').onclick = () => location.reload(); d.querySelector('.x').onclick = () => d.remove();
      document.body.appendChild(d);
    }
  } catch { /* server restarting */ }
}, 20000);
// ───────── chart types ─────────
// The candlestick series stays the anchor (markers, drawings and overlays use it for coordinates).
// For non-candle types it is made transparent and a "view" series of the chosen type is drawn on top.
const CANDLE_STYLE = { upColor: '#26a69a', downColor: '#ef5350', borderUpColor: '#26a69a', borderDownColor: '#ef5350', wickUpColor: '#26a69a', wickDownColor: '#ef5350', borderVisible: true, wickVisible: true, lastValueVisible: true, priceLineVisible: true };
const CHART_TYPES = ['candles', 'hollow', 'bars', 'line', 'line_markers', 'step', 'area', 'baseline', 'columns', 'ha'];
S.chartType = CHART_TYPES.includes(cget('ql.ctype', 'candles')) ? cget('ql.ctype', 'candles') : 'candles';
let viewSeries = null, viewType = null;
function heikinAshi(bars) {
  const out = new Array(bars.length); let po = null, pc = null;
  for (let i = 0; i < bars.length; i++) {
    const b = bars[i], c = (b.open + b.high + b.low + b.close) / 4, o = po === null ? (b.open + b.close) / 2 : (po + pc) / 2;
    out[i] = { time: b.time, open: o, high: Math.max(b.high, o, c), low: Math.min(b.low, o, c), close: c }; po = o; pc = c;
  }
  return out;
}
function candleData() { return S.chartType === 'ha' ? heikinAshi(S.bars) : S.bars.map(b => ({ time: b.time, open: b.open, high: b.high, low: b.low, close: b.close })); }
function viewPoint(b, t) {
  if (t === 'bars') return { time: b.time, open: b.open, high: b.high, low: b.low, close: b.close };
  if (t === 'columns') return { time: b.time, value: b.close, color: b.close >= b.open ? 'rgba(38,166,154,0.75)' : 'rgba(239,83,80,0.75)' };
  return { time: b.time, value: b.close };
}
function ensureViewSeries(t) {
  if (viewSeries && viewType === t) return;
  if (viewSeries) { try { chart.removeSeries(viewSeries); } catch { /* gone */ } viewSeries = null; viewType = null; }
  const common = { priceLineVisible: true, lastValueVisible: true };
  if (t === 'bars') viewSeries = chart.addSeries(LWC.BarSeries, { ...common, upColor: '#26a69a', downColor: '#ef5350', thinBars: false }, 0);
  else if (t === 'line' || t === 'line_markers' || t === 'step') viewSeries = chart.addSeries(LWC.LineSeries, { ...common, color: '#2962ff', lineWidth: 2, pointMarkersVisible: t === 'line_markers', lineType: t === 'step' ? LWC.LineType.WithSteps : LWC.LineType.Simple }, 0);
  else if (t === 'area') viewSeries = chart.addSeries(LWC.AreaSeries, { ...common, lineColor: '#2962ff', topColor: 'rgba(41,98,255,0.35)', bottomColor: 'rgba(41,98,255,0.02)', lineWidth: 2 }, 0);
  else if (t === 'baseline') viewSeries = chart.addSeries(LWC.BaselineSeries, { ...common, lineWidth: 2 }, 0);
  else if (t === 'columns') viewSeries = chart.addSeries(LWC.HistogramSeries, { ...common }, 0);
  viewType = t;
}
function applyCandles() {
  const t = S.chartType, candleLike = t === 'candles' || t === 'hollow' || t === 'ha';
  if (candleLike) {
    if (viewSeries) { try { chart.removeSeries(viewSeries); } catch { /* gone */ } viewSeries = null; viewType = null; }
    candles.applyOptions(t === 'hollow' ? { ...CANDLE_STYLE, upColor: 'rgba(0,0,0,0)' } : CANDLE_STYLE);
    const bc = new Map();
    for (const s of S.scripts) if (s.visible && s.result) for (const b of s.result.barcolors) bc.set(b.t, b.c);
    candles.setData(candleData().map(b => { const c = bc.get(b.time); return c ? { ...b, color: c, borderColor: c, wickColor: c } : b; }));
  } else {
    candles.applyOptions({ upColor: 'rgba(0,0,0,0)', downColor: 'rgba(0,0,0,0)', borderVisible: false, wickVisible: false, lastValueVisible: false, priceLineVisible: false });
    candles.setData(candleData());
    ensureViewSeries(t);
    if (t === 'baseline' && S.bars.length) { const cl = S.bars.map(b => b.close); viewSeries.applyOptions({ baseValue: { type: 'price', price: (Math.max(...cl) + Math.min(...cl)) / 2 } }); }
    if (t === 'columns' && S.bars.length) viewSeries.applyOptions({ base: Math.min(...S.bars.map(b => b.low)) });
    viewSeries.setData(S.bars.map(b => viewPoint(b, t)));
  }
}
function updateMainBar() {
  const n = S.bars.length; if (!n) return;
  const b = S.bars[n - 1];
  if (S.chartType === 'ha') { const ha = heikinAshi(S.bars.slice(Math.max(0, n - 300))); candles.update(ha[ha.length - 1]); }
  else candles.update({ time: b.time, open: b.open, high: b.high, low: b.low, close: b.close });
  if (viewSeries) viewSeries.update(viewPoint(b, viewType));
}
function setChartType(t) {
  if (!CHART_TYPES.includes(t)) return;
  S.chartType = t; store.set(K('ql.ctype'), t);
  applyCandles(); requestDraw(); window.dispatchEvent(new CustomEvent('ql:ctype'));
}
// ───────── price scale ─────────
S.scale = Object.assign({ mode: 0, invert: false }, cget('ql.scale', {}));
function applyScale() { chart.priceScale('right').applyOptions({ mode: S.scale.mode, invertScale: !!S.scale.invert }); requestDraw(); }
function setScale(patch) { Object.assign(S.scale, patch); store.set(K('ql.scale'), S.scale); applyScale(); }

// ───────── scripts: run + render ─────────
async function runScript(s) {
  const until = S.replay && S.bars.length ? S.bars[S.bars.length - 1].time : undefined; // replay: the script sees only revealed bars
  const r = await api('/api/run', { code: s.code, symbol: S.symbol, interval: S.interval, limit: S.limit, inputs: s.inputs || {}, until });
  if (r.ok) { s.result = r.result; s.error = null; s.name = r.result.title || s.name; if (!S.replay) log(`${s.name}: OK, ${r.result.ms} мс`); for (const l of r.result.logs || []) log(l.text, l.level, s.name); }
  else { s.result = null; s.error = r.error; log(`${s.name}: ${r.error}`, 'error'); for (const l of r.logs || []) log(l.text, l.level, s.name); }
}
async function runAll() {
  for (const s of S.scripts) if (s.visible) await runScript(s);
  renderAll();
}

function seriesFor(sp, paneIndex) {
  const st = String(sp.style || '');
  const clear = isClear(sp.color) && sp.data.every(d => !d.c || isClear(d.c)); // e.g. plot(x, color = color.new(black, 100)) used only for fill()
  const base = { title: clear || sp.noScale ? '' : sp.title, color: sp.color, priceLineVisible: false, lastValueVisible: !clear && !sp.noScale, crosshairMarkerVisible: !clear };
  let ser;
  if (st.includes('histogram') || st.includes('columns')) ser = chart.addSeries(LWC.HistogramSeries, { ...base, base: 0 }, paneIndex);
  else if (st.includes('area')) ser = chart.addSeries(LWC.AreaSeries, { ...base, lineColor: sp.color, topColor: sp.color + '55', bottomColor: 'rgba(0,0,0,0)', lineWidth: Math.min(4, sp.linewidth || 1) }, paneIndex);
  else {
    const opts = { ...base, lineWidth: Math.min(4, sp.linewidth || 1) };
    if (st.includes('step')) opts.lineType = LWC.LineType.WithSteps;
    if (st.includes('circles') || st.includes('cross')) { opts.lineVisible = false; opts.pointMarkersVisible = true; }
    ser = chart.addSeries(LWC.LineSeries, opts, paneIndex);
  }
  const isArea = st.includes('area');
  // plot.style_linebr: the line must break on na. Lightweight Charts joins points across whitespace, but a segment is drawn
  // with the style of its START point → make the last point before every gap transparent.
  const br = st.includes('linebr') && !isArea;
  let lastVal = -1; if (br) for (let i = sp.data.length - 1; i >= 0; i--) if (sp.data[i].v !== null) { lastVal = i; break; }
  ser.setData(sp.data.map((d, i, arr) => {
    if (d.v === null) return { time: d.t };
    const gapNext = br && i < lastVal && arr[i + 1].v === null; // the series' final point keeps its colour (price-scale label)
    return gapNext ? { time: d.t, value: d.v, color: 'rgba(0,0,0,0)' } : (d.c && !isArea ? { time: d.t, value: d.v, color: d.c } : { time: d.t, value: d.v });
  }));
  indicatorSeries.push(ser);
  return ser;
}

// plotcandle / plotbar → a candlestick or OHLC-bar series (per-bar colours from the script)
function candleSeriesFor(cs, paneIndex) {
  const up = cs.color || '#26a69a', dn = cs.color || '#ef5350', title = /#\d+$/.test(cs.title) ? '' : cs.title;
  const base = { title, priceLineVisible: false, lastValueVisible: true, upColor: up, downColor: dn };
  const ser = cs.bars ? chart.addSeries(LWC.BarSeries, base, paneIndex)
    : chart.addSeries(LWC.CandlestickSeries, { ...base, wickUpColor: up, wickDownColor: dn, borderUpColor: up, borderDownColor: dn }, paneIndex);
  ser.setData(cs.data.map(d => {
    if (d.o === null) return { time: d.t };
    const p = { time: d.t, open: d.o, high: d.h, low: d.l, close: d.c };
    if (d.col) p.color = d.col;
    if (!cs.bars) { if (d.wick) p.wickColor = d.wick; if (d.border || d.col) p.borderColor = d.border || d.col; }
    return p;
  }));
  indicatorSeries.push(ser);
  return ser;
}

function clearIndicators() {
  for (const p of priceLines) { try { p.series.removePriceLine(p.line); } catch { /* already gone */ } }
  priceLines = [];
  for (const s of indicatorSeries) { try { chart.removeSeries(s); } catch { /* already gone */ } }
  indicatorSeries = [];
  // drop now-empty panes (keep pane 0)
  for (let i = chart.panes().length - 1; i >= 1; i--) if (!chart.panes()[i].getSeries().length) chart.removePane(i);
}

// per-plot overrides from the «Стиль» tab: { [plot key]: { hide, color, width } }
const plotKey = (sp, i) => sp.title || '#' + i;
function styledPlot(s, sp, i) {
  const o = s.style && s.style[plotKey(sp, i)];
  if (!o) return sp;
  if (o.hide) return null;
  const r = { ...sp };
  if (o.width) r.linewidth = o.width;
  if (o.color) { r.color = o.color; r.data = sp.data.map(d => (d.c && !isClear(d.c) ? { t: d.t, v: d.v, c: o.color } : d)); }
  return r;
}

function renderAll() {
  clearIndicators();
  applyCandles();
  const markers = [];
  let nextPane = 1;
  for (const s of S.scripts) {
    s._series = {};
    if (!s.visible || !s.result) continue;
    const R = s.result;
    const subPane = R.series.some(x => x.pane !== 0 && !x.hidden) || (R.candles || []).some(x => x.pane !== 0) || (!R.overlay && R.hlines.length) ? nextPane++ : null;
    R.series.forEach((sp0, i) => { const sp = sp0.hidden ? null : styledPlot(s, sp0, i); if (sp) s._series[sp.title] = { api: seriesFor(sp, sp.pane === 0 ? 0 : subPane), pane: sp.pane === 0 ? 0 : subPane }; });
    for (const cs of R.candles || []) s._series[cs.title] = { api: candleSeriesFor(cs, cs.pane === 0 ? 0 : subPane), pane: cs.pane === 0 ? 0 : subPane };
    for (const h of R.hlines) {
      let host = R.overlay ? candles : (Object.values(s._series).find(x => x.pane === subPane) || {}).api;
      if (!host && subPane !== null) host = seriesFor({ title: '', style: 'style_line', color: 'rgba(0,0,0,0)', data: S.bars.map(b => ({ t: b.time, v: null })) }, subPane);
      if (host) priceLines.push({ series: host, line: host.createPriceLine({ price: h.price, color: h.color, lineWidth: 1, lineStyle: LWC.LineStyle.Dashed, axisLabelVisible: true, title: '' }) });
    }
    for (const m of R.markers) markers.push(m);
    if (R.strategy) {
      for (const t of R.strategy.closedtrades.concat(R.strategy.opentrades)) {
        const long = (t.size || 0) >= 0;
        markers.push({ time: t.entry_time, position: long ? 'belowBar' : 'aboveBar', shape: long ? 'arrowUp' : 'arrowDown', color: long ? '#2962ff' : '#ff6d00', text: t.entry_id || '' });
        if (t.exit_time) markers.push({ time: t.exit_time, position: long ? 'aboveBar' : 'belowBar', shape: 'circle', color: (t.profit || 0) >= 0 ? '#26a69a' : '#ef5350', text: fmt(t.profit, 2) });
      }
    }
  }
  const valid = new Set(S.bars.map(b => b.time));
  markersApi.setMarkers(markers.filter(m => valid.has(m.time)).sort((a, b) => a.time - b.time));
  renderLegend();
  renderTables();
  requestDraw();
  window.dispatchEvent(new CustomEvent('ql:render'));
}

// time (sec, may be fractional/future) → logical index on the chart's own bar array
function T2L(t) {
  const b = S.bars, n = b.length; if (!n || t === null || t === undefined) return null;
  const step = n > 1 ? b[n - 1].time - b[n - 2].time : 60;
  if (t <= b[0].time) return (t - b[0].time) / step;
  if (t >= b[n - 1].time) return n - 1 + (t - b[n - 1].time) / step;
  let lo = 0, hi = n - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (b[m].time <= t) lo = m; else hi = m; }
  return lo + (t - b[lo].time) / (b[hi].time - b[lo].time);
}

// ───────── overlay canvas: labels / lines / boxes / bgcolor / fills ─────────
const cv = $('overlay');
const g = cv.getContext('2d');
let drawPending = false;
function requestDraw() { if (!drawPending) { drawPending = true; requestAnimationFrame(draw); } }
function dash(style, w) { const s = String(style || ''); return s.includes('dash') ? [6 * w, 4 * w] : s.includes('dot') ? [w, 3 * w] : []; }

function draw() {
  drawPending = false;
  const w = chart.timeScale().width();
  const h = chart.paneSize(0).height;
  const dpr = window.devicePixelRatio || 1;
  if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) {
    cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); cv.style.width = w + 'px'; cv.style.height = h + 'px';
  }
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, w, h);
  if (!S.bars.length) return;
  const ts = chart.timeScale();
  const X = li => ts.logicalToCoordinate(li);
  const Y = p => candles.priceToCoordinate(p);
  const idxByTime = new Map(S.bars.map((b, i) => [b.time, i]));
  const range = ts.getVisibleLogicalRange();
  const lo = range ? range.from - 2 : 0, hi = range ? range.to + 2 : S.bars.length;
  const barW = Math.max(1, (X(1) ?? 1) - (X(0) ?? 0));

  for (const s of S.scripts) {
    if (!s.visible || !s.result) continue;
    const R = s.result;
    // bgcolor (overlay scripts only — price pane)
    if (R.overlay) for (const b of R.bg) {
      const i = idxByTime.get(b.t); if (i === undefined || i < lo || i > hi) continue;
      const x = X(i); if (x === null) continue;
      g.fillStyle = b.c; g.fillRect(x - barW / 2, 0, barW, h);
    }
    // fill() between two price-pane plots
    for (const f of R.fills) {
      const p1 = R.series.find(x => x.title === f.plot1), p2 = R.series.find(x => x.title === f.plot2);
      if (!p1 || !p2 || p1.pane !== 0 || p2.pane !== 0) continue;
      const cmap = new Map(f.data.map(d => [d.t, d.c]));
      for (let k = 1; k < p1.data.length; k++) {
        const i = idxByTime.get(p1.data[k].t); if (i === undefined || i < lo || i > hi) continue;
        const a1 = p1.data[k - 1].v, b1 = p1.data[k].v, a2 = p2.data[k - 1] && p2.data[k - 1].v, b2 = p2.data[k] && p2.data[k].v;
        const c = cmap.get(p1.data[k].t) || f.color;
        if ([a1, b1, a2, b2].some(v => v === null || v === undefined) || !c) continue;
        const x0 = X(i - 1), x1 = X(i); if (x0 === null || x1 === null) continue;
        g.fillStyle = c; g.beginPath();
        g.moveTo(x0, Y(a1)); g.lineTo(x1, Y(b1)); g.lineTo(x1, Y(b2)); g.lineTo(x0, Y(a2)); g.closePath(); g.fill();
      }
    }
    if (!R.overlay && !R.labels.length && !R.lines.length && !R.boxes.length && !(R.polylines || []).length && !(R.linefills || []).length) continue;
    // a line's screen segment with extend.left/right/both applied (shared by lines and linefills)
    const seg = l => {
      const a = T2L(l.t1), b = T2L(l.t2); if (a === null || b === null) return null;
      let x1 = X(a), x2 = X(b), y1 = Y(l.y1), y2 = Y(l.y2);
      if ([x1, x2, y1, y2].some(v => v === null)) return null;
      const ext = String(l.extend || 'none');
      if (x2 !== x1 && (ext.includes('right') || ext.includes('both'))) { const k = (y2 - y1) / (x2 - x1); const nx = x2 > x1 ? w : 0; y2 = y2 + k * (nx - x2); x2 = nx; }
      if (x2 !== x1 && (ext.includes('left') || ext.includes('both'))) { const k = (y2 - y1) / (x2 - x1); const nx = x1 < x2 ? 0 : w; y1 = y1 + k * (nx - x1); x1 = nx; }
      return [x1, y1, x2, y2];
    };
    // linefill: the area between two lines (under the lines themselves)
    for (const f of R.linefills || []) {
      const A = seg(f.a), B = seg(f.b); if (!A || !B || isClear(f.color)) continue;
      g.fillStyle = f.color; g.beginPath(); g.moveTo(A[0], A[1]); g.lineTo(A[2], A[3]); g.lineTo(B[2], B[3]); g.lineTo(B[0], B[1]); g.closePath(); g.fill();
    }
    // polyline: a path through chart.point's (optionally closed, curved, filled)
    for (const pl of R.polylines || []) {
      const P = pl.points.map(q => { const li = T2L(q.t); const x = li === null ? null : X(li), y = Y(q.y); return x === null || y === null ? null : [x, y]; }).filter(Boolean);
      if (P.length < 2) continue;
      g.beginPath(); g.moveTo(P[0][0], P[0][1]);
      if (pl.curved && P.length > 2) { for (let k = 1; k < P.length - 1; k++) { const mx = (P[k][0] + P[k + 1][0]) / 2, my = (P[k][1] + P[k + 1][1]) / 2; g.quadraticCurveTo(P[k][0], P[k][1], mx, my); } g.lineTo(P[P.length - 1][0], P[P.length - 1][1]); }
      else for (let k = 1; k < P.length; k++) g.lineTo(P[k][0], P[k][1]);
      if (pl.closed) g.closePath();
      if (pl.fill && !isClear(pl.fill)) { g.fillStyle = pl.fill; g.fill(); }
      if (!isClear(pl.color)) { g.strokeStyle = pl.color; g.lineWidth = pl.width || 1; g.setLineDash(dash(pl.style, g.lineWidth)); g.stroke(); g.setLineDash([]); }
    }
    // boxes
    for (const b of R.boxes) {
      const bl1 = T2L(b.t1), bl2 = T2L(b.t2); if (bl1 === null || bl2 === null) continue;
      let x1 = X(bl1), x2 = X(bl2); const y1 = Y(b.top), y2 = Y(b.bottom);
      if (x1 === null || x2 === null || y1 === null || y2 === null) continue;
      const ext = String(b.extend || 'none');
      if (ext.includes('right') || ext.includes('both')) x2 = w;
      if (ext.includes('left') || ext.includes('both')) x1 = 0;
      if (b.bgcolor) { g.fillStyle = b.bgcolor; g.fillRect(Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1)); }
      if (b.border_color && (b.border_width ?? 1) > 0) {
        g.strokeStyle = b.border_color; g.lineWidth = b.border_width || 1; g.setLineDash(dash(b.border_style, g.lineWidth));
        g.strokeRect(Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1)); g.setLineDash([]);
      }
      if (b.text) { g.fillStyle = b.text_color || '#ddd'; g.font = '11px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(b.text, (x1 + x2) / 2, (y1 + y2) / 2); }
    }
    // lines
    for (const l of R.lines) {
      const sg = seg(l); if (!sg) continue;
      const [x1, y1, x2, y2] = sg;
      g.strokeStyle = l.color || '#2962ff'; g.lineWidth = l.width || 1; g.setLineDash(dash(l.style, g.lineWidth));
      g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke(); g.setLineDash([]);
    }
    // labels
    g.textBaseline = 'middle'; g.textAlign = 'center';
    for (const lb of R.labels) {
      const fpx = Math.max(9, Math.min(20, pinePx(lb.size) - 1)), lh = fpx + 2;
      g.font = `${lb.fromShape ? '600 ' : ''}${fpx}px sans-serif`;
      const lli = T2L(lb.t); if (lli === null || lli < lo || lli > hi) continue;
      const x = X(lli); if (x === null) continue;
      let price = lb.y;
      const bi = Math.round(lli);
      if (S.bars[bi] && (lb.yloc === 'ab' || lb.yloc === 'abovebar')) price = S.bars[bi].high;
      if (S.bars[bi] && (lb.yloc === 'bl' || lb.yloc === 'belowbar')) price = S.bars[bi].low;
      const y = Y(price); if (y === null) continue;
      const lines = String(lb.text || '').split('\n');
      const tw = Math.max(8, ...lines.map(t => g.measureText(t).width)) + 10, th = lines.length * lh + 6;
      const st = String(lb.style || '');
      let bx = x - tw / 2, by = y - th / 2;
      if (st.includes('label_down') || st.includes('arrowdown') || st.includes('triangledown')) by = y - th - 6;
      else if (st.includes('label_up') || st.includes('arrowup') || st.includes('triangleup')) by = y + 6;
      else if (st.includes('label_left')) bx = x + 6;
      else if (st.includes('label_right')) bx = x - tw - 6;
      const none = st.includes('none') || !lb.color || /#[0-9a-f]{6}00$/i.test(lb.color);
      if (!none) {
        g.fillStyle = lb.color; g.beginPath(); g.roundRect ? g.roundRect(bx, by, tw, th, 3) : g.rect(bx, by, tw, th); g.fill();
        g.beginPath();
        if (by < y - th / 2) { g.moveTo(x - 4, by + th); g.lineTo(x + 4, by + th); g.lineTo(x, y); }
        else if (by > y - th / 2) { g.moveTo(x - 4, by); g.lineTo(x + 4, by); g.lineTo(x, y); }
        g.fill();
      }
      g.fillStyle = lb.textcolor || (none ? lb.color || '#ddd' : '#fff');
      lines.forEach((t, k) => g.fillText(t, bx + tw / 2, by + 3 + lh / 2 + k * lh));
    }
  }
}
chart.timeScale().subscribeVisibleLogicalRangeChange(requestDraw);
// Pine tables are placed from the pane width: re-place them when the chart is resized (layout switch, chat panel, window)
let tablesTimer = 0;
new ResizeObserver(() => { requestDraw(); clearTimeout(tablesTimer); tablesTimer = setTimeout(renderTables, 60); }).observe($('chartWrap'));
for (const ev of ['mousemove', 'wheel', 'mouseup', 'mousedown']) chartEl.addEventListener(ev, requestDraw, { passive: true });

// ───────── tables (HTML) — Pine table.* : merges, text sizes, alignment, borders/frame, cell width/height in % of the pane ─────────
const PINE_PX = { auto: 11, tiny: 9, small: 11, normal: 13, large: 18, huge: 28 };
function pinePx(sz) { if (typeof sz === 'number' && sz > 0) return sz; const k = String(sz || 'auto').replace(/^size[._]/, '').toLowerCase(); return PINE_PX[k] || 11; }
const isClear = c => !c || c === 'transparent' || /^#[0-9a-f]{6}00$/i.test(c) || /^rgba\(.*,\s*0(\.0+)?\s*\)$/i.test(c);
const alignOf = (a, d) => { const k = String(a || '').toLowerCase(); return k.includes('left') ? 'left' : k.includes('right') ? 'right' : k.includes('top') ? 'top' : k.includes('bottom') ? 'bottom' : k.includes('center') ? (d === 'v' ? 'middle' : 'center') : (d === 'v' ? 'middle' : 'center'); };
function renderTables() {
  const host = $('tables'); host.innerHTML = '';
  const ph = chart.paneSize(0).height, pw = chart.timeScale().width();
  for (const s of S.scripts) {
    if (!s.visible || !s.result) continue;
    for (const t of s.result.tables) {
      const rows = t.cells || [];
      if (!rows.some(r => (r || []).some(c => c && c.text !== ''))) continue; // nothing to show yet
      const span = {}; // "r,c" → {cs, rs} for merge origins
      for (const m of t.merges || []) span[`${m.r0},${m.c0}`] = { cs: m.c1 - m.c0 + 1, rs: m.r1 - m.r0 + 1 };
      const covered = new Set();
      for (const m of t.merges || []) for (let r = m.r0; r <= m.r1; r++) for (let c = m.c0; c <= m.c1; c++) if (r !== m.r0 || c !== m.c0) covered.add(`${r},${c}`);
      const bw = Number(t.border_width) || 0, fw = Number(t.frame_width) || 0;
      const bc = !isClear(t.border_color) && bw ? `${bw}px solid ${t.border_color}` : 'none';
      const el = document.createElement('table'); el.className = 'pt';
      el.style.background = isClear(t.bgcolor) ? 'transparent' : t.bgcolor;
      el.style.border = fw && !isClear(t.frame_color) ? `${fw}px solid ${t.frame_color}` : 'none';
      el.innerHTML = rows.map((r, ri) => '<tr>' + (r || []).map((c, ci) => {
        if (covered.has(`${ri},${ci}`)) return '';
        const sp = span[`${ri},${ci}`]; const attr = sp ? `${sp.cs > 1 ? ` colspan="${sp.cs}"` : ''}${sp.rs > 1 ? ` rowspan="${sp.rs}"` : ''}` : '';
        if (!c) return `<td${attr} style="border:${bc}"></td>`;
        const st = [`color:${isClear(c.text_color) ? '#d1d4dc' : c.text_color}`, `background:${isClear(c.bgcolor) ? 'transparent' : c.bgcolor}`, `font-size:${pinePx(c.text_size)}px`,
          `text-align:${alignOf(c.text_halign, 'h')}`, `vertical-align:${alignOf(c.text_valign, 'v')}`, `border:${bc}`];
        if (Number(c.width) > 0) st.push(`width:${(c.width / 100 * pw).toFixed(0)}px`);
        if (Number(c.height) > 0) st.push(`height:${(c.height / 100 * ph).toFixed(0)}px`);
        return `<td${attr} style="${esc(st.join(';'))}">${esc(c.text).replace(/\n/g, '<br>')}</td>`;
      }).join('') + '</tr>').join('');
      const pos = String(t.position || 'top_right').replace(/^position[._]/, '');
      host.appendChild(el);
      const W = el.offsetWidth, H = el.offsetHeight;
      el.style.left = (pos.endsWith('left') ? 8 : pos.endsWith('center') ? (pw - W) / 2 : pw - W - 8) + 'px';
      el.style.top = (pos.startsWith('top') ? 30 : pos.startsWith('middle') ? (ph - H) / 2 : ph - H - 8) + 'px';
    }
  }
}

// ───────── legend ─────────
function renderLegend() {
  const el = $('legend'); el.innerHTML = '';
  for (const s of S.scripts) {
    const row = document.createElement('div');
    row.className = 'leg' + (s.id === S.selectedId ? ' sel' : '') + (s.visible ? '' : ' off');
    row.innerHTML = `<span class="nm" title="Выбрать для правки через Panda">${esc(s.name || 'Script')}</span>` +
      (s.error ? '<span class="err" title="ошибка">⚠</span>' : '') +
      `<button data-a="eye" title="Показать/скрыть">${s.visible ? '◉' : '○'}</button>` +
      `<button data-a="cfg" title="Настройки">⚙</button>` +
      (window.QLValidate && window.QLValidate.isStrategy(s) ? `<button data-a="val" title="Проверка стратегии">✓</button>` : '') +
      (window.QLRepaint ? `<button data-a="rp" title="Проверка перерисовки">⟲</button>` : '') +
      `<button data-a="code" title="Код">⟨/⟩</button>` +
      `<button data-a="del" title="Удалить">✕</button>`;
    row.querySelector('.nm').onclick = () => selectScript(S.selectedId === s.id ? null : s.id);
    row.querySelectorAll('button').forEach(b => b.onclick = async () => {
      const a = b.dataset.a;
      if (a === 'eye') { s.visible = !s.visible; saveScripts(); if (s.visible && !s.result) await runScript(s); renderAll(); }
      if (a === 'cfg') openInputs(s);
      if (a === 'val') window.QLValidate.openSetup(s);
      if (a === 'rp') window.QLRepaint.open(s);
      if (a === 'code') { selectScript(s.id); const P = PNL(); P && P.openEditor(s.id); }
      if (a === 'del') { S.scripts = S.scripts.filter(x => x !== s); if (S.selectedId === s.id) selectScript(null); saveScripts(); renderAll(); }
    });
    el.appendChild(row);
  }
}

// "Panda правит: …" above the chat input — the selected script of the ACTIVE chart (the chat works on that chart)
function renderEditChip() {
  if (EMBED) { try { window.parent.QLChatChip && window.parent.QLChatChip(); } catch { /* standalone */ } return; }
  const chip = $('editChip'); if (!chip) return;
  let C = null, a = null, cell = 0;
  try { C = chatTarget(); a = C.selected(); cell = C.info().cell; }
  catch { C = null; const s0 = S.scripts.find(x => x.id === S.selectedId); a = s0 ? { id: s0.id, name: s0.name } : null; } // boot: chat helpers not defined yet
  if (!a) { chip.classList.add('hidden'); return; }
  const n = cell ? ` <span class="muted">· ${esc(window.QLI18n ? window.QLI18n.t('график') : 'график')} ${cell + 1}</span>` : '';
  chip.innerHTML = `Panda правит: <b>${esc(a.name)}</b>${n} <button title="Снять выбор">✕</button>`; chip.classList.remove('hidden');
  chip.querySelector('button').onclick = () => { try { if (C) C.select(null); else selectScript(null); } catch { /* cell gone */ } renderEditChip(); };
}
if (!EMBED) { window.QLChatChip = () => renderEditChip(); window.addEventListener('ql:active', () => renderEditChip()); }
function selectScript(id) {
  if (S.agentPick && S.agentPick.id !== id) S.agentPick = null; // the user picked something else himself
  S.selectedId = id;
  const s = S.scripts.find(x => x.id === id);
  renderEditChip();
  renderLegend();
  window.dispatchEvent(new CustomEvent('ql:render'));
}

// ───────── inputs dialog ─────────
// ───────── indicator settings (TradingView-style): inputs + style tabs, groups, inline rows, tooltips, colour + opacity, live preview ─────────
const SWATCHES = ['#F23645', '#FF9800', '#FFEB3B', '#4CAF50', '#089981', '#00BCD4', '#2962FF', '#673AB7', '#9C27B0', '#E91E63', '#FFFFFF', '#B2B5BE', '#787B86', '#434651', '#131722'];
const colHex = v => {
  const t = String(v || '').trim(), m = t.match(/^#?([0-9a-f]{6})([0-9a-f]{2})?$/i);
  if (m) return { rgb: '#' + m[1].toUpperCase(), a: m[2] ? parseInt(m[2], 16) : 255 };
  const r = t.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(?:,\s*([\d.]+)\s*)?\)$/i);
  if (r) return { rgb: '#' + [r[1], r[2], r[3]].map(x => Math.min(255, +x).toString(16).padStart(2, '0')).join('').toUpperCase(), a: r[4] === undefined ? 255 : Math.round(Math.min(1, +r[4]) * 255) };
  return { rgb: '#2962FF', a: 255 };
};
const colStr = (rgb, a) => (rgb.toUpperCase() + (a >= 255 ? 'FF' : Math.max(0, Math.round(a)).toString(16).padStart(2, '0').toUpperCase()));
const colNorm = v => { const h = colHex(v); return colStr(h.rgb, h.a); };
const sameVal = (m, a, b) => m.type === 'color' ? colNorm(a) === colNorm(b) : String(a) === String(b);
const swatch = (attrs, v) => { const h = colHex(v); return `<button class="ind-sw" ${attrs} title="${esc(colStr(h.rgb, h.a))}"><i style="background:${h.rgb};opacity:${(h.a / 255).toFixed(2)}"></i></button>`; };
const paintSwatch = (sw, v) => { const h = colHex(v), i = sw.querySelector('i'); i.style.background = h.rgb; i.style.opacity = (h.a / 255).toFixed(2); sw.title = colStr(h.rgb, h.a); };
let indDlg = null;
function openInputs(s, tab) {
  const meta = (s.result && s.result.inputsMeta) || [];
  const plots = (s.result && s.result.series) || [];
  if (indDlg) indDlg.close(false);
  const before = JSON.parse(JSON.stringify(s.inputs || {})), beforeStyle = JSON.parse(JSON.stringify(s.style || {}));
  // key = Pine variable name (unique even when titles repeat or are empty); old saves keyed by title still load
  const keyOf = m => m.varId || m.id || m.title || m.name, si = s.inputs || {};
  const val = {}; meta.forEach((m, k) => { const a = keyOf(m), b = m.title || m.name; val[k] = a in si ? si[a] : (b && b in si) ? si[b] : m.defval; });
  const sty = JSON.parse(JSON.stringify(s.style || {}));
  const pdef = (sp, i) => ({ hide: false, color: colNorm(isClear(sp.color) ? (sp.data.find(d => d.c && !isClear(d.c)) || {}).c || sp.color : sp.color), width: Math.min(4, sp.linewidth || 1) });
  const pcur = (sp, i) => ({ ...pdef(sp, i), ...(sty[plotKey(sp, i)] || {}) });
  const ov = document.createElement('div'); ov.className = 'ind-ov';
  const dlg = document.createElement('div'); dlg.className = 'ind-dlg'; ov.appendChild(dlg); document.body.appendChild(ov);

  // ── inputs tab: group headers, inline groups share one row
  const rows = []; let lastGroup = null;
  meta.forEach((m, k) => {
    const g = m.group || '';
    if (g !== lastGroup) { if (g) rows.push({ group: g }); lastGroup = g; }
    const prev = rows[rows.length - 1];
    if (m.inline && prev && prev.items && prev.inline === m.inline && prev.group === g) prev.items.push(k);
    else rows.push({ items: [k], inline: m.inline || null, group: g });
  });
  const tip = m => m.tooltip ? `<span class="ind-tip" data-noi18n title="${esc(m.tooltip)}">ⓘ</span>` : '';
  const ctl = k => {
    const m = meta[k], v = val[k], label = esc(m.title || m.name);
    if (m.type === 'bool') return `<label class="ind-bool"><input type="checkbox" data-k="${k}" ${v ? 'checked' : ''}><span data-noi18n>${label}</span>${tip(m)}</label>`;
    let c;
    if (m.options && m.options.length) c = `<select data-noi18n data-k="${k}">${m.options.map(o => `<option ${String(o) === String(v) ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select>`;
    else if (m.type === 'int' || m.type === 'float' || m.type === 'price') c = `<input class="ind-num" type="text" inputmode="decimal" data-k="${k}" value="${esc(v)}">`;
    else if (m.type === 'color') c = swatch(`data-k="${k}"`, v);
    else if (m.type === 'text_area') c = `<textarea data-k="${k}" rows="3">${esc(v ?? '')}</textarea>`;
    else c = `<input type="text" data-k="${k}" value="${esc(v ?? '')}">`;
    return `<span class="ind-lbl"><span data-noi18n>${label}</span>${tip(m)}</span>${c}`;
  };
  const inputsBody = !meta.length ? '<div class="ind-empty">У скрипта нет input.* параметров.</div>' : rows.map(r => r.group !== undefined && !r.items
    ? `<div class="ind-grp" data-noi18n>${esc(r.group)}</div>`
    : `<div class="ind-row${r.items.length > 1 ? ' inl' : ''}">${r.items.map(k => `<div class="ind-cell${meta[k].type === 'bool' ? ' b' : ''}">${ctl(k)}</div>`).join('')}</div>`).join('');
  // ── style tab: one row per plot — visible, colour, width
  const styleBody = !plots.length ? '<div class="ind-empty">У скрипта нет линий plot().</div>' : plots.map((sp, i) => {
    const c = pcur(sp, i);
    return `<div class="ind-row" data-p="${i}"><label class="ind-bool"><input type="checkbox" data-pv="${i}" ${c.hide ? '' : 'checked'}><span data-noi18n>${esc(sp.title || 'Plot ' + (i + 1))}</span></label><span class="sp"></span>
      ${swatch(`data-pc="${i}"`, c.color)}<select class="ind-w" data-pw="${i}" title="Толщина">${[1, 2, 3, 4].map(w => `<option value="${w}" ${w === c.width ? 'selected' : ''}>${w}px</option>`).join('')}</select></div>`;
  }).join('');
  tab = tab === 'style' && plots.length ? 'style' : 'inputs';
  dlg.innerHTML = `<div class="ind-h"><b data-noi18n title="${esc(s.name)}">${esc(s.name)}</b><button class="ind-x" title="Закрыть (Esc)">✕</button></div>
    <div class="ind-tabs"><span data-t="inputs">Входные данные</span><span data-t="style">Стиль</span></div>
    <div class="ind-b" data-tb="inputs">${inputsBody}</div><div class="ind-b" data-tb="style">${styleBody}</div>
    <div class="ind-f"><button class="ind-btn" data-a="reset">По умолчанию</button><span class="sp"></span><button class="ind-btn" data-a="cancel">Отмена</button><button class="ind-btn pri" data-a="ok">ОК</button></div>`;
  const showTab = t => { tab = t; dlg.querySelectorAll('[data-t]').forEach(x => x.classList.toggle('on', x.dataset.t === t)); dlg.querySelectorAll('[data-tb]').forEach(x => { x.hidden = x.dataset.tb !== t; }); };
  dlg.querySelectorAll('[data-t]').forEach(x => { x.onclick = () => { closePop(); showTab(x.dataset.t); }; });
  showTab(tab);

  // ── live preview: inputs re-run the script (debounced), style only re-renders
  let tmr = null, dirty = false, chain = Promise.resolve();
  const rerun = () => (chain = chain.then(async () => { await runScript(s); renderAll(); }).catch(e => console.error(e)));
  const collect = () => { const o = {}; meta.forEach((m, k) => { if (!sameVal(m, val[k], m.defval)) o[keyOf(m)] = val[k]; }); return o; };
  const preview = () => { dirty = true; clearTimeout(tmr); tmr = setTimeout(() => { s.inputs = collect(); rerun(); }, 350); };
  const collectStyle = () => {
    const o = {};
    plots.forEach((sp, i) => {
      const key = plotKey(sp, i), d = pdef(sp, i), c = sty[key]; if (!c) return;
      const x = {}; if (c.hide) x.hide = true; if (c.color && colNorm(c.color) !== d.color) x.color = c.color; if (c.width && c.width !== d.width) x.width = c.width;
      if (Object.keys(x).length) o[key] = x;
    });
    return o;
  };
  const restyle = () => { s.style = collectStyle(); renderAll(); };
  const setStyle = (i, patch) => { const key = plotKey(plots[i], i); sty[key] = { ...(sty[key] || {}), ...patch }; restyle(); };
  const setNum = (el, k, v) => {
    const m = meta[k]; if (!Number.isFinite(v)) { el.classList.add('bad'); return; }
    if (m.minval !== undefined) v = Math.max(m.minval, v); if (m.maxval !== undefined) v = Math.min(m.maxval, v);
    if (m.type === 'int') v = Math.round(v);
    el.classList.remove('bad'); val[k] = v; preview();
  };
  dlg.querySelectorAll('[data-k]').forEach(el => {
    const k = +el.dataset.k, m = meta[k];
    if (el.classList.contains('ind-sw')) { el.onclick = e => { e.stopPropagation(); colorPop(el, 'k' + k, () => val[k], v => { val[k] = v; preview(); }); }; return; }
    if (el.type === 'checkbox') { el.onchange = () => { val[k] = el.checked; preview(); }; return; }
    if (el.classList.contains('ind-num')) {
      el.oninput = () => { const t = el.value.trim(); if (t === '' || t === '-') return; setNum(el, k, parseFloat(t.replace(',', '.'))); };
      el.onblur = () => { el.value = String(val[k]); el.classList.remove('bad'); };
      el.onkeydown = e => {
        if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
        e.preventDefault();
        const st = (m.step || (m.type === 'int' ? 1 : (Math.abs(+val[k]) < 1 ? 0.01 : 0.1))) * (e.shiftKey ? 10 : 1), dec = (String(st).split('.')[1] || '').length;
        const v = +(Number(val[k]) + (e.key === 'ArrowUp' ? st : -st)).toFixed(Math.max(dec, (String(val[k]).split('.')[1] || '').length));
        setNum(el, k, v); el.value = String(val[k]);
      };
      return;
    }
    el.oninput = el.onchange = () => { val[k] = el.value; preview(); };
  });
  dlg.querySelectorAll('[data-pv]').forEach(el => { el.onchange = () => { setStyle(+el.dataset.pv, { hide: !el.checked }); el.closest('.ind-row').classList.toggle('off', !el.checked); }; el.closest('.ind-row').classList.toggle('off', !el.checked); });
  dlg.querySelectorAll('[data-pw]').forEach(el => { el.onchange = () => setStyle(+el.dataset.pw, { width: +el.value }); });
  dlg.querySelectorAll('[data-pc]').forEach(el => { const i = +el.dataset.pc; el.onclick = e => { e.stopPropagation(); colorPop(el, 'p' + i, () => pcur(plots[i], i).color, v => setStyle(i, { color: v })); }; });

  // ── colour popover: palette, custom colour, opacity
  let pop = null;
  const closePop = () => { if (pop) { pop.el.remove(); pop = null; } };
  function colorPop(sw, id, get, set) {
    if (pop) { const same = pop.id === id; closePop(); if (same) return; }
    const h = colHex(get()), el = document.createElement('div'); el.className = 'ind-cp';
    el.innerHTML = `<div class="ind-pal">${SWATCHES.map(c => `<button data-c="${c}" style="background:${c}" class="${c === h.rgb ? 'on' : ''}"></button>`).join('')}</div>
      <div class="ind-cprow"><input type="color" value="${h.rgb.toLowerCase()}"><input class="ind-hex" type="text" value="${h.rgb}" spellcheck="false"></div>
      <div class="ind-cprow"><span class="muted">Непрозрачность</span><input type="range" min="0" max="100" value="${Math.round(h.a / 2.55)}"><b>${Math.round(h.a / 2.55)}%</b></div>`;
    dlg.appendChild(el); pop = { el, id };
    const r = sw.getBoundingClientRect(), dr = dlg.getBoundingClientRect();
    el.style.top = Math.max(8, Math.min(r.bottom - dr.top + 6, dr.height - el.offsetHeight - 8)) + 'px';
    el.style.left = Math.max(8, Math.min(r.right - dr.left - el.offsetWidth, dr.width - el.offsetWidth - 8)) + 'px';
    const apply = (rgb, a) => {
      const v = colStr(rgb, a); set(v); paintSwatch(sw, v);
      el.querySelector('input[type=color]').value = rgb.toLowerCase(); el.querySelector('.ind-hex').value = rgb;
      el.querySelectorAll('[data-c]').forEach(b => b.classList.toggle('on', b.dataset.c === rgb));
    };
    const cur = () => colHex(get());
    el.querySelectorAll('[data-c]').forEach(b => { b.onclick = () => apply(b.dataset.c, cur().a); });
    el.querySelector('input[type=color]').oninput = e => apply(e.target.value.toUpperCase(), cur().a);
    el.querySelector('.ind-hex').onchange = e => { const c = colHex(e.target.value); apply(c.rgb, cur().a); };
    el.querySelector('input[type=range]').oninput = e => { el.querySelector('b').textContent = e.target.value + '%'; apply(cur().rgb, e.target.value * 2.55); };
    el.onclick = e => e.stopPropagation();
  }
  dlg.addEventListener('click', closePop);
  dlg.querySelectorAll('.ind-b').forEach(b => b.addEventListener('scroll', closePop));

  // ── drag by the header
  const hd = dlg.querySelector('.ind-h');
  hd.onpointerdown = e => {
    if (e.target.closest('button')) return;
    const r = dlg.getBoundingClientRect(), ox = e.clientX - r.left, oy = e.clientY - r.top;
    dlg.style.position = 'fixed'; dlg.style.margin = '0'; hd.setPointerCapture(e.pointerId);
    hd.onpointermove = ev => { dlg.style.left = Math.max(0, Math.min(innerWidth - r.width, ev.clientX - ox)) + 'px'; dlg.style.top = Math.max(0, Math.min(innerHeight - 40, ev.clientY - oy)) + 'px'; };
    hd.onpointerup = () => { hd.onpointermove = null; };
  };

  const close = async apply => {
    clearTimeout(tmr); document.removeEventListener('keydown', onKey, true); ov.remove(); indDlg = null;
    if (apply) { s.inputs = collect(); s.style = collectStyle(); saveScripts(); if (dirty) await rerun(); else renderAll(); }
    else { s.style = beforeStyle; if (dirty) { s.inputs = before; await rerun(); } else renderAll(); }
  };
  const onKey = e => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); if (pop) closePop(); else close(false); }
    else if (e.key === 'Enter' && e.target.tagName !== 'TEXTAREA') { e.preventDefault(); close(true); }
  };
  document.addEventListener('keydown', onKey, true);
  dlg.querySelector('.ind-x').onclick = () => close(false);
  dlg.querySelector('[data-a="cancel"]').onclick = () => close(false);
  dlg.querySelector('[data-a="ok"]').onclick = () => close(true);
  // «По умолчанию»: resets both tabs in place, the window stays open
  dlg.querySelector('[data-a="reset"]').onclick = () => {
    closePop();
    const hadInputs = meta.some((m, k) => !sameVal(m, val[k], m.defval));
    meta.forEach((m, k) => { val[k] = m.defval; });
    dlg.querySelectorAll('[data-k]').forEach(el => {
      const v = val[+el.dataset.k];
      if (el.classList.contains('ind-sw')) paintSwatch(el, v);
      else if (el.type === 'checkbox') el.checked = !!v;
      else { el.value = v ?? ''; el.classList.remove('bad'); }
    });
    Object.keys(sty).forEach(k => delete sty[k]);
    plots.forEach((sp, i) => {
      const d = pdef(sp, i);
      const cb = dlg.querySelector(`[data-pv="${i}"]`); cb.checked = true; cb.closest('.ind-row').classList.remove('off');
      paintSwatch(dlg.querySelector(`[data-pc="${i}"]`), d.color); dlg.querySelector(`[data-pw="${i}"]`).value = String(d.width);
    });
    restyle();
    if (hadInputs || Object.keys(before).length) preview();
  };
  ov.addEventListener('mousedown', e => { if (e.target === ov) close(true); });
  indDlg = { close };
}

// ───────── toolbar ─────────
async function setChart(symbol, interval, opt = {}) {
  const newSym = symbol ? symbol.toUpperCase() : S.symbol;
  if (interval && !symbol && S.bars.length) { const r = chart.timeScale().getVisibleLogicalRange();
    if (r && r.to < S.bars.length - 2) { const c = Math.round((r.from + r.to) / 2); const bi = S.bars[Math.max(0, Math.min(S.bars.length - 1, c))]; if (bi) S.keepView = { centerTime: bi.time, span: r.to - r.from }; } }
  const symChanged = newSym !== S.symbol, tfChanged = !!interval && interval !== S.interval;
  const rp = S.replay && S.bars.length ? { tEnd: S.bars[S.bars.length - 1].time + barSec(S.bars) } : null; // replay survives a TF/symbol switch
  if (rp) { S.replay = null; S.keepView = null; }
  S.symbol = newSym; if (interval) S.interval = interval;
  store.set(K('ql.symbol'), S.symbol); store.set(K('ql.interval'), S.interval);
  if (!opt.remote) { if (symChanged) syncPost({ t: 'sym', symbol: S.symbol }); if (tfChanged) syncPost({ t: 'tf', interval: S.interval }); }
  S.keptRange = null;
  await loadBars();
  if (rp && S.bars.length) { // resume at the last bar of the new series that was already closed at the replay cursor
    const sec = barSec(S.bars); let i = S.bars.length - 1;
    while (i > 0 && S.bars[i].time + sec > rp.tEnd) i--;
    await replayStart(Math.max(1, i)); window.dispatchEvent(new CustomEvent('ql:replay', { detail: { reason: 'reload' } })); return;
  }
  await runAll();
  if (S.keptRange) { chart.timeScale().setVisibleLogicalRange(S.keptRange); S.keptRange = null; } // indicator re-render can reset the view
}

// ───────── replay: reveal history bar by bar; scripts re-run on the revealed bars only (no look-ahead) ─────────
S.replay = null; // { full: all loaded bars, idx: index of the last revealed bar }
function barSec(bars) { let m = Infinity; for (let i = 1; i < Math.min(bars.length, 60); i++) m = Math.min(m, bars[i].time - bars[i - 1].time); return Number.isFinite(m) && m > 0 ? m : 60; }
let runBusy = false, runPending = false;
async function runAllCoalesced() { // during play: never queue more than one re-run behind the current one
  if (runBusy) { runPending = true; return; }
  runBusy = true;
  try { do { runPending = false; await runAll(); } while (runPending); } finally { runBusy = false; }
}
async function replayStart(idx) {
  const full = S.replay ? S.replay.full : S.bars.slice();
  if (full.length < 3) return false;
  stopStream();
  idx = Math.max(1, Math.min(full.length - 2, idx | 0));
  S.replay = { full, idx };
  S.bars = full.slice(0, idx + 1);
  setVolumeData(); applyCandles();
  chart.timeScale().scrollToRealTime();
  updateStatus('Replay'); window.dispatchEvent(new Event('ql:data'));
  await runAllCoalesced();
  return true;
}
function replayStep(n = 1) {
  const R = S.replay; if (!R) return 0;
  let k = 0;
  while (k < n && R.idx < R.full.length - 1) { R.idx++; const b = R.full[R.idx]; S.bars.push(b); updateMainBar(); volume.update({ time: b.time, value: b.volume, color: volColor(b) }); k++; }
  if (k) { updateStatus('Replay'); runAllCoalesced(); window.dispatchEvent(new CustomEvent('ql:replaybar', { detail: { bars: R.full.slice(R.idx - k + 1, R.idx + 1) } })); }
  return k;
}
async function replayStop() { if (!S.replay) return; S.replay = null; await loadBars(); await runAll(); }

// ───────── multi-chart sync (symbol / interval / crosshair / time) between cells of one tab ─────────
const MC_DEFAULT = { layout: '1', sync: { symbol: false, interval: false, cross: true, time: false, draw: true } };
const mcCfg = () => { const c = store.get('ql.mc', {}) || {}; return { ...MC_DEFAULT, ...c, sync: { ...MC_DEFAULT.sync, ...(c.sync || {}) } }; };
const bus = ('BroadcastChannel' in window) ? new BroadcastChannel('ql.sync') : null;
function syncPost(m) { if (bus && mcCfg().layout !== '1') bus.postMessage({ ...m, mc: MC_ID, cell: CELL, symbolOf: S.symbol }); }
let remoteUntil = 0; // ignore our own range/crosshair echoes while applying a remote update
S.hot = false; // pointer is over this chart → this cell is the one the user drives
// clicking a chart makes it the active one for the drawing toolbar (capture phase: before the drawing tools see the click)
window.addEventListener('pointerdown', e => {
  if (!e.target || !e.target.closest || !e.target.closest('#chartWrap')) return;
  try { const M = EMBED ? window.parent.QLMulti : window.QLMulti; if (M && M.setActive) M.setActive(CELL); } catch { /* standalone */ }
}, true);
$('chartWrap').addEventListener('pointerenter', () => { S.hot = true; });
$('chartWrap').addEventListener('pointerleave', () => { S.hot = false; if (mcCfg().sync.cross) syncPost({ t: 'cross', time: null }); });
function barAtOrBefore(t) {
  const b = S.bars; if (!b.length || t < b[0].time) return null;
  let lo = 0, hi = b.length - 1;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (b[mid].time <= t) lo = mid; else hi = mid - 1; }
  return b[lo];
}
let crossRaf = 0, crossMsg = null;
chart.subscribeCrosshairMove(p => {
  if (!S.hot || Date.now() < remoteUntil || !mcCfg().sync.cross) return;
  crossMsg = p && p.time !== undefined && p.point ? { t: 'cross', time: p.time, price: candles.coordinateToPrice(p.point.y) } : { t: 'cross', time: null };
  if (!crossRaf) crossRaf = requestAnimationFrame(() => { crossRaf = 0; if (crossMsg) syncPost(crossMsg); });
});
let rangeRaf = 0;
chart.timeScale().subscribeVisibleLogicalRangeChange(() => {
  if (!S.hot || Date.now() < remoteUntil || !mcCfg().sync.time || rangeRaf) return;
  rangeRaf = requestAnimationFrame(() => { rangeRaf = 0; const r = chart.timeScale().getVisibleRange(); if (r) syncPost({ t: 'time', from: r.from, to: r.to }); });
});
if (bus) bus.onmessage = ev => {
  const m = ev.data; if (!m || m.mc !== MC_ID || m.cell === CELL) return;
  const sc = mcCfg().sync;
  if (m.t === 'sym' && sc.symbol && m.symbol !== S.symbol) setChart(m.symbol, null, { remote: true });
  else if (m.t === 'tf' && sc.interval && m.interval !== S.interval) setChart(null, m.interval, { remote: true });
  else if (m.t === 'cross' && sc.cross && !S.hot) {
    remoteUntil = Date.now() + 80;
    const b = m.time === null ? null : barAtOrBefore(m.time);
    if (!b) chart.clearCrosshairPosition();
    else chart.setCrosshairPosition(m.symbolOf === S.symbol && Number.isFinite(m.price) ? m.price : b.close, b.time, candles);
  } else if (m.t === 'time' && sc.time && !S.hot && S.bars.length) {
    remoteUntil = Date.now() + 150;
    try { chart.timeScale().setVisibleRange({ from: m.from, to: m.to }); } catch { /* range outside loaded data */ }
  }
};
$('barsSel').onchange = e => { S.limit = +e.target.value; store.set(K('ql.limit'), S.limit); setChart(null, null); };

// ───────── chat ─────────
const msgs = $('messages');
const PI = { // panel icons (18×18)
  bell: '<svg viewBox="0 0 18 18" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M4.5 12.5V8a4.5 4.5 0 019 0v4.5l1.2 1.5H3.3z"/><path d="M7.3 15.5a1.8 1.8 0 003.4 0"/></svg>',
  chart: '<svg viewBox="0 0 18 18" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M2 5V2h3M13 2h3v3M16 13v3h-3M5 16H2v-3"/><circle cx="9" cy="9" r="2.5"/><path d="M3.5 9S5.5 5 9 5s5.5 4 5.5 4-2 4-5.5 4-5.5-4-5.5-4z"/></svg>',
  indicator: '<svg viewBox="0 0 18 18" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M2 2v14h14"/><path d="M5 12l3-4 3 2 4-6"/></svg>',
  strategy: '<svg viewBox="0 0 18 18" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"><circle cx="9" cy="9" r="6.5"/><path d="M9 1v3.5M9 13.5V17M1 9h3.5M13.5 9H17"/></svg>',
  fix: '<svg viewBox="0 0 18 18" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M11.5 2.5a3.5 3.5 0 00-3.3 4.6L2.5 12.8a1.4 1.4 0 002 2l5.7-5.7a3.5 3.5 0 004.6-3.3l-2 .9-1.9-1.9z"/></svg>',
  screenshot: '<svg viewBox="0 0 18 18" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="3" width="14" height="12" rx="2"/><circle cx="6.5" cy="7" r="1.3"/><path d="M16 12l-4-4-7 7"/></svg>',
  video: '<svg viewBox="0 0 18 18" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><rect x="1.5" y="3.5" width="15" height="11" rx="3"/><path d="M7.5 6.8v4.4L11.3 9z" fill="currentColor"/></svg>',
  research: '<svg viewBox="0 0 18 18" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M7 2h4M7.5 2v5L3.5 14a1.3 1.3 0 001.1 2h8.8a1.3 1.3 0 001.1-2L10.5 7V2"/><path d="M5.2 11h7.6"/></svg>',
  brainstorm: '<svg viewBox="0 0 18 18" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M6.5 13.5h5M7 16h4M9 2a5 5 0 00-3 9c.6.5 1 1.2 1 2h4c0-.8.4-1.5 1-2a5 5 0 00-3-9z"/></svg>',
  image: '<svg viewBox="0 0 18 18" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="3" width="14" height="12" rx="2"/><circle cx="6.5" cy="7" r="1.3"/><path d="M16 12l-4-4-7 7"/></svg>',
  code: '<svg viewBox="0 0 18 18" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M6 5L2 9l4 4M12 5l4 4-4 4"/></svg>',
  refresh: '<svg viewBox="0 0 18 18" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M15 9a6 6 0 11-1.8-4.3M15 2.5v3.5h-3.5"/></svg>',
};
// ── Panda start screen: task chips + examples (our own set, tuned for gold / crypto traders)
const IDEAS = [
  'Средний дневной ход: докуда цена обычно доходит от открытия дня',
  'Гистограмма волатильности по часам UTC: когда рынок двигается сильнее всего',
  'Как часто снимают максимум прошлого дня и возвращаются обратно — со статистикой',
  'Панель тренда по четырём таймфреймам в углу графика',
  'Уровни открытия Азии, Лондона и Нью-Йорка на каждый день',
  'Фильтр «тренд или боковик», который можно добавить к любой стратегии',
  'Свечи больше 2 ATR и что цена делает после них',
  'Как часто в крипте закрывается гэп понедельника',
  'Пробой первого часа Лондона — с честной статистикой без подгонки',
  'Поглощения у локальных экстремумов и результат через 5 баров',
  'Внутренний бар с объёмом выше среднего: стоит ли это торговать',
  'Отклонение цены от VWAP в ATR — где рынок перегрет',
];
const TASKS = {
  look: { name: 'Разбор графика', icon: 'chart', snap: true, ex: [
    'Где сейчас ближайшие поддержка и сопротивление? Нарисуй их',
    'Какой тренд на H4, H1 и M15 и совпадают ли они между собой?',
    'Что цена делала за последнюю неделю и где был самый сильный импульс?'],
    ph: ['Например: где ближайшая сильная поддержка?', 'Например: нарисуй зоны, от которых цена отскакивала чаще всего'] },
  build: { name: 'Индикатор', icon: 'indicator', ex: [
    'Отмечай свечи, которые закрываются за пределами вчерашнего диапазона',
    'EMA 20 и EMA 50 — и зелёный фон, пока быстрая выше медленной',
    'Метка, когда RSI выходит из перепроданности, а цена выше EMA 200'],
    ph: ['Опишите индикатор, например: уровни максимума и минимума прошлой недели', 'Например: подсвечивай свечи с объёмом в 2 раза выше среднего'] },
  test: { name: 'Бэктест', icon: 'strategy', ex: [
    'Проверь на истории: покупка при возврате выше EMA 50, стоп 1 ATR, цель 2R',
    'В какую сессию пробой утреннего диапазона даёт лучший результат?',
    'Оцени честно: не подогнана ли эта стратегия под историю?'],
    ph: ['Опишите правила входа и выхода — проверю их на истории', 'Например: продажа от максимума Азии со стопом 1.5 ATR'] },
  alert: { name: 'Сигнал в Telegram', icon: 'bell', ex: [
    'Сигнал, когда цена закрывается выше максимума прошлого дня',
    'Сообщай, когда RSI на H1 опускается ниже 25',
    'Пересечение EMA 9 и EMA 21, но только в лондонскую сессию'],
    ph: ['Опишите условие сигнала — сделаю alert и подскажу, как включить Watch', 'Например: цена коснулась EMA 200 на H1'] },
  code: { name: 'Код', icon: 'fix', prefix: true, ex: [
    'Найди и исправь ошибку в этом скрипте:',
    'Переведи этот скрипт на Pine v6:',
    'Есть ли здесь перерисовка или заглядывание в будущее?',
    'Объясни простыми словами, что считает этот код:'],
    ph: ['Вставьте Pine-код и напишите, что с ним сделать'] },
  pic: { name: 'По картинке', icon: 'screenshot', needImage: true, ex: [
    'Собери похожий индикатор по этому скриншоту',
    'Что за инструмент на картинке и как он, скорее всего, считается?'],
    ph: ['Приложите картинку (＋ или Ctrl+V) и напишите, что повторить'] },
  research: { name: 'Исследование', icon: 'research', ex: [
    'Найди идею входа на этом символе и таймфрейме: 3–5 разных логик, каждую проверь честно',
    'Есть ли перевес у пробоя азиатского диапазона по сравнению с откатом к EMA? Проверь обе идеи',
    'Исследуй, работает ли возврат к VWAP внутри дня на золоте'],
    ph: ['Опишите цель исследования — Panda сформулирует несколько идей и проверит каждую', 'Например: найди логику входа с перевесом на XAUUSD H1'] },
  search: { name: 'Автопоиск', icon: 'strategy', search: true, ex: [
    'Найди трендовую стратегию на этом графике: пробой или откат по тренду',
    'Найди стратегию возврата к среднему для внутридневной торговли',
    'Найди стратегию на пробой после сжатия волатильности'],
    ph: ['Опишите, какие стратегии искать — дальше откроется план автопоиска: время, число попыток, критерии', 'Например: трендовые идеи на золоте H1'] },
  video: { name: 'Из видео', icon: 'video', prefix: true, ex: [
    'Разбери стратегию из этого видео, сделай индикатор и проверь её честно: ',
    'Сделай индикатор точно как в этом видео: ',
    'Работает ли стратегия из этого видео на этом графике? Проверь честно: '],
    ph: ['Вставьте ссылку на видео YouTube — Panda разберёт правила, сделает индикатор и честно проверит стратегию', 'Например: https://youtu.be/… — стратегия с EMA и RSI'] },
  ideas: { name: 'Идеи', icon: 'brainstorm', ideas: true, ex: [],
    ph: ['Например: какие инструменты помогут торговать золото внутри дня?'] },
};
const TASK_ORDER = ['look', 'build', 'test', 'research', 'search', 'video', 'alert', 'code', 'pic', 'ideas'];
const LEGACY_TASK = { chart: 'look', indicator: 'build', strategy: 'test', fix: 'code', screenshot: 'pic', brainstorm: 'ideas' };
let curTask = store.get('ql.task', 'build'); if (!TASKS[curTask]) curTask = 'build';
let ideasOffset = 0, phIdx = 0, examplesOpen = true;
S.attach = [];

function setEmpty(empty) { $('chatPanel').classList.toggle('empty', empty); }

// ───────── Panda sidebar: collapse / expand (button, rail click, Ctrl+\) ─────────
function setChatCollapsed(c, { save = true, focus = true } = {}) {
  const p = $('chatPanel'); if (!p || EMBED) return;
  if (POP.panel) { focusChatWin(); return; } // chat is in its own window
  const was = p.classList.contains('collapsed'); if (was === c) return;
  p.classList.toggle('collapsed', c);
  if (save) store.set('ql.chat.collapsed', c);
  setTimeout(() => window.dispatchEvent(new Event('resize')), 260); // after the width transition
  if (!c && focus) setTimeout(() => $('prompt').focus(), 200);
}
if (!EMBED) {
  const p = $('chatPanel');
  p.classList.add('no-anim');
  if (store.get('ql.chat.collapsed', false)) p.classList.add('collapsed');
  requestAnimationFrame(() => requestAnimationFrame(() => p.classList.remove('no-anim')));
  $('chatCollapseBtn').onclick = () => setChatCollapsed(true);
  $('chatRail').onclick = () => setChatCollapsed(false);
  window.addEventListener('keydown', e => {
    if ((e.ctrlKey || e.metaKey) && !e.altKey && e.code === 'Backslash') { e.preventDefault(); setChatCollapsed(!$('chatPanel').classList.contains('collapsed')); }
  });
}
// ───────── chat width (drag the right border) and text size (A− / A+) ─────────
const CHAT_FS = [12, 13, 14, 15, 16, 17, 18, 19];
const clampChatW = w => Math.round(Math.max(320, Math.min(w, 1000, window.innerWidth - 480)));
if (!EMBED) {
  const p = $('chatPanel'), rz = $('chatResizer');
  let fs = store.get('ql.chat.fs', 13); if (!CHAT_FS.includes(fs)) fs = 13;
  const applyFs = () => { p.style.setProperty('--chat-fs', fs + 'px'); $('chatFsDown').disabled = fs <= CHAT_FS[0]; $('chatFsUp').disabled = fs >= CHAT_FS[CHAT_FS.length - 1]; };
  const stepFs = d => { fs = CHAT_FS[Math.max(0, Math.min(CHAT_FS.length - 1, CHAT_FS.indexOf(fs) + d))]; store.set('ql.chat.fs', fs); applyFs(); };
  applyFs();
  $('chatFsDown').onclick = () => stepFs(-1); $('chatFsUp').onclick = () => stepFs(1);
  const setW = w => { if (w) p.style.setProperty('--chat-w', clampChatW(w) + 'px'); else p.style.removeProperty('--chat-w'); };
  setW(store.get('ql.chat.w', 0));
  rz.addEventListener('pointerdown', e => {
    if (e.button !== 0) return; e.preventDefault();
    rz.setPointerCapture(e.pointerId); rz.classList.add('drag'); p.classList.add('no-anim'); document.body.classList.add('resizing-chat');
    const right = p.getBoundingClientRect().right; let w = p.offsetWidth, raf = 0; // Panda is docked on the right: the handle is its left edge
    const mv = ev => { w = clampChatW(right - ev.clientX); if (!raf) raf = requestAnimationFrame(() => { raf = 0; setW(w); window.dispatchEvent(new Event('resize')); }); };
    const up = () => {
      rz.removeEventListener('pointermove', mv); rz.removeEventListener('pointerup', up); rz.removeEventListener('pointercancel', up);
      rz.classList.remove('drag'); p.classList.remove('no-anim'); document.body.classList.remove('resizing-chat');
      store.set('ql.chat.w', w); window.dispatchEvent(new Event('resize'));
    };
    rz.addEventListener('pointermove', mv); rz.addEventListener('pointerup', up); rz.addEventListener('pointercancel', up);
  });
  rz.addEventListener('dblclick', () => { store.set('ql.chat.w', 0); setW(0); window.dispatchEvent(new Event('resize')); });
  window.addEventListener('resize', () => { if (!rz.classList.contains('drag') && !POP.panel) setW(store.get('ql.chat.w', 0)); });
}

// ───────── Panda in its own window ─────────
// The chat panel (DOM + listeners) moves into a same-origin popup; this page keeps running it, so chart actions,
// cards and scripts work exactly as before. Closing the popup (or the ⧉ button) moves the panel back.
const desk = window.pandichDesktop;
const tPop = x => (window.QLI18n ? window.QLI18n.t(x) : x);
const winBounds = w => { try { return { x: w.screenX, y: w.screenY, w: w.outerWidth, h: w.outerHeight }; } catch { return null; } };
function focusChatWin() { if (desk && desk.focusChat) desk.focusChat().catch(() => { /* no window */ }); else try { POP.win && POP.win.focus(); } catch { /* closed */ } }
function focusMain() { if (desk && desk.focusMain) desk.focusMain().catch(() => { /* hidden */ }); else try { window.focus(); } catch { /* ignore */ } }
function popOutChat() {
  if (EMBED) return;
  if (POP.panel) { dockChat(true); return; }
  if (POP.win && !POP.win.closed) { focusChatWin(); return; }
  const b = store.get('ql.chat.pop', null);
  const W = b ? b.w : Math.max(440, Math.min(640, $('chatPanel').offsetWidth + 60)), H = b ? b.h : Math.min(window.screen.availHeight - 60, 920);
  const lang = (window.QLI18n && window.QLI18n.lang) || 'ru';
  const w = window.open(`/chat.html?lang=${lang}`, 'pandaChat', `popup=yes,width=${W},height=${H}` + (b ? `,left=${b.x},top=${b.y}` : ''));
  if (!w) { addMsg('err', '⚠ ' + esc(tPop('Не удалось открыть отдельное окно: всплывающие окна заблокированы. Разрешите их для этой страницы.'))); return; }
  POP.win = w;
  const t0 = Date.now();
  const iv = setInterval(() => {
    let d = null; try { d = w.document; } catch { /* navigating */ }
    if (w.closed || Date.now() - t0 > 15000) {
      clearInterval(iv);
      if (POP.win === w && !POP.panel) {
        POP.win = null; const timedOut = !w.closed; try { w.close(); } catch { /* gone */ }
        if (timedOut) addMsg('err', '⚠ ' + esc(tPop('Отдельное окно открылось, но чат в него не перенёсся. Чат остаётся здесь — сообщите разработчику.')));
      }
      return;
    }
    if (d && d.readyState === 'complete' && d.getElementById('chatHost')) { clearInterval(iv); attachPop(w); }
  }, 50);
}
function attachPop(w) {
  const d = w.document, p = $('chatPanel');
  const ph = document.createElement('div'); ph.className = 'chat-popped';
  ph.title = 'Panda открыта в отдельном окне — нажмите, чтобы перейти к ней';
  ph.innerHTML = `${$('chatExpandBtn').innerHTML}<span class="chat-rail-label">Panda ⧉</span><button class="icon-btn pop-back" title="Вернуть Panda в это окно"><svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="1.8" y="2.5" width="12.4" height="11" rx="2"/><path d="M6 2.5v11M8.9 6.2L10.8 8l-1.9 1.8"/></svg></button>`;
  ph.onclick = e => { if (e.target.closest('.pop-back')) dockChat(true); else focusChatWin(); };
  p.parentNode.insertBefore(ph, p);
  POP.ph = ph; POP.panel = p;
  p.classList.add('popped'); p.classList.remove('collapsed');
  d.getElementById('chatHost').appendChild(p); // adopts the panel (listeners stay attached)
  document.body.classList.add('chat-out');
  $('chatPopBtn').title = 'Вернуть Panda в окно графика';
  d.addEventListener('click', e => { if (!$('composer').contains(e.target)) $('plusMenu').classList.add('hidden'); });
  d.addEventListener('keydown', e => { if ((e.ctrlKey || e.metaKey) && !e.altKey && e.code === 'Backslash') { e.preventDefault(); focusMain(); } });
  w.addEventListener('pagehide', () => dockChat(false));
  POP.poll = setInterval(() => { if (w.closed) dockChat(false); }, 600);
  POP.bounds = setInterval(() => { const b = winBounds(w); if (b && b.w > 200 && b.h > 200) store.set('ql.chat.pop', b); }, 2000);
  setTimeout(() => window.dispatchEvent(new Event('resize')), 30);
  const cb = $('chatBody'); cb.scrollTop = cb.scrollHeight;
  setTimeout(() => { try { $('prompt').focus(); } catch { /* ignore */ } }, 60);
}
function dockChat(closeWin) {
  const w = POP.win, p = POP.panel;
  POP.win = null; if (!p) return;
  clearInterval(POP.poll); clearInterval(POP.bounds);
  const b = w && !w.closed ? winBounds(w) : null; if (b && b.w > 200 && b.h > 200) store.set('ql.chat.pop', b);
  POP.ph.replaceWith(p); // back into this document
  POP.ph = null; POP.panel = null;
  p.classList.remove('popped'); store.set('ql.chat.collapsed', false);
  document.body.classList.remove('chat-out');
  $('chatPopBtn').title = 'Открыть Panda в отдельном окне (на второй монитор)';
  if (closeWin && w && !w.closed) try { w.close(); } catch { /* gone */ }
  setTimeout(() => window.dispatchEvent(new Event('resize')), 30);
  const cb = $('chatBody'); cb.scrollTop = cb.scrollHeight;
}
if (!EMBED) {
  $('chatPopBtn').onclick = popOutChat;
  window.addEventListener('pagehide', () => { if (POP.win && !POP.win.closed) try { POP.win.close(); } catch { /* gone */ } });
  // a dialog opened from the detached chat (report, settings, inputs…) appears here — bring this window to the front
  const DLG = '.ind-ov,.ob-ov,.rp-modal,.lib-modal:not(.hidden),.ss-modal:not(.hidden)';
  new MutationObserver(muts => {
    if (!POP.panel) return;
    for (const m of muts) {
      const els = m.type === 'childList' ? [...m.addedNodes] : [m.target];
      if (els.some(el => el.nodeType === 1 && el.parentNode === document.body && el.matches(DLG))) { focusMain(); return; }
    }
  }).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
} else { const pb = $('chatPopBtn'); if (pb) pb.remove(); }
function addMsg(cls, html) {
  setEmpty(false);
  const d = document.createElement('div'); d.className = 'msg ' + cls; d.innerHTML = html; msgs.appendChild(d);
  $('chatBody').scrollTop = $('chatBody').scrollHeight; return d;
}
function setBusy(b) { S.busy = b; $('sendBtn').disabled = b; $('stopBtn').classList.toggle('hidden', !b); }

// ── task chips + examples
function renderTasks() {
  const t = TASKS[curTask];
  $('tasks').innerHTML = TASK_ORDER.map(k => `<button class="task ${k === curTask ? 'on' : ''}" data-task="${k}"><span class="pi">${PI[TASKS[k].icon]}</span>${TASKS[k].name}</button>`).join('');
  $('tasks').querySelectorAll('.task').forEach(b => b.onclick = () => {
    if (b.dataset.task === curTask) examplesOpen = !examplesOpen; else { curTask = b.dataset.task; store.set('ql.task', curTask); examplesOpen = true; phIdx = 0; }
    renderTasks();
  });
  let items = t.ex.map(x => ({ text: x }));
  if (t.ideas) items = [{ text: 'Посмотри на мой график и предложи три идеи индикатора именно под него', snap: true }]
    .concat([0, 1, 2].map(i => ({ text: IDEAS[(ideasOffset + i) % IDEAS.length] })));
  const ex = $('examples');
  ex.classList.toggle('closed', !examplesOpen);
  ex.innerHTML = `<div class="ex-h">Например:${t.ideas ? `<button class="ex-more" id="exMore" title="Другие идеи">${PI.refresh} ещё</button>` : ''}</div>` +
    items.map((it, i) => `<button class="ex" data-i="${i}">${esc(it.text)}</button>`).join('');
  ex.querySelectorAll('.ex[data-i]').forEach(b => b.onclick = () => useExample(items[+b.dataset.i]));
  const more = $('exMore'); if (more) more.onclick = () => { ideasOffset = (ideasOffset + 3) % IDEAS.length; renderTasks(); };
  updatePlaceholder();
}
function updatePlaceholder() { const ph = TASKS[curTask].ph; $('prompt').placeholder = ph[phIdx % ph.length]; }
setInterval(() => { if (!$('prompt').value && document.activeElement !== $('prompt')) { phIdx++; updatePlaceholder(); } }, 6000);

async function useExample(it) {
  const t = TASKS[curTask];
  const T = (window.QLI18n && window.QLI18n.t) || (x => x), text = T(it.text);
  if (t.prefix) { const p = $('prompt'); p.value = text + '\n'; p.focus(); p.setSelectionRange(p.value.length, p.value.length); autoGrow(); return; }
  if (t.needImage && !S.attach.some(a => a.kind === 'image')) { S.pendingText = text; $('fileImg').click(); return; }
  send(text, { snap: !!(it.snap || t.snap) });
}
document.addEventListener('click', e => {
  if (!$('composer').contains(e.target)) $('plusMenu').classList.add('hidden');
});

// ── attachments
function renderAttach() {
  const el = $('attachments');
  el.innerHTML = S.attach.map((a, i) => a.kind === 'image'
    ? `<div class="att"><img src="${a.dataUrl}" alt=""><span>${esc(a.label)}</span><button data-i="${i}" title="Убрать">✕</button></div>`
    : `<div class="att file"><span class="pi">${PI.code}</span><span>${esc(a.name)}</span><button data-i="${i}" title="Убрать">✕</button></div>`).join('');
  el.querySelectorAll('button').forEach(b => b.onclick = () => { S.attach.splice(+b.dataset.i, 1); renderAttach(); });
}
function chartSnapshot() {
  const base = chart.takeScreenshot(true, false);
  const c = document.createElement('canvas'); c.width = base.width; c.height = base.height;
  const g = c.getContext('2d'); g.drawImage(base, 0, 0);
  for (const id of ['overlay', 'drawlayer']) { const el = document.getElementById(id); if (el && el.width) g.drawImage(el, 0, 0); }
  const k = base.width / Math.max(1, $('chart').clientWidth);
  g.fillStyle = 'rgba(19,20,22,.8)'; g.fillRect(0, 0, 460 * k, 26 * k);
  g.fillStyle = '#e6e7ea'; g.font = `${13 * k}px sans-serif`; g.textBaseline = 'middle';
  g.fillText(`${S.symbol} · ${S.interval} · ${S.srcLabel || ''} · ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC`, 8 * k, 13 * k);
  return downscale(c, 1600);
}
function downscale(canvas, maxW) {
  if (canvas.width <= maxW) return canvas.toDataURL('image/jpeg', 0.88);
  const r = maxW / canvas.width, c = document.createElement('canvas'); c.width = maxW; c.height = Math.round(canvas.height * r);
  c.getContext('2d').drawImage(canvas, 0, 0, c.width, c.height); return c.toDataURL('image/jpeg', 0.88);
}
function readImageFile(file) {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => { const img = new Image(); img.onload = () => { const c = document.createElement('canvas'); c.width = img.width; c.height = img.height; c.getContext('2d').drawImage(img, 0, 0); resolve(downscale(c, 1800)); }; img.onerror = reject; img.src = fr.result; };
    fr.onerror = reject; fr.readAsDataURL(file);
  });
}
async function addImages(files) {
  for (const f of files) { if (!/^image\//.test(f.type)) continue; try { S.attach.push({ kind: 'image', label: f.name || 'скриншот', dataUrl: await readImageFile(f) }); } catch (e) { log('image: ' + e.message); } }
  renderAttach();
  if (S.pendingText && S.attach.some(a => a.kind === 'image')) { const p = $('prompt'); p.value = S.pendingText; S.pendingText = null; p.focus(); autoGrow(); }
}
$('plusBtn').onclick = e => { e.stopPropagation(); $('plusMenu').classList.toggle('hidden'); };
$('plusMenu').querySelectorAll('.pi[data-icon]').forEach(sp => sp.innerHTML = PI[sp.dataset.icon]);
$('plusMenu').querySelectorAll('button').forEach(b => b.onclick = () => {
  $('plusMenu').classList.add('hidden');
  if (b.dataset.act === 'snap') { S.attach.push({ kind: 'image', label: `${S.symbol} ${S.interval}`, dataUrl: chartSnapshot(), chart: true }); renderAttach(); }
  if (b.dataset.act === 'img') $('fileImg').click();
  if (b.dataset.act === 'pine') $('filePine').click();
});
$('fileImg').onchange = e => { addImages([...e.target.files]); e.target.value = ''; };
$('filePine').onchange = e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  const fr = new FileReader(); fr.onload = () => { S.attach.push({ kind: 'pine', name: f.name, text: String(fr.result).slice(0, 60000) }); renderAttach(); }; fr.readAsText(f);
};
$('prompt').addEventListener('paste', e => { const files = [...(e.clipboardData?.files || [])].filter(f => /^image\//.test(f.type)); if (files.length) { e.preventDefault(); addImages(files); } });
$('chatPanel').addEventListener('dragover', e => { e.preventDefault(); });
$('chatPanel').addEventListener('drop', e => { e.preventDefault(); const files = [...(e.dataTransfer?.files || [])]; addImages(files.filter(f => /^image\//.test(f.type)));
  const pine = files.find(f => /\.(pine|txt)$/i.test(f.name)); if (pine) { const fr = new FileReader(); fr.onload = () => { S.attach.push({ kind: 'pine', name: pine.name, text: String(fr.result).slice(0, 60000) }); renderAttach(); }; fr.readAsText(pine); } });

// ── composer: autogrow, Tab to accept placeholder, voice input
function autoGrow() { const p = $('prompt'); p.style.height = 'auto'; p.style.height = Math.min(180, p.scrollHeight) + 'px'; $('tabHint').classList.toggle('hidden', !!p.value); }
$('prompt').addEventListener('input', autoGrow);
$('prompt').addEventListener('keydown', e => {
  if (e.key === 'Tab' && !e.target.value) { e.preventDefault(); e.target.value = e.target.placeholder; autoGrow(); return; }
  if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send($('prompt').value); }
});
(() => {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  const btn = $('micBtn');
  // Desktop app (Electron): Chromium's speech service needs Google keys that Electron doesn't have → use OS dictation instead
  if (/Electron\//.test(navigator.userAgent)) {
    const hint = /Mac/.test(navigator.platform) ? 'дважды нажми Fn (диктовка macOS)' : 'нажми Win+H (голосовой ввод Windows)';
    btn.title = `Голосовой ввод: ${hint}`;
    btn.onclick = () => { const p = $('prompt'); p.focus(); p.placeholder = `Голосовой ввод: ${hint} — текст появится здесь`; log(`Голосовой ввод в приложении: ${hint}`); };
    return;
  }
  if (!SR) { btn.classList.add('hidden'); return; }
  let rec = null, baseText = '';
  btn.onclick = () => {
    if (rec) { rec.stop(); return; }
    rec = new SR(); rec.lang = 'ru-RU'; rec.interimResults = true; rec.continuous = true;
    baseText = $('prompt').value ? $('prompt').value + ' ' : '';
    rec.onresult = ev => { let t = ''; for (let i = 0; i < ev.results.length; i++) t += ev.results[i][0].transcript; $('prompt').value = baseText + t; autoGrow(); };
    rec.onend = () => { rec = null; btn.classList.remove('rec'); };
    rec.onerror = ev => { log('Голосовой ввод: ' + ev.error); };
    rec.start(); btn.classList.add('rec');
  };
})();

async function applyAgentScript(targetRef, name, code, result) {
  let s = S.scripts.find(x => x.id === targetRef.id);
  if (!s) { s = { id: newId(), name, code, inputs: {}, visible: true }; S.scripts.push(s); targetRef.id = s.id; }
  s.name = name || s.name; s.code = code; s.visible = true; s.result = result; s.error = null;
  saveScripts();
  // result computed on another chart (agent switched symbol/TF mid-turn) → recompute on the current one
  if (!result || result.symbol !== S.symbol || result.interval !== S.interval || result.limit !== S.bars.length) await runScript(s);
  renderAll();
  const P = PNL(); P && P.onScriptChanged(s);
}

// destructive buttons ask on the button itself: the first click arms it («Точно удалить?» for 3 s), the second one acts — no system dialog
window.QLArm = (btn, text) => {
  if (!btn) return true;
  if (btn.dataset.armed === '1') { btn.dataset.armed = ''; return true; }
  const old = btn.innerHTML; btn.dataset.armed = '1'; btn.classList.add('armed');
  btn.textContent = window.QLI18n ? window.QLI18n.t(text || 'Точно удалить?') : (text || 'Точно удалить?');
  setTimeout(() => { if (btn.dataset.armed === '1') { btn.dataset.armed = ''; btn.classList.remove('armed'); btn.innerHTML = old; } }, 3000);
  return false;
};
// the right-panel rail (Pine editor, object tree) lives in the main window and works on the active chart
function PNL() { try { return EMBED ? window.parent.QLPanels : window.QLPanels; } catch { return null; } }
// every chart (main page and each multi-chart cell) exposes this: Panda works on the ACTIVE chart, the chat lives in the main window
const CELL_API = {
  info: () => ({ symbol: S.symbol, interval: S.interval, limit: S.limit, cell: CELL, replayUntil: S.replay && S.bars.length ? S.bars[S.bars.length - 1].time : null }),
  selected: () => { const a = S.scripts.find(x => x.id === S.selectedId); return a ? { id: a.id, name: a.name, code: a.code } : null; },
  scriptsBrief: () => S.scripts.map(x => ({ name: x.name, visible: x.visible })),
  scriptsList: () => S.scripts.map(x => ({ id: x.id, name: x.name, code: x.code })),
  script: id => S.scripts.find(x => x.id === id) || null,
  drawings: () => { try { return window.QLDraw ? window.QLDraw.list() : []; } catch { return []; } },
  snapshot: () => chartSnapshot(),
  applyScript: (ref, name, code, result) => applyAgentScript(ref, name, code, result),
  setChart: (sym, tf) => setChart(sym, tf),
  draw: items => { if (window.QLDraw) for (const it of items) window.QLDraw.add(it.type, it.pts, it.style); },
  drawClear: () => { if (window.QLDraw) window.QLDraw.removeAgent(); },
  select: id => selectScript(id),
  // Panda's `replay`: N bars back or a UTC time (seconds) on this chart
  replayAt: ({ back, t }) => {
    const R = window.QLReplay; if (!R || !S.bars.length) return false;
    let idx = back != null ? S.bars.length - 1 - back : S.bars.findIndex(b => b.time >= t);
    if (idx < 0) idx = back != null ? 0 : S.bars.length - 1;
    R.startAt(Math.max(1, Math.min(S.bars.length - 2, idx))); return true;
  },
};
window.QLCell = CELL_API;
const chatTarget = () => {
  if (EMBED) return CELL_API;
  try { const w = window.QLMulti && window.QLMulti.activeWin && window.QLMulti.activeWin(); if (w && w.QLCell) return w.QLCell; } catch { /* cell not ready */ }
  return CELL_API;
};

const YT_LINK = /(?:youtube\.com\/(?:watch|shorts|live)|youtu\.be\/)/i;
async function send(text, opts = {}) {
  text = (text || '').trim();
  if ((!text && !S.attach.length) || S.busy) return;
  if (!text) text = ((window.QLI18n && window.QLI18n.t) || (x => x))(curTask === 'pic' ? 'Собери похожий индикатор по этой картинке' : 'Посмотри на вложение');
  // a YouTube link always gets a fresh chat: an old conversation makes Panda reuse an earlier (possibly wrong) formalisation
  if (YT_LINK.test(text) && msgs.querySelector('.msg')) { await newChat(); addMsg('note', esc(tPop('Новый чат: видео разбирается с нуля. Прошлый разговор — в истории.'))); }
  // «Автопоиск»: the request opens the search plan (time, attempts, criteria); nothing goes to Panda's chat
  if (curTask === 'search' && window.QLSearch) {
    const C0 = chatTarget(), files = S.attach.filter(a => a.kind === 'pine').map(a => ({ name: a.name, code: a.text }));
    S.attach = []; renderAttach(); $('prompt').value = ''; autoGrow();
    window.QLSearch.plan(text, C0.info(), { selected: C0.selected(), chart: C0.scriptsList ? C0.scriptsList() : [], files }); return;
  }
  const atts = S.attach.slice(); S.attach = []; renderAttach();
  const C = chatTarget(), CI = C.info(), local = C === CELL_API;
  if ((opts.snap || TASKS[curTask].snap) && !atts.some(a => a.chart)) { try { atts.unshift({ kind: 'image', label: `${CI.symbol} ${CI.interval}`, dataUrl: C.snapshot(), chart: true }); } catch (e) { log('snapshot: ' + e.message); } }
  $('prompt').value = ''; autoGrow();
  const thumbs = atts.map(a => a.kind === 'image' ? `<img class="mthumb" src="${a.dataUrl}" title="${esc(a.label)}">` : `<span class="mfile">${PI.code} ${esc(a.name)}</span>`).join('');
  addMsg('user', (thumbs ? `<div class="matt">${thumbs}</div>` : '') + esc(text));
  let fullText = text;
  for (const a of atts) if (a.kind === 'pine') fullText += `\n\n[Attached file ${a.name}]\n\`\`\`pine\n${a.text}\n\`\`\``;
  const active = C.selected();
  const target = { id: active ? active.id : null };
  if (!local) addMsg('note', esc(`${tPop('Panda работает с активным графиком')} ${CI.cell + 1}: ${CI.symbol} ${CI.interval}`));
  const statusEl = addMsg('status', 'Думаю');
  // the running step + how long the turn has been going (a long video check can take 10+ minutes)
  const T = x => (window.QLI18n ? window.QLI18n.t(x) : x);
  const t0 = Date.now(); let stText = T('Думаю');
  const turnChecks = [];
  const stTick = setInterval(() => { if (statusEl.isConnected) statusEl.textContent = `${stText} · ${mmss(Date.now() - t0)}`; }, 1000);
  setBusy(true);
  const ctrl = new AbortController(); S.abort = ctrl;
  const drawings = C.drawings();
  try {
    const r = await fetch('/api/chat', {
      method: 'POST', headers: { 'content-type': 'application/json' }, signal: ctrl.signal,
      body: JSON.stringify({ sessionId: S.sessionId, text: fullText, mode: curTask, lang: (window.QLI18n && window.QLI18n.lang) || 'ru', model: $('modelSel').value, symbol: CI.symbol, interval: CI.interval, limit: CI.limit, replayUntil: CI.replayUntil || null,
        activeScript: active ? { name: active.name, code: active.code } : null,
        images: atts.filter(a => a.kind === 'image').map(a => ({ label: a.chart ? `snapshot of the user's chart ${CI.symbol} ${CI.interval}` : a.label, dataUrl: a.dataUrl })),
        chartState: { scripts: C.scriptsBrief(), drawings: drawings.slice(0, 60) } }),
    });
    const reader = r.body.getReader(); const dec = new TextDecoder(); let buf = '';
    for (;;) {
      const { value, done } = await reader.read(); if (done) break;
      buf += dec.decode(value, { stream: true });
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i); buf = buf.slice(i + 1);
        if (!line.trim()) continue;
        let ev; try { ev = JSON.parse(line); } catch { continue; }
        if (ev.type === 'status') { stText = T(ev.text.replace(/…$/, '')); statusEl.textContent = `${stText} · ${mmss(Date.now() - t0)}`; }
        else if (ev.type === 'stats') { window.dispatchEvent(new CustomEvent('ql:win', { detail: 'panda' })); const cc = checksCard(S.chatChecks = (S.chatChecks || []).concat(turnChecks)); if (cc && turnChecks.length) msgs.insertBefore(cc, statusEl); msgs.insertBefore(statsLine(ev), statusEl); }
        else if (ev.type === 'text') { msgs.insertBefore(Object.assign(document.createElement('div'), { className: 'msg ai', innerHTML: md(ev.text) }), statusEl); }
        else if (ev.type === 'run') {
          const d = document.createElement('details'); d.className = 'run ' + (ev.ok ? 'ok' : 'bad');
          d.innerHTML = `<summary>▶ запуск на графике: <b>${ev.ok ? 'OK' : 'ошибка'}</b></summary><pre>${esc(ev.summary)}</pre>`;
          msgs.insertBefore(d, statusEl); log(ev.summary.split('\n')[0]);
        }
        else if (ev.type === 'preview' || ev.type === 'script') await C.applyScript(target, ev.name, ev.code, ev.result);
        else if (ev.type === 'chart') await C.setChart(ev.symbol, ev.interval);
        else if (ev.type === 'video') msgs.insertBefore(videoCard(ev.video), statusEl);
        else if (ev.type === 'ytdlp-missing') msgs.insertBefore(ytdlpCard(), statusEl);
        else if (ev.type === 'research' && window.QLValidate) { const c = window.QLValidate.researchCard(ev.research); if (!c.isConnected) msgs.insertBefore(c, statusEl); }
        if (ev.type === 'validation' && ev.report) turnChecks.push({ k: 'validation', verdict: ev.report.verdict });
        else if (ev.type === 'repaint' && ev.report) turnChecks.push({ k: 'repaint', verdict: ev.report.verdict });
        else if (ev.type === 'crosscheck' && ev.report) turnChecks.push({ k: 'crosscheck', verdict: ev.report.verdict });
        else if (ev.type === 'examples' && ev.report) turnChecks.push({ k: 'examples', verdict: ev.report.verdict });
        else if (ev.type === 'forward' && ev.test) turnChecks.push({ k: 'forward', verdict: ev.test.verdict, state: ev.test.state });
        if (ev.type === 'validation' && window.QLValidate) msgs.insertBefore(window.QLValidate.chatCard(ev.report, target.id && local ? S.scripts.find(x => x.id === target.id) : null), statusEl);
        else if (ev.type === 'forward' && window.QLForward) msgs.insertBefore(window.QLForward.chatCard(ev.test), statusEl);
        else if (ev.type === 'crosscheck') msgs.insertBefore(crosscheckCard(ev.report), statusEl);
        else if (ev.type === 'examples') msgs.insertBefore(examplesCard(ev.report), statusEl);
        else if (ev.type === 'video-frames') watchVideo(ev, txt => { stText = txt; if (statusEl.isConnected) statusEl.textContent = txt; });
        else if (ev.type === 'repaint' && window.QLRepaint) msgs.insertBefore(window.QLRepaint.chatCard(ev.report, target.id && local ? S.scripts.find(x => x.id === target.id) : null), statusEl);
        else if (ev.type === 'draw') C.draw(ev.items);
        else if (ev.type === 'replay') { try { C.replayAt(ev); } catch (e) { log('replay: ' + e.message); } }
        else if (ev.type === 'layout') { try { store.set('ql.mc', { ...mcCfg(), layout: ev.layout }); window.QLMulti && window.QLMulti.apply(); } catch (e) { log('layout: ' + e.message); } }
        else if (ev.type === 'watch') { addMsg('note', esc(`🔔 ${tPop('Сигнал Watch включён')}: ${ev.watch.name} · ${ev.watch.symbol} ${ev.watch.interval}`)); window.dispatchEvent(new CustomEvent('ql:watch')); }
        else if (ev.type === 'draw-clear') C.drawClear();
        else if (ev.type === 'error') {
          const el = Object.assign(document.createElement('div'), { className: 'msg err', textContent: '⚠ ' + ev.text });
          if (ev.diag && window.QLSettings) { const b = Object.assign(document.createElement('button'), { className: 'st-chatbtn', textContent: 'Проверить подключение' }); b.onclick = () => window.QLSettings.open(); el.appendChild(b); }
          msgs.insertBefore(el, statusEl);
        }
        $('chatBody').scrollTop = $('chatBody').scrollHeight;
      }
    }
  } catch (e) {
    if (e.name !== 'AbortError') addMsg('err', '⚠ ' + esc(e.message));
  } finally {
    clearInterval(stTick); statusEl.remove(); setBusy(false); S.abort = null;
    if (target.id) { try { C.select(target.id); S.agentPick = { C, id: target.id }; } catch { /* cell closed */ } }
  }
}
$('sendBtn').onclick = () => send($('prompt').value);
$('stopBtn').onclick = () => S.abort && S.abort.abort();
async function newChat() {
  await api('/api/reset', { sessionId: S.sessionId });
  S.sessionId = 'sess-' + Math.random().toString(36).slice(2); store.set('ql.session', S.sessionId);
  msgs.innerHTML = ''; setEmpty(true); examplesOpen = true; renderTasks(); S.chatChecks = [];
  // a script Panda selected in the previous chat must not be silently rewritten by the next request (a user's own pick stays)
  if (S.agentPick) { try { const p = S.agentPick; if (p.C.selected() && p.C.selected().id === p.id) p.C.select(null); } catch { /* cell gone */ } S.agentPick = null; renderEditChip(); }
}
$('newChatBtn').onclick = newChat;
renderTasks(); autoGrow();
// one place for the whole check of a strategy: edge, repainting, portability, the author's examples, forward test
const CHECK_KINDS = [['validation', 'Перевес (бэктест)'], ['repaint', 'Перерисовка'], ['crosscheck', 'Переносимость'], ['examples', 'Примеры автора'], ['forward', 'Форвард-тест']];
function checksCard(evs) {
  const T = x => (window.QLI18n ? window.QLI18n.t(x) : x);
  const last = {}; for (const e of evs) if (e && CHECK_KINDS.some(([k]) => k === e.k)) last[e.k] = e;
  if (Object.keys(last).length < 2) return null;
  const tone = c => /^(no|bad|crit|repaint|future|lookahead|opposite|far)/.test(c || '') ? 'bad' : /^(ok|clean|pass|forward|portable|match|good)/.test(c || '') ? 'ok' : 'mid';
  const rows = CHECK_KINDS.map(([k, name]) => {
    const e = last[k]; if (!e) return `<tr><td>${esc(T(name))}</td><td class="muted">${esc(T('не запускалась'))}</td></tr>`;
    const v = e.verdict || {}, title = typeof v === 'string' ? v : (v.title || v.code || e.state || '—');
    return `<tr><td>${esc(T(name))}</td><td class="ck-${tone(typeof v === 'string' ? v : v.code)}">${esc(title)}</td></tr>`;
  }).join('');
  const el = document.createElement('div'); el.className = 'checks-card';
  el.innerHTML = `<div class="ck-h">${esc(T('Сводка проверок стратегии'))}</div><table>${rows}</table>`;
  return el;
}
// what a Panda turn spent: time, turns, tool calls by kind, the longest step, refused commands
function mmss(ms) { const s = Math.max(0, Math.round(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; }
function statsLine(e) {
  const T = x => (window.QLI18n ? window.QLI18n.t(x) : x);
  const tools = Object.entries(e.tools || {}).sort((a, b) => b[1] - a[1]);
  const parts = [`⏱ ${mmss(e.ms)}`];
  if (e.turns) parts.push(`${T('ходов')}: ${e.turns}`);
  if (tools.length) parts.push(tools.slice(0, 6).map(([k, n]) => `${k} ×${n}`).join(', '));
  if (e.longest && e.longest.ms >= 60000) parts.push(`${T('дольше всего')}: ${!e.longest.name || e.longest.name === 'think' ? T('обдумывание') : e.longest.name} ${mmss(e.longest.ms)}`);
  if (e.denied) parts.push(`${T('отказано в командах')}: ${e.denied}`);
  const el = Object.assign(document.createElement('div'), { className: 'msg-stats', textContent: parts.join(' · ') });
  el.setAttribute('data-noi18n', '');
  el.title = [e.tokens ? `${T('токенов')}: ${e.tokens.toLocaleString()}` : '', Number.isFinite(e.costUsd) ? `${T('оценка расхода Claude')}: $${e.costUsd.toFixed(2)}` : ''].filter(Boolean).join('\n');
  return el;
}
// a stored chat (journal) → the same markup as live messages
function restoreChat(events, opts = {}) {
  msgs.innerHTML = '';
  for (const e of events || []) {
    if (e.k === 'user') addMsg('user', (e.images ? `<div class="matt muted">🖼 × ${e.images}</div>` : '') + esc(e.text));
    else if (e.k === 'ai') addMsg('ai', md(e.text));
    else if (e.k === 'run') { const d = document.createElement('details'); d.className = 'run ' + (e.ok ? 'ok' : 'bad'); d.innerHTML = `<summary>▶ запуск на графике: <b>${e.ok ? 'OK' : 'ошибка'}</b></summary><pre>${esc(e.summary)}</pre>`; msgs.appendChild(d); }
    else if (e.k === 'error') addMsg('err', '⚠ ' + esc(e.text));
    else if (e.k === 'validation' && window.QLJournal) msgs.appendChild(window.QLJournal.validationCard(e));
    else if (e.k === 'research' && window.QLJournal) msgs.appendChild(window.QLJournal.researchCard(e));
    else if (e.k === 'crosscheck') msgs.appendChild(crosscheckCard(e));
    else if (e.k === 'examples') msgs.appendChild(examplesCard(e));
    else if (e.k === 'stats') {
      // the summary after a turn that ran checks: everything checked in the chat up to here
      const i = events.indexOf(e), prevStats = events.map(x => x.k).lastIndexOf('stats', i - 1);
      const ranNow = events.slice(prevStats + 1, i).some(x => CHECK_KINDS.some(([k]) => k === x.k));
      const cc = ranNow ? checksCard(events.slice(0, i)) : null; if (cc) msgs.appendChild(cc);
      msgs.appendChild(statsLine(e));
    }
  }
  S.chatChecks = (events || []).filter(x => CHECK_KINDS.some(([k]) => k === x.k));
  setEmpty(!msgs.children.length);
  if (!opts.keepScroll) $('chatBody').scrollTop = $('chatBody').scrollHeight;
}
window.QLChat = {
  restore: restoreChat,
  continueChat(id, events) { S.sessionId = id; store.set('ql.session', id); restoreChat(events); setChatCollapsed(false, { focus: false }); },
  prefill(text, mode) { setChatCollapsed(false, { focus: false }); const tk = LEGACY_TASK[mode] || mode; if (tk && TASKS[tk]) { curTask = tk; store.set('ql.task', curTask); renderTasks(); } const p = $('prompt'); p.value = text; autoGrow(); p.focus(); p.setSelectionRange(p.value.length, p.value.length); },
};

async function loadSymbols() {
  try {
    const j = await api('/api/symbols');
    S.symbols = j; window.dispatchEvent(new CustomEvent('ql:symbols'));
    if (!j.mt5.ready) log('MT5: ' + (j.mt5.error || 'недоступен') + ' — доступны только крипто-символы Binance');
    else log(`MT5 подключён: ${j.mt5.server}, ${j.mt5.symbols.length} символов, смещение сервера ${j.mt5.offsetHours}ч${j.mt5.offsetKnown ? '' : ' (не определено — рынок закрыт?)'}`);
  } catch (e) { log('symbols: ' + e.message); }
}

// ───────── boot ─────────
setInterval(() => { $('clock').textContent = new Date().toISOString().slice(11, 19) + ' UTC'; }, 1000);
(async () => {
  const cfg = await api('/api/config');
  const names = { sonnet: 'Авто (Sonnet)', opus: 'Opus', haiku: 'Haiku' };
  $('modelSel').innerHTML = cfg.models.map(m => `<option value="${m}" ${m === cfg.defaultModel ? 'selected' : ''}>${names[m] || m}</option>`).join('');
  $('backendBadge').textContent = (cfg.backend === 'api' ? 'AI: API-ключ' : 'AI: подписка Claude (Claude Code)') + (cfg.mock ? ' · MOCK-данные' : '');
  $('barsSel').value = String(S.limit);
  applyScale();
  loadSymbols();
  await loadBars();
  if (!S.scripts.length && (FRESH || EMBED) && !store.get(K('ql.scripts'), null)) { // only the very first start: an emptied chart / layout stays empty
    S.scripts.push({ id: newId(), name: 'EMA 50', code: '//@version=6\nindicator("EMA 50", overlay=true)\nlen = input.int(50, "Период", minval=1)\nplot(ta.ema(close, len), "EMA", color=color.orange, linewidth=2)\n', inputs: {}, visible: true });
    saveScripts();
  }
  await runAll();
})();
if (!EMBED) window.QLHub = QLHub;
// ───────── YouTube cards in the chat ─────────
const trI = x => (window.QLI18n ? window.QLI18n.t(x) : x);
// ───────── watching a video for Panda: decode the downloaded file in a hidden <video>, find the moments where the picture changes,
// and post JPEG key frames back to the server (Panda reads them as images). Works in the desktop app and in Chrome — no ffmpeg.
async function watchVideo(ev, status) {
  const post = b => fetch('/api/video/frames', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: ev.token, ...b }) });
  const v = document.createElement('video');
  v.muted = true; v.preload = 'auto'; v.playsInline = true;
  Object.assign(v.style, { position: 'fixed', left: '-10000px', top: '0', width: '320px', height: '180px', opacity: '0', pointerEvents: 'none' });
  document.body.appendChild(v);
  const wait = (name, ms) => new Promise((res, rej) => {
    const t = setTimeout(() => { cleanup(); rej(new Error(`${name}: timeout`)); }, ms);
    const ok = () => { cleanup(); res(); }, bad = () => { cleanup(); rej(new Error(`видео не декодируется (код ${v.error ? v.error.code : '?'})`)); };
    const cleanup = () => { clearTimeout(t); v.removeEventListener(name, ok); v.removeEventListener('error', bad); };
    v.addEventListener(name, ok); v.addEventListener('error', bad);
  });
  try {
    v.src = ev.url; await wait('loadedmetadata', 60000);
    const dur = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : (ev.duration || 0);
    if (!(dur > 0)) throw new Error('у видео нет длительности');
    const seek = async t => { const x = Math.min(Math.max(0, t), Math.max(0, dur - 0.05)); if (Math.abs(v.currentTime - x) < 0.01) return; const p = wait('seeked', 20000); v.currentTime = x; await p; };
    // pass 1 — cheap scan: how much the picture changes between samples
    const n = Math.max(8, Math.min(dur <= 90 ? Math.ceil(dur * 2) : 240, 400)), step = dur / n;
    const sc = document.createElement('canvas'); sc.width = 48; sc.height = 27;
    const sx = sc.getContext('2d', { willReadFrequently: true });
    let prev = null; const diffs = [];
    for (let i = 0; i < n; i++) {
      const t = (i + 0.5) * step; await seek(t);
      sx.drawImage(v, 0, 0, 48, 27); const d = sx.getImageData(0, 0, 48, 27).data;
      let sum = 0; if (prev) for (let k = 0; k < d.length; k += 4) sum += Math.abs(d[k] - prev[k]) + Math.abs(d[k + 1] - prev[k + 1]) + Math.abs(d[k + 2] - prev[k + 2]);
      diffs.push({ t, s: sum }); prev = d;
      if (i % 4 === 0) status(`Смотрю видео: ${Math.round((i + 1) / n * 100)}%`);
    }
    // choose: chapter starts, the biggest changes (a moment after the change), then even coverage; keep a minimum gap
    const max = Math.max(4, Math.min(24, ev.max || 20)), gap = Math.max(0.8, dur / (max * 2.5)), pick = [];
    const add = t => { if (t >= 0 && t <= dur && pick.length < max && pick.every(p => Math.abs(p - t) >= gap)) pick.push(t); };
    for (const c of ev.chapters || []) add(c + 2);
    for (const x of diffs.slice(1).sort((a, b) => b.s - a.s)) { if (pick.length >= Math.round(max * 0.7)) break; add(Math.min(dur, x.t + Math.min(0.5, step))); }
    for (let k = 0; k < max * 3 && pick.length < max; k++) add(((k % max) + 0.5) * dur / max + (k >= max ? step / 2 : 0));
    pick.sort((a, b) => a - b);
    // pass 2 — full-size frames
    const W = Math.min(1280, v.videoWidth || 1280), H = Math.round(W * ((v.videoHeight || 720) / (v.videoWidth || 1280)));
    const cv = document.createElement('canvas'); cv.width = W; cv.height = H; const cx = cv.getContext('2d');
    for (let i = 0; i < pick.length; i++) {
      await seek(pick[i]); cx.drawImage(v, 0, 0, W, H);
      await post({ t: pick[i], dataUrl: cv.toDataURL('image/jpeg', 0.85) });
      status(`Смотрю видео: кадр ${i + 1}/${pick.length}`);
    }
    await post({ done: true });
  } catch (e) {
    log('video frames: ' + e.message);
    try { await post({ done: true, error: e.message }); } catch { /* server gone */ }
  } finally { v.removeAttribute('src'); try { v.load(); } catch { /* ignore */ } v.remove(); }
}

// ───────── author's examples card: does the script take the trades the author shows? ─────────
function examplesCard(rep) {
  const d = document.createElement('div'); d.className = 'xc-card';
  const ST = { match: ['совпало', 'ok'], near: ['рядом', 'mid'], far: ['далеко', 'bad'], opposite: ['наоборот', 'bad'], missed: ['не взяла', 'bad'], nodata: ['нет данных', 'na'] };
  const v = rep.verdict || { code: 'na', title: '—', text: '' }, vc = { ok: 'ok', partial: 'mid', bad: 'bad', na: 'na' }[v.code] || 'na';
  const num = x => (x === null || x === undefined || !Number.isFinite(+x)) ? '—' : String(+(+x).toPrecision(6));
  const tm = t => new Date(t * 1000).toISOString().slice(5, 16).replace('T', ' ');
  const arrow = dir => dir === 'short' ? '▼' : '▲';
  const rows = (rep.rows || []).map(r => {
    const [lab, cls] = ST[r.status] || ST.nodata;
    const au = `${arrow(r.dir)} ${num(r.entry)}<div class="muted" data-noi18n>${esc(r.time || '')}</div>`;
    const fo = r.found ? `${arrow(r.dir)} ${num(r.found.entry)}<div class="muted" data-noi18n>${tm(r.found.time)} UTC</div>` : '—';
    return `<tr><td>${esc(r.id)}${r.frame ? ` <span class="muted">[${esc(r.frame)}]</span>` : ''}</td><td data-noi18n>${esc(r.symbol || '')} ${esc(r.tf || '')}</td><td>${au}</td><td>${fo}</td><td><span class="xc-st ${cls}"${r.error ? ` title="${esc(r.error)}"` : ''}>${lab}</span></td></tr>`;
  }).join('');
  const clk = Number.isFinite(rep.clockOffsetH) ? `<div class="xc-note">Часы на графике автора ≈ UTC${rep.clockOffsetH >= 0 ? '+' : ''}${rep.clockOffsetH}.</div>` : '';
  d.innerHTML = `<div class="xc-h"><b>Примеры автора</b><span class="xc-v ${vc}">${esc(v.title)}</span></div><div class="xc-sub">${esc(v.text)}</div>`
    + `<div class="md-tw"><table class="md-t"><thead><tr><th>Пример</th><th>Рынок</th><th>Автор</th><th>Стратегия</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>`
    + clk + `<div class="xc-note">Проверяет, правильно ли поняты правила, а не прибыльность: примеры автор выбирал сам.</div>`;
  return d;
}

// ───────── portability card: the same frozen script on other markets / timeframes ─────────
function crosscheckCard(rep) {
  const d = document.createElement('div'); d.className = 'xc-card';
  const ST = { plus: ['в плюсе', 'ok'], zero: ['около нуля', 'mid'], minus: ['в минусе', 'bad'], few: ['мало сделок', 'na'], error: ['нет данных', 'na'] };
  const v = rep.verdict || { code: 'na', title: '—', text: '' }, vc = { yes: 'ok', no: 'bad', mixed: 'mid', na: 'na' }[v.code] || 'na';
  const num = (x, k = 2) => (x === null || x === undefined || !Number.isFinite(+x)) ? '—' : (+x).toFixed(k);
  const rows = (rep.rows || []).map(r => {
    const [lab, cls] = ST[r.status] || ST.error;
    const sym = r.symbol && String(r.symbol).toUpperCase() !== r.market ? ` <span class="muted">${esc(r.symbol)}</span>` : '';
    return `<tr><td>${esc(r.market)}${sym}</td><td>${esc(r.interval)}</td><td>${r.error ? '—' : r.n}</td><td>${r.error ? '—' : num(r.win * 100, 0) + '%'}</td><td>${r.error ? '—' : num(r.pf)}</td><td>${r.error ? '—' : (r.netPct >= 0 ? '+' : '') + num(r.netPct, 1) + '%'}</td><td><span class="xc-st ${cls}"${r.error ? ` title="${esc(r.error)}"` : ''}>${lab}</span></td></tr>`;
  }).join('');
  d.innerHTML = `<div class="xc-h"><b>Переносимость</b><span class="xc-v ${vc}">${esc(v.title)}</span></div>`
    + `<div class="xc-sub">${esc(v.text)}</div>`
    + `<div class="md-tw"><table class="md-t"><thead><tr><th>Рынок</th><th>ТФ</th><th>Сделок</th><th>В плюс</th><th>PF</th><th>Итог</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>`
    + `<div class="xc-note">Параметры заморожены, издержки брокера, подбора нет: каждая строка — проверка вне выборки.</div>`;
  return d;
}
function videoCard(v) {
  const el = document.createElement('div'); el.className = 'vd-card';
  const min = Math.max(1, Math.round((v.duration || 0) / 60));
  el.innerHTML = `<div class="vd-ct">▶ <b data-noi18n>${esc(v.title)}</b></div>
    <div class="vd-cl"><span data-noi18n>${esc(v.channel || '')} · ${min} </span><span>мин</span> · <span>${esc(v.subs ? (v.subs.startsWith('manual') ? 'субтитры автора' : 'автосубтитры') : 'без субтитров')}</span><span data-noi18n>${v.words ? ` · ${v.words} ` : ''}</span>${v.words ? '<span>слов</span>' : ''}</div>`;
  return el;
}
function ytdlpCard() {
  const el = document.createElement('div'); el.className = 'vd-card warn';
  el.innerHTML = `<div class="vd-ct">▶ <span>Для видео YouTube нужна программа yt-dlp</span></div>
    <div class="vd-cl">Бесплатная, с открытым кодом: скачивает только субтитры и описание видео, без самого видео. Ставится в папку Pandich Lab, без прав администратора.</div>
    <button class="st-chatbtn">Установить yt-dlp</button><div class="vd-cl yt-note"></div>`;
  const b = el.querySelector('button'), note = el.querySelector('.yt-note');
  b.onclick = async () => {
    b.disabled = true; b.textContent = trI('Скачиваю… (до минуты)');
    const r = await fetch('/api/ytdlp/install', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }).then(x => x.json()).catch(e => ({ ok: false, out: e.message }));
    b.remove(); note.textContent = r.ok ? trI('Готово — отправьте ссылку на видео ещё раз.') : trI('Не удалось установить: ') + (r.out || '');
  };
  return el;
}

window.QLApp = { FRESH, setChatCollapsed, replayStart, replayStep, replayStop, barSec, S, CELL, EMBED, MC_ID, mcCfg, QLHub, api, esc, fmt, md, log, chart, candles, newId, saveScripts, runScript, renderAll, selectScript, openInputs, setChart, setChartType, setScale, CHART_TYPES, loadSymbols };
})();
