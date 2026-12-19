/* Pandich Lab — «Автопоиск»: the plan form, the live progress screen and the result cards.
   Panda writes strategies turn after turn on the server; this page only shows the score. The window can be closed:
   the search keeps running, the topbar chip reopens it, and the end is announced in Telegram (if set up) and here. */
(() => {
'use strict';
const A = window.QLApp; if (!A || A.EMBED) return;
const { S, esc, api, log } = A;
const $ = id => document.getElementById(id);
const T = s => (window.QLI18n ? window.QLI18n.t(s) : s);
let CAT = null, cur = null, timer = null, lastStates = new Map();
const fmtDur = ms => { const m = Math.round(ms / 60000); return m >= 60 ? `${Math.floor(m / 60)} ч ${m % 60} мин` : `${m} мин`; };
const n2 = (v, d = 2) => (v === null || v === undefined || v === '' ? '—' : v === 'inf' ? '∞' : Number(v).toFixed(d));

async function catalog() { if (!CAT) CAT = await fetch('/api/search').then(r => r.json()); return CAT; }

// ── plan: the three questions as choices + budget + criteria; nothing runs before «Запустить» ──
async function plan(text, info, src = {}) {
  const c = await catalog(), m = $('modal'), box = $('modalBox'); if (!m || !box) return;
  const sym = (info && info.symbol) || S.symbol, tf = (info && info.interval) || S.interval;
  const chips = (name, opts, def) => `<div class="sr-chips" data-name="${name}">${opts.map(([v, l]) => `<button type="button" class="ind-btn sr-chip${v === def ? ' on' : ''}" data-v="${esc(v)}">${esc(T(l))}</button>`).join('')}</div>`;
  const crit = Object.entries(c.criteria).map(([k, d]) => `<div class="sr-crit"><label><input type="checkbox" data-k="${k}"${d.def !== null ? ' checked' : ''}> ${esc(T(d.label))}</label>
    ${k === 'net' ? '' : `<span class="sr-op">${d.dir === 'min' ? '≥' : '≤'}</span><input type="number" data-v="${k}" step="${d.step}" value="${d.def ?? (k === 'win' ? 45 : k === 'payoff' ? 6 : '')}">`}
    <div class="muted sr-hint">${esc(T(d.hint))}</div></div>`).join('');
  // the base: the selected script on the chart, an attached .pine, or just the idea in the text
  const bases = [['', 'Новые идеи (без основы)']];
  // every script on the chart can be the base, the selected one first (no need to select it before opening the plan)
  const onChart = [];
  if (src.selected && src.selected.code) onChart.push(src.selected);
  (src.chart || []).forEach(x => { if (x && x.code && !onChart.some(y => y.id === x.id)) onChart.push(x); });
  onChart.forEach((x, i) => bases.push([`script:${i}`, `${T('Скрипт на графике')}: ${x.name}`]));
  (src.files || []).forEach((f, i) => bases.push([`file:${i}`, `${T('Файл')}: ${f.name}`]));
  bases.push(['idea', 'Вариации идеи из текста']);
  const defBase = src.files && src.files.length ? 'file:0' : src.selected && src.selected.code ? 'script:0' : '';
  box.classList.add('sr-plan');
  box.innerHTML = `<h3>${esc(T('Автопоиск стратегий'))} <span class="muted" data-noi18n>${esc(sym)} ${esc(tf)}</span></h3>
    <div class="muted sr-hint">${esc(T('Panda будет сама писать и переписывать стратегии, а приложение — проверять каждую. Последние 30% истории отложены: их открывают только для кандидатов, прошедших все критерии, и не больше 5 раз. Окно можно закрыть — поиск продолжится.'))}</div>
    <label class="sr-lbl">${esc(T('Что искать'))}</label><textarea id="srTask" rows="2">${esc(text || '')}</textarea>
    <label class="sr-lbl">${esc(T('Что гонять'))}</label>${chips('base', bases, defBase)}
    <label class="sr-lbl">${esc(T('Цель'))}</label>${chips('preset', [['normal', 'Обычная'], ['winrate', 'Высокий винрейт (90%)']], 'normal')}
    <div class="muted sr-hint sr-wr hidden">${esc(T('Винрейт 90% легко получить крошечным тейком и огромным стопом — и терять деньги. Поэтому вместе с винрейтом всегда проверяются PF, чистая прибыль и «средний убыток / средний выигрыш ≤ 6», у каждой сделки должен быть стоп, без усреднения и сетки.'))}</div>
    <label class="sr-lbl">${esc(T('В какую сторону торговать?'))}</label>${chips('direction', [['both', 'Лонг и шорт (рекомендую)'], ['long', 'Только лонг'], ['short', 'Только шорт']], 'both')}
    <label class="sr-lbl">${esc(T('Стиль'))}</label>${chips('style', [['', 'Любой'], ['trend', 'Тренд'], ['mean reversion', 'Возврат к среднему'], ['breakout', 'Пробой'], ['session', 'Сессии']], '')}
    <div class="sr-row"><label class="sr-lbl">${esc(T('Время'))}</label><select id="srMin">${[[30, '30 мин'], [60, '1 час'], [120, '2 часа'], [240, 'до 4 часов'], [480, 'до 8 часов']].map(([v, l]) => `<option value="${v}"${v === 120 ? ' selected' : ''}>${esc(T(l))}</option>`).join('')}</select>
      <label class="sr-lbl">${esc(T('Попыток, максимум'))}</label><input id="srAtt" type="number" min="3" max="300" value="60">
      <label class="sr-lbl">${esc(T('Модель'))}</label><select id="srModel">${(c.models || []).map(x => `<option${x === 'sonnet' ? ' selected' : ''}>${esc(x)}</option>`).join('')}</select></div>
    <div class="sr-row"><label class="sr-lbl">${esc(T('История, баров'))}</label><input id="srBars" type="number" min="2000" max="${c.maxBars || 50000}" step="1000" value="20000"><span class="muted sr-hint" id="srSpan" data-noi18n></span></div>
    <div class="muted sr-hint" id="srHoldHint" data-noi18n></div>
    <label class="sr-lbl">${esc(T('Критерии (на данных разработки, после издержек)'))}</label><div class="sr-crits">${crit}</div>
    <label class="sr-chk"><input type="checkbox" id="srStop" checked> ${esc(T('Остановиться на первой стратегии, прошедшей всё'))}</label>
    <label class="sr-chk"><input type="checkbox" id="srTg" checked> ${esc(T('Сообщить в Telegram, когда закончится (если настроен)'))}</label>
    <div class="muted sr-hint">${esc(T('Каждая попытка тратит лимит вашей подписки Claude. Найденное — повод для форвард-теста на демо, а не для реального счёта.'))}</div>
    <div class="modal-actions"><button class="btn ghost" id="srCancel">${esc(T('Отмена'))}</button><button class="btn" id="srGo">${esc(T('Запустить'))}</button></div>`;
  m.classList.remove('hidden');
  const setCrit = cr => { box.querySelectorAll('.sr-crit input[type=checkbox]').forEach(cb => { const k = cb.dataset.k, on = k in cr, inp = box.querySelector(`input[data-v="${k}"]`); cb.checked = on; if (on && inp) inp.value = cr[k]; }); };
  const lockCrit = keys => box.querySelectorAll('.sr-crit input[type=checkbox]').forEach(cb => { cb.disabled = keys.includes(cb.dataset.k); });
  box.querySelectorAll('.sr-chips').forEach(g => g.querySelectorAll('.sr-chip').forEach(b => b.onclick = () => {
    g.querySelectorAll('.sr-chip').forEach(x => x.classList.toggle('on', x === b));
    if (g.dataset.name === 'preset') { const P = (c.presets || {})[b.dataset.v]; if (P) { setCrit(P.criteria); lockCrit(P.locked || []); } box.querySelector('.sr-wr').classList.toggle('hidden', b.dataset.v !== 'winrate'); }
  }));
  // history span and the held-out trade minimum, updated as the numbers change
  const tfSec = (x => { const m = String(x).match(/^(\d+)([smhdwM]?)$/); if (!m) return 3600; const k = { '': 60, s: 1, m: 60, h: 3600, d: 86400, w: 604800, M: 2592000 }[m[2]]; return +m[1] * k; })(tf);
  const allWeek = /USDT$|BTC|ETH/i.test(sym); // crypto trades 24/7, the rest ~5 × 23 h a week
  const spanTxt = bars => { const sec = bars * tfSec, wk = sec / (allWeek ? 7 * 86400 : 5 * 23 * 3600), d = sec / (allWeek ? 86400 : 23 * 3600); return wk >= 8 ? `≈ ${(wk / 4.35).toFixed(wk >= 44 ? 0 : 1)} ${T('мес.')}` : wk >= 1.5 ? `≈ ${wk.toFixed(1)} ${T('нед.')}` : `≈ ${d.toFixed(1)} ${T('торг. дн.')}`; };
  const hint = () => {
    const bars = Math.max(2000, Math.min(c.maxBars || 50000, +$('srBars').value || 20000)), dv = c.devShare || 0.7, cb = box.querySelector('.sr-crit input[data-k="trades"]');
    const tmin = cb && cb.checked ? Math.max(1, +box.querySelector('input[data-v="trades"]').value || 0) : 30, hmin = Math.ceil(tmin * (1 - dv) / dv);
    $('srSpan').textContent = `${spanTxt(bars)} · ${T('разработка')} ${spanTxt(Math.round(bars * dv))}, ${T('отложено')} ${spanTxt(Math.round(bars * (1 - dv)))}`;
    $('srHoldHint').textContent = `${T('На отложенных нужно')} ≥ ${hmin} ${T('сделок')} (${tmin} × ${Math.round((1 - dv) * 100)}/${Math.round(dv * 100)}). ${T('Если стратегия торгует редко, кандидаты провалятся именно здесь — тогда увеличьте историю.')}`;
  };
  ['srBars'].forEach(id => $(id).addEventListener('input', hint)); box.querySelectorAll('.sr-crit input').forEach(x => x.addEventListener('input', hint)); box.querySelectorAll('.sr-crit input').forEach(x => x.addEventListener('change', hint));
  box.querySelectorAll('.sr-chip').forEach(x => x.addEventListener('click', () => setTimeout(hint)));
  hint();
  const close = () => { m.classList.add('hidden'); box.classList.remove('sr-plan'); };
  $('srCancel').onclick = close;
  $('srGo').onclick = async () => {
    const pick = n => (box.querySelector(`.sr-chips[data-name="${n}"] .sr-chip.on`) || {}).dataset?.v ?? '';
    const criteria = {};
    box.querySelectorAll('.sr-crit input[type=checkbox]').forEach(cb => { const k = cb.dataset.k, inp = box.querySelector(`input[data-v="${k}"]`); criteria[k] = cb.checked ? (k === 'net' ? 0 : Number(inp.value)) : ''; });
    const bk = pick('base');
    const base = bk.startsWith('script:') ? { kind: 'script', name: onChart[+bk.slice(7)].name, code: onChart[+bk.slice(7)].code } : bk.startsWith('file:') ? { kind: 'file', name: src.files[+bk.slice(5)].name, code: src.files[+bk.slice(5)].code } : bk === 'idea' ? { kind: 'idea', name: T('идея из текста') } : null;
    const body = { task: $('srTask').value.trim(), base, preset: pick('preset') || 'normal', symbol: sym, interval: tf, direction: pick('direction'), style: pick('style'), minutes: +$('srMin').value, attempts: +$('srAtt').value, model: $('srModel').value, bars: Math.max(2000, Math.min(c.maxBars || 50000, +$('srBars').value || 20000)), criteria, stopOnPass: $('srStop').checked, telegram: $('srTg').checked };
    if (!body.task) { $('srTask').focus(); return; }
    $('srGo').disabled = true;
    const r = await api('/api/search/start', body);
    if (!r.ok) { $('srGo').disabled = false; log('Автопоиск: ' + r.error, 'error'); alertIn(box, r.error); return; }
    close(); log(`Автопоиск запущен: ${body.task}`); open(r.search.id);
  };
}
function alertIn(box, text) { let e = box.querySelector('.sr-err'); if (!e) { e = document.createElement('div'); e.className = 'sr-err'; box.querySelector('.modal-actions').before(e); } e.textContent = text; }

// ── progress screen ──
function panel() {
  let p = $('srPanel'); if (p) return p;
  p = document.createElement('div'); p.id = 'srPanel'; p.className = 'sr-panel hidden';
  p.innerHTML = '<div class="sr-box"><div class="sr-head"><b id="srTitle"></b><div class="spacer"></div><span id="srBtns"></span><button class="tb-btn icon" id="srClose" title="Закрыть (поиск продолжится)">✕</button></div><div id="srBody" class="sr-body"></div></div>';
  document.body.appendChild(p);
  $('srClose').onclick = () => { p.classList.add('hidden'); cur = null; };
  p.addEventListener('click', e => { if (e.target === p) { p.classList.add('hidden'); cur = null; } });
  return p;
}
const STATE = { starting: 'запускается', running: 'идёт', stopping: 'останавливается', paused: 'на паузе (приложение перезапускалось)', limit: 'пауза: лимит подписки', stopped: 'остановлен', done: 'закончен', error: 'ошибка' };
const WHY = { passed: 'найдена стратегия, прошедшая всё', attempts: 'исчерпан лимит попыток', time: 'исчерпано время', user: 'остановлен вами', idle: 'Panda перестала присылать попытки', error: 'ошибка', limit: 'лимит подписки Claude' };
function eqSvg(a) {
  const dev = a.eqDev || [], hold = a.eqHold || []; if (dev.length + hold.length < 2) return '';
  const off = dev.length ? dev[dev.length - 1][1] : 0, pts = [...dev.map(p => [p[0], p[1], 0]), ...hold.map(p => [p[0], p[1] + off, 1])];
  const t0 = pts[0][0], t1 = pts[pts.length - 1][0] || t0 + 1, lo = Math.min(0, ...pts.map(p => p[1])), hi = Math.max(0, ...pts.map(p => p[1])), W = 300, H = 70;
  const X = t => ((t - t0) / Math.max(1, t1 - t0)) * W, Y = v => H - 4 - ((v - lo) / Math.max(1e-9, hi - lo)) * (H - 8);
  const line = arr => arr.map((p, i) => `${i ? 'L' : 'M'}${X(p[0]).toFixed(1)},${Y(p[1]).toFixed(1)}`).join('');
  const bx = hold.length ? X(hold[0][0]) : W;
  return `<svg class="sr-eq" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none"><rect x="${bx}" y="0" width="${W - bx}" height="${H}" fill="rgba(41,98,255,.08)"/><line x1="0" x2="${W}" y1="${Y(0)}" y2="${Y(0)}" stroke="#3a3d44" stroke-dasharray="3 3"/>
    <path d="${line(pts.filter(p => !p[2]))}" stroke="#8b8e96" fill="none" stroke-width="1.4"/><path d="${line(pts.filter((p, i) => p[2] || (i === dev.length - 1)))}" stroke="#2962ff" fill="none" stroke-width="1.6"/>
    <line x1="${bx}" x2="${bx}" y1="0" y2="${H}" stroke="#2962ff" stroke-dasharray="2 2"/></svg>`;
}
// results by market regime (bar before entry): development, and the held-out part once it was opened
const REG_DIMS = [['trend', 'Тренд / флэт'], ['vol', 'Волатильность'], ['sess', 'Сессия (UTC)']];
function regTable(a) {
  const D = a.regDev, H = a.regHold; if (!D) return '';
  const cell = c => (c && c.n ? `<td>${c.n}</td><td>${c.win == null ? '—' : n2(c.win, 0) + '%'}</td><td>${c.pf === 'inf' ? '∞' : c.pf == null ? '—' : n2(c.pf)}</td><td class="${c.net > 0 ? 'pos' : c.net < 0 ? 'neg' : ''}">${n2(c.net)}</td>` : '<td>0</td><td></td><td></td><td></td>');
  const rows = REG_DIMS.map(([dim, title]) => `<tr><td colspan="${H ? 9 : 5}" class="muted">${esc(T(title))}</td></tr>` + Object.keys(D[dim] || {}).map(k => `<tr><td>${esc(T(k))}</td>${cell(D[dim][k])}${H ? cell(H[dim] && H[dim][k]) : ''}</tr>`).join('')).join('');
  return `<details class="sr-reg"><summary>${esc(T('По режимам рынка'))}</summary><table class="vd-tbl sr-mt"><tr><th></th><th colspan="4">${esc(T('Разработка'))}</th>${H ? `<th colspan="4">${esc(T('Отложенные'))}</th>` : ''}</tr>
    <tr><th></th>${`<th>${esc(T('Сделок'))}</th><th>${esc(T('Винрейт'))}</th><th>PF</th><th>Net</th>`.repeat(H ? 2 : 1)}</tr>${rows}</table>
    <div class="muted sr-hint">${esc(T('Режим — по бару перед входом: тренд/флэт — эффективность цены за 20 баров выше/ниже своей медианы за 500 баров; волатильность — место ATR среди 500 прошлых баров (треть).'))}</div></details>`;
}
function card(v, a) {
  const val = a.validation, verdict = val ? val.verdict.title : (a.stage === 'hold-pass' ? T('полная проверка идёт…') : '');
  const cls = a.passed ? 'pos' : val ? 'neg' : '';
  return `<div class="sr-card"><div class="sr-card-h"><b data-noi18n>#${a.n} ${esc(a.title)}</b><span class="sr-badge ${cls}">${esc(T(verdict))}</span></div>
    <div class="muted" data-noi18n>${esc(a.logic || '')}</div>${eqSvg(a)}
    <div class="sr-eq-l"><span>${esc(T('Разработка'))}</span><span>${esc(T('Отложенные'))} ${Math.round((1 - v.devShare) * 100)}%</span></div>
    ${a.inputs && Object.keys(a.inputs).length ? `<div class="muted sr-hint" data-noi18n>${esc(Object.entries(a.inputs).map(([k, x]) => `${k} = ${x}`).join(', '))}</div>` : ''}
    <table class="vd-tbl sr-mt"><tr><th></th><th>${esc(T('Сделок'))}</th><th>${esc(T('Винрейт'))}</th><th>PF</th><th>${esc(T('Ср. выигрыш'))}</th><th>${esc(T('Ср. убыток'))}</th><th>${esc(T('На сделку'))}</th><th>${esc(T('Худшая'))}</th><th>DD</th></tr>
      ${[['Разработка', a.dev], ['Отложенные', a.hold]].filter(x => x[1]).map(([l, m]) => `<tr><td>${esc(T(l))}</td><td>${m.n}</td><td>${n2(m.win, 1)}%</td><td>${n2(m.pf)}</td><td>${n2(m.avgWin)}</td><td>${n2(m.avgLoss)}</td><td title="${esc(T('в R = в средних убытках'))}">${n2(m.expectancy)} (${n2(m.expR)}R)</td><td>${n2(m.worst)}</td><td>${n2(m.ddPct, 1)}%</td></tr>`).join('')}</table>
    ${regTable(a)}
    ${val ? `<div class="muted sr-hint" data-noi18n>${esc(T('Регион'))} Sharpe ${n2(val.regionMean)} ± ${n2(val.regionSE)} · ${esc(T('с поправкой на'))} ${val.trials} ${esc(T('испытаний'))}: ${n2(val.dsr)}${val.cpcv ? ` · CPCV ${n2(val.cpcv.median)}, PBO ${n2(val.cpcv.pbo * 100, 0)}%` : ''}</div>` : ''}
    <div class="sr-card-b">${val ? `<button class="ind-btn sr-rep" data-n="${a.n}">${esc(T('Открыть отчёт'))}</button>` : ''}<button class="ind-btn sr-add" data-n="${a.n}">${esc(T('На график'))}</button></div></div>`;
}
function render(v) {
  $('srTitle').innerHTML = `${esc(T('Автопоиск'))} <span class="muted" data-noi18n>${esc(v.symbol)} ${esc(v.interval)} · ${esc(v.broker || '')}</span>`;
  const run = ['running', 'starting', 'stopping'].includes(v.state);
  $('srBtns').innerHTML = (run ? `<button class="ind-btn" id="srStopB">${esc(T('Остановить'))}</button>` : '')
    + (['paused', 'limit', 'stopped', 'error'].includes(v.state) ? `<button class="ind-btn" id="srResB">${esc(T('Продолжить'))}</button>` : '')
    + (!run ? `<button class="ind-btn" id="srDelB">${esc(T('Удалить'))}</button>` : '') + `<button class="ind-btn" id="srAllB">${esc(T('Все автопоиски'))}</button>`;
  const f = v.funnel, pct = Math.min(100, v.elapsedMs / (v.limits.minutes * 60000) * 100);
  const fails = Object.entries(v.failBy).sort((a, b) => b[1] - a[1]).map(([k, c]) => `${esc((CAT && CAT.criteria[k] && CAT.criteria[k].label) || (k === 'dir' ? 'направление' : k))}: ${c}`).join(' · ');
  const best = v.attempts.filter(a => a.holdPass).sort((a, b) => (b.passed - a.passed) || (b.score - a.score));
  const crit = Object.entries(v.criteria).map(([k, x]) => `${(CAT && CAT.criteria[k] && CAT.criteria[k].label) || k} ${k === 'net' ? '> 0' : (CAT && CAT.criteria[k] && CAT.criteria[k].dir === 'max' ? '≤ ' : '≥ ') + x}`).join(', ');
  $('srBody').innerHTML = `<div class="sr-task" data-noi18n>${esc(v.task)}</div>
    ${v.base || v.preset === 'winrate' ? `<div class="muted sr-hint">${v.base ? `${esc(T('Основа'))}: <b data-noi18n>${esc(v.base.name)}</b> · ` : ''}${v.preset === 'winrate' ? esc(T('цель: высокий винрейт, с проверкой стопа и ожидания')) : ''} · ${esc(T('испытаний'))}: <span data-noi18n>${v.trials}</span></div>` : ''}
    <div class="muted sr-hint">${esc(T('Состояние'))}: <b>${esc(T(STATE[v.state] || v.state))}</b>${v.stopReason ? ` — ${esc(T(WHY[v.stopReason] || v.stopReason))}` : ''}${v.note ? `<br><span class="neg" data-noi18n>${esc(v.note)}</span>` : ''}</div>
    <div class="sr-stats"><div><span>${esc(T('Попытки'))}</span><b>${f.attempts} / ${v.limits.attempts}</b></div><div><span>${esc(T('Время'))}</span><b>${fmtDur(v.elapsedMs)} / ${fmtDur(v.limits.minutes * 60000)}</b><i style="width:${pct.toFixed(1)}%"></i></div>
      <div><span>${esc(T('Провалы'))}</span><b class="neg">${f.devFail + f.repaint + f.holdFail + f.errors}</b></div><div><span>${esc(T('Прошли всё'))}</span><b class="pos">${f.passed}</b></div></div>
    <div class="sr-funnel">${[['Попытки', f.attempts], ['Критерии на разработке', f.devPass], ['Без перерисовки', f.devPass - f.repaint], ['Отложенные данные', f.holdPass, ` (${v.holdLooks}/${v.holdMax})`], ['Полная проверка', f.passed]].map(([l, c, x], i, arr) => `<div class="sr-st"><div class="sr-bar" style="width:${arr[0][1] ? Math.max(2, c / arr[0][1] * 100) : 0}%"></div><span>${esc(T(l))}<span data-noi18n>${x || ''}</span></span><b>${c}</b></div>`).join('')}</div>
    ${fails ? `<div class="muted sr-hint">${esc(T('Где отсеивались на разработке'))}: <span data-noi18n>${fails}</span></div>` : ''}
    <div class="muted sr-hint">${esc(T('Критерии'))}: <span data-noi18n>${esc(crit)}</span>. ${esc(T('Данные'))}: <span data-noi18n>${v.bars ? `${v.bars.total} ${T('баров')}, ${T('издержки')}: ${esc(v.costsNote || '')}` : '…'}</span></div>
    ${best.length ? `<div class="ind-grp">${esc(T('Выдержали отложенные данные'))}</div><div class="sr-cards">${best.map(a => card(v, a)).join('')}</div>` : ''}
    <div class="ind-grp">${esc(T('Попытки'))}</div>
    <table class="vd-tbl sr-att"><tr><th>#</th><th>${esc(T('Стратегия'))}</th><th>${esc(T('Результат'))}</th><th>${esc(T('Близость'))}</th></tr>
      ${v.attempts.slice().reverse().slice(0, 60).map(a => `<tr title="${esc(a.logic || '')}"><td>${a.n}</td><td data-noi18n>${esc(a.title)}${a.cellsN > 1 ? ` <span class="muted">×${a.cellsN}</span>` : ''}</td><td class="${a.passed ? 'pos' : a.holdPass || a.stage === 'dev-pass' ? '' : 'neg'}" data-noi18n>${esc(a.error ? T('ошибка') + ': ' + a.error : a.fail ? a.fail : a.passed ? T('прошла всё') : T({ 'dev-pass': 'на проверке', 'hold-pass': 'отложенные ✓, полная проверка…', validated: 'полная проверка: перевес не подтвердился', running: 'считается…' }[a.stage] || a.stage))}</td><td>${a.score || ''}</td></tr>`).join('')}</table>
    <div class="ind-grp">Panda</div><div class="sr-feed" data-noi18n>${v.feed.slice().reverse().map(x => `<div><span class="muted">${new Date(x.t).toLocaleTimeString().slice(0, 5)}</span> ${esc(x.text)}</div>`).join('')}</div>`;
  const id = v.id;
  if ($('srStopB')) $('srStopB').onclick = async () => { await api(`/api/search/${id}/stop`, {}); refresh(); };
  if ($('srResB')) $('srResB').onclick = async () => { const r = await api(`/api/search/${id}/resume`, {}); if (!r.ok) log(r.error, 'error'); refresh(); };
  if ($('srDelB')) $('srDelB').onclick = async e => { if (!window.QLArm(e.currentTarget)) return; await api(`/api/search/${id}/delete`, {}); list(); };
  $('srAllB').onclick = () => list();
  $('srBody').querySelectorAll('.sr-rep').forEach(b => b.onclick = async () => { const r = await fetch(`/api/search/${id}/report/${b.dataset.n}`).then(x => x.json()); if (r.ok && window.QLValidate) window.QLValidate.showReport(r.report, null); });
  $('srBody').querySelectorAll('.sr-add').forEach(b => b.onclick = async () => {
    const r = await fetch(`/api/search/${id}/code/${b.dataset.n}`).then(x => x.json()); if (!r.ok) return;
    if (S.symbol !== v.symbol || S.interval !== v.interval) await A.setChart(v.symbol, v.interval);
    await window.QLCell.applyScript({ id: null }, (r.code.match(/strategy\(\s*"([^"]+)"/) || [])[1] || `A${b.dataset.n}`, r.code, null);
    log(`Автопоиск: #${b.dataset.n} на графике`); b.textContent = T('На графике ✓');
  });
}
async function refresh() {
  if (!cur) return;
  const r = await fetch(`/api/search/${cur}`).then(x => x.json()).catch(() => null);
  if (r && r.ok) { await catalog(); render(r.search); }
}
async function list() {
  cur = null; const c = await fetch('/api/search').then(x => x.json()); CAT = c;
  $('srTitle').textContent = T('Автопоиски');
  $('srBtns').innerHTML = '';
  $('srBody').innerHTML = c.searches.length ? `<table class="vd-tbl sr-att"><tr><th>${esc(T('Когда'))}</th><th>${esc(T('Задача'))}</th><th>${esc(T('Рынок'))}</th><th>${esc(T('Попытки'))}</th><th>${esc(T('Прошли всё'))}</th><th>${esc(T('Состояние'))}</th></tr>
    ${c.searches.map(s => `<tr class="sr-open" data-id="${s.id}"><td>${new Date(s.created).toLocaleString().slice(0, 17)}</td><td data-noi18n>${esc(s.task.slice(0, 80))}</td><td data-noi18n>${esc(s.symbol)} ${esc(s.interval)}</td><td>${s.funnel.attempts}/${s.limits.attempts}</td><td>${s.funnel.passed}</td><td>${esc(T(STATE[s.state] || s.state))}</td></tr>`).join('')}</table>`
    : `<div class="ind-empty">${esc(T('Автопоисков пока нет. Выберите у Panda режим «Автопоиск» и опишите, что искать.'))}</div>`;
  $('srBody').querySelectorAll('.sr-open').forEach(r => r.onclick = () => open(r.dataset.id));
}
function open(id) {
  panel().classList.remove('hidden');
  if (!id) return list();
  cur = id; refresh();
}

// topbar chip while a search runs + a toast when one ends (checked every 5 s; every 2 s while the screen is open)
function chip() {
  let c = $('srChip'); if (c) return c;
  const anchor = $('dataStatus'); if (!anchor) return null;
  c = document.createElement('button'); c.id = 'srChip'; c.className = 'tb-btn sr-chip-top hidden'; c.onclick = () => open(c.dataset.id || null);
  anchor.before(c); return c;
}
async function tick() {
  let c; try { c = await fetch('/api/search').then(x => x.json()); } catch { return; }
  CAT = c; const runs = c.searches.filter(s => ['running', 'starting', 'stopping'].includes(s.state)), ch = chip();
  if (ch) { ch.classList.toggle('hidden', !runs.length); if (runs.length) { ch.dataset.id = runs[0].id; ch.innerHTML = `🔎 <span data-noi18n>${runs[0].funnel.attempts}/${runs[0].limits.attempts}${runs[0].funnel.passed ? ' · ✓' + runs[0].funnel.passed : ''}</span>`; ch.title = T('Автопоиск идёт — открыть'); } }
  for (const s of c.searches) {
    const was = lastStates.get(s.id); lastStates.set(s.id, s.state);
    if (was && ['running', 'stopping'].includes(was) && !['running', 'stopping'].includes(s.state)) toastEnd(s);
  }
  if (cur && $('srPanel') && !$('srPanel').classList.contains('hidden')) refresh();
}
function toastEnd(s) {
  let host = document.querySelector('.wt-toasts'); if (!host) { host = document.createElement('div'); host.className = 'wt-toasts'; document.body.appendChild(host); }
  const d = document.createElement('div'); d.className = 'wt-toast';
  d.innerHTML = `<div class="wt-row"><b>${esc(T('Автопоиск закончен'))}</b><div class="spacer"></div><button>✕</button></div><div class="wt-meta" data-noi18n>${esc(s.symbol)} ${esc(s.interval)} · ${esc(T(WHY[s.stopReason] || s.stopReason || ''))}</div><div class="wt-hit">${esc(T('Попыток'))} ${s.funnel.attempts}, ${esc(T('прошли всё'))}: ${s.funnel.passed}</div>`;
  d.querySelector('button').onclick = e => { e.stopPropagation(); d.remove(); };
  d.onclick = () => { open(s.id); d.remove(); };
  host.prepend(d);
}
tick(); setInterval(() => tick(), 5000);
window.QLSearch = { plan, open, list };
})();
