// Pandich Lab — «Деск»: screen of the desk (pixel office + account + positions + news + journal) and the dialog that builds a desk.
// The server runs the desk without the browser; this screen only shows it and changes its settings.
(() => {
  const A = window.QLApp; if (!A || A.EMBED) return;
  const { esc, S } = A;
  const OF = window.QLDeskOffice; if (!OF) return;
  const T = s => (window.QLI18n ? window.QLI18n.t(s) : s);
  const $ = id => document.getElementById(id);
  const api = (p, b) => fetch(p, b === undefined ? undefined : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }).then(r => r.json()).catch(e => ({ ok: false, error: e.message }));
  const f2 = (x, d = 2) => (Number.isFinite(x) ? (+x).toFixed(d) : '—');
  const money = x => (Number.isFinite(x) ? `${x >= 0 ? '+' : ''}${x.toFixed(2)}` : '—');
  const hms = t => new Date(t).toTimeString().slice(0, 8);
  const utc = t => (t ? new Date(t * 1000).toISOString().slice(5, 16).replace('T', ' ') : '—');
  const dig = (sym, v) => (Number.isFinite(v) ? (Math.abs(v) >= 1000 ? 2 : Math.abs(v) >= 10 ? 3 : 5) : 2);
  const pxs = (sym, v) => (Number.isFinite(v) ? v.toFixed(dig(sym, v)) : '—');
  const isStrategy = s => !!(s && s.result && (s.result.declaration === 'strategy' || s.result.strategy)) || /^\s*strategy\s*\(/m.test(s && s.code || '');
  const MODE_TXT = { signals: 'Сигналы', paper: 'Бумажный счёт', mt5demo: 'MT5 демо' };
  const STATE_TXT = { running: 'работает', paused: 'на паузе' };
  const PANDA = '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><circle cx="5.6" cy="6" r="3" fill="currentColor"/><circle cx="18.4" cy="6" r="3" fill="currentColor"/><circle cx="12" cy="13" r="8.4" fill="var(--panel)" stroke="currentColor" stroke-width="1.6"/><ellipse cx="8.7" cy="12.3" rx="1.9" ry="2.6" transform="rotate(-28 8.7 12.3)" fill="currentColor"/><ellipse cx="15.3" cy="12.3" rx="1.9" ry="2.6" transform="rotate(28 15.3 12.3)" fill="currentColor"/><ellipse cx="12" cy="16.4" rx="1.4" ry="1" fill="currentColor"/></svg>';

  // ───────── topbar button
  const btn = document.createElement('button');
  btn.id = 'dkBtn'; btn.className = 'tb-btn dk-top'; btn.title = 'Деск: команда агентов-панд торгует вашей стратегией';
  btn.innerHTML = `${PANDA}<span>Деск</span><i class="dk-dot hidden"></i>`;
  const anchor = $('settingsBtn') || $('clock');
  if (anchor) anchor.before(btn); else document.querySelector('.topbar')?.appendChild(btn);
  btn.onclick = () => open();

  // ───────── panel
  const panel = document.createElement('div');
  panel.id = 'dkPanel'; panel.className = 'dk-panel hidden';
  panel.innerHTML = `
    <div class="dk-head">
      <span class="dk-title">${PANDA}<b>Деск</b></span>
      <select id="dkSel" class="dk-sel" data-noi18n></select>
      <span id="dkState" class="dk-chip"></span><span id="dkMode" class="dk-chip"></span>
      <span id="dkErr" class="dk-err hidden" data-noi18n></span>
      <div class="spacer"></div>
      <button class="st-btn" id="dkPause"></button>
      <button class="st-btn" id="dkSet">Настройки деска</button>
      <button class="st-btn" id="dkNew">＋ Новый деск</button>
      <button class="st-btn" id="dkDel" title="Удалить деск">Удалить</button>
      <button class="lib-x" id="dkX" title="Закрыть (Esc)">✕</button>
    </div>
    <div class="dk-empty hidden" id="dkEmpty">
      <div class="dk-empty-in">
        <div id="dkEmptyOffice" class="dk-stage dk-stage-sm"></div>
        <h2>Деск — команда из восьми панд</h2>
        <p>Вы даёте стратегию и рынки — панды торгуют по её правилам: Сканер ищет сигналы на каждом закрытом баре, Аналитик сравнивает режим рынка с бэктестом, Календарь и Новостник следят за новостями, Риск-менеджер держит лимиты, Казначей считает объём от процента риска, Шеф решает, Исполнитель отправляет сигнал, сделку на бумаге или ордер на демо-счёт MT5.</p>
        <p class="muted">Решения принимает только стратегия и лимиты. Claude помогает написать стратегию и читает заголовки новостей — сделки он не выбирает. Реальный счёт MT5 деск не трогает.</p>
        <button class="ind-btn pri" id="dkEmptyNew">Собрать деск</button>
      </div>
    </div>
    <div class="dk-body" id="dkBody">
      <div class="dk-main">
        <div class="dk-stats" id="dkStats"></div>
        <div class="dk-team" id="dkTeam"></div>
        <div id="dkOffice" class="dk-stage"></div>
        <div class="dk-mk" id="dkMk"></div>
        <div class="dk-card dk-jcard dk-jmain"><div class="dk-ch"><b>Сетапы</b><span class="spacer"></span><span class="muted dk-small" id="dkSuN" data-noi18n></span></div><div id="dkSetups" class="dk-setups"></div>
          <details class="dk-cl" id="dkRaw"><summary>Каждый шаг деска</summary><div class="dk-ch"><span class="spacer"></span><select id="dkFilt" class="dk-filt"></select></div><div id="dkLog" class="dk-log"></div></details></div>
      </div>
      <aside class="dk-side">
        <div class="dk-card" id="dkAcc"></div>
        <div class="dk-card"><div class="dk-ch"><b>Позиции</b><span class="spacer"></span><span class="muted" id="dkPosN" data-noi18n></span></div><div id="dkPos"></div></div>
        <div class="dk-card"><div class="dk-ch"><b>Новости</b><span class="spacer"></span><button class="dk-mini" id="dkNewsRef" title="Обновить календарь, ленты и оценку настроения">↻</button></div><div id="dkNews"></div></div>
      </aside>
    </div>`;
  document.body.appendChild(panel);
  const filt = $('dkFilt');
  filt.innerHTML = `<option value="all">Все агенты</option><option value="trades">Только решения и сделки</option>${OF.AGENTS.map(a => `<option value="${a}">${OF.NAMES[a]}</option>`).join('')}`;

  let list = [], cur = null, view = null, office = null, es = null, emptyOffice = null, refreshT = null, demoT = null, chartT = null, chartK = null, chartAt = 0, fullT = null, filter = 'all', mt5 = { ready: false, server: '' };
  const openSu = new Set();
  const isOpen = () => !panel.classList.contains('hidden');

  async function loadList() {
    const r = await api('/api/desk'); list = r.desks || []; mt5 = r.mt5 || mt5;
    btn.querySelector('.dk-dot').classList.toggle('hidden', !list.some(d => d.state === 'running'));
    return list;
  }
  async function open(id) {
    panel.classList.remove('hidden');
    await loadList();
    if (id) cur = id;
    if (!cur || !list.some(d => d.id === cur)) cur = list[0] ? list[0].id : null;
    render();
  }
  function close() {
    panel.classList.add('hidden');
    if (es) { es.close(); es = null; }
    clearInterval(refreshT); refreshT = null; clearInterval(demoT); demoT = null; clearInterval(chartT); chartT = null;
    if (office) { office.destroy(); office = null; }
    if (emptyOffice) { emptyOffice.destroy(); emptyOffice = null; }
  }
  $('dkX').onclick = close;
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && isOpen() && !document.querySelector('.ind-ov')) close(); });
  $('dkNew').onclick = () => setup();
  $('dkEmptyNew').onclick = () => setup();
  $('dkSel').onchange = e => { cur = e.target.value; render(); };
  filt.onchange = () => { filter = filt.value; renderLog(); };
  $('dkNewsRef').onclick = async e => { e.target.disabled = true; await api('/api/desk/news/refresh', { mood: true }); setTimeout(() => { e.target.disabled = false; full(); }, 4000); };

  async function render() {
    const empty = !list.length;
    $('dkEmpty').classList.toggle('hidden', !empty); $('dkBody').classList.toggle('hidden', empty);
    for (const id of ['dkSel', 'dkState', 'dkMode', 'dkPause', 'dkSet', 'dkDel']) $(id).classList.toggle('hidden', empty);
    if (empty) {
      if (office) { office.destroy(); office = null; }
      if (!emptyOffice) { emptyOffice = OF.mount($('dkEmptyOffice')); demoLoop(); }
      return;
    }
    if (emptyOffice) { emptyOffice.destroy(); emptyOffice = null; clearInterval(demoT); demoT = null; }
    $('dkSel').innerHTML = list.map(d => `<option value="${d.id}" ${d.id === cur ? 'selected' : ''}>${esc(d.name)} · ${esc(d.title || '')}</option>`).join('');
    if (!office) {
      office = OF.mount($('dkOffice'));
      $('dkOffice').addEventListener('dk-agent', e => { filter = e.detail; filt.value = e.detail; $('dkRaw').open = true; renderLog(); });
    }
    await full();
    connect();
    clearInterval(refreshT); refreshT = setInterval(() => { if (isOpen()) full(); }, 20000);
    chartK = null; clearInterval(chartT); chartT = setInterval(loadChart, 5000); loadChart();
  }
  // the wall screen shows the market with an open position, else the one with the freshest setup, else the markets in turn
  async function loadChart() {
    if (!view || !office || !isOpen()) return;
    const keys = Object.keys(view.mk || {}); if (!keys.length) return;
    const pos = (view.positions || [])[0], su = (view.setups || []).slice(-1)[0];
    let k = pos ? `${pos.symbol}|${pos.interval}` : su && Date.now() / 1000 - su.t < 900 ? `${su.symbol}|${su.interval}` : null;
    if (!k || !keys.includes(k)) { if (!chartK || Date.now() - chartAt > 15000) { chartK = keys[(keys.indexOf(chartK) + 1) % keys.length]; chartAt = Date.now(); } k = chartK; }
    const id = view.id, r = await api(`/api/desk/${id}/chart?k=${encodeURIComponent(k)}`);
    if (r.ok && office && view && view.id === id) office.setChart(r);
  }
  const later = () => { clearTimeout(fullT); fullT = setTimeout(() => { full().then(loadChart); }, 700); };
  // a short show on the empty screen: the pipeline passes a note from agent to agent
  function demoLoop() {
    const seq = [['scanner', 'work', 'XAUUSD 5m: бар закрыт — проверяю стратегию'], ['scanner', 'ok', 'Сигнал LONG'], ['analyst', 'ok', 'Тренд · обычно · Европа → сильный режим'], ['calendar', 'ok', 'Важных новостей рядом нет'],
      ['news', 'ok', 'Настроение заголовков: +0.3'], ['risk', 'ok', 'Лимиты в норме'], ['treasurer', 'ok', 'Объём 0.10 лота, риск 1%'], ['chief', 'ok', 'Входим'], ['executor', 'ok', 'Бумага: LONG по 2412.35']];
    { const bars = []; let p = 2400; for (let i = 0; i < 52; i++) { const o = p; p += Math.sin(i / 5) * 2 + (((i * 37) % 11) - 5) * 0.6 + 0.5; bars.push({ t: i, o, c: p, h: Math.max(o, p) + 1.2, l: Math.min(o, p) - 1.2 }); }
      const e = bars[44].c; emptyOffice.setChart({ symbol: 'XAUUSD', interval: '5m', digits: 2, bars, positions: [{ side: 'long', et: 44, entry: e, sl: e - 9, tp: e + 18 }], closed: [] }); emptyOffice.setBoard({ equity: 10000, day: { pnl: 0 } }); }
    let i = 0; clearInterval(demoT);
    demoT = setInterval(() => { if (!emptyOffice) return clearInterval(demoT); const [a, s, t] = seq[i % seq.length]; emptyOffice.step({ agent: a, state: s, text: T(t), kind: a === 'chief' ? 'go' : undefined }); if (i % seq.length === seq.length - 1) emptyOffice.trade('entry', {}); i++; }, 1500);
  }
  async function full() {
    if (!cur) return;
    const r = await api(`/api/desk/${cur}`);
    if (!r.ok) { if (/нет такого/.test(r.error || '')) { cur = null; await loadList(); render(); } return; }
    view = r.desk;
    head(); acc(); stats(); team(); positions(); news(); setups(); renderLog(); markets();
    if (office) { office.setAgents(view.agents); office.setBoard(view); }
  }
  function connect() {
    if (es) es.close();
    es = new EventSource(`/api/desk/stream?id=${encodeURIComponent(cur)}`);
    es.addEventListener('step', e => {
      const ev = JSON.parse(e.data);
      if (office) office.step(ev);
      if (view && ev.agent && !ev.quiet) { view.agents = view.agents || {}; view.agents[ev.agent] = { state: ev.state, text: ev.text, t: ev.t }; team(); }
      if (!ev.quiet && view) { view.log.push(ev); if (view.log.length > 400) view.log.shift(); if ($('dkRaw').open) renderLog(); if (ev.sid) later(); }
    });
    es.addEventListener('state', e => {
      const v = JSON.parse(e.data); if (!view || v.id !== view.id) return;
      Object.assign(view, { state: v.state, equity: v.equity, balance: v.balance, day: v.day, stats: v.stats, open: v.open, lastError: v.lastError });
      head(); acc(); stats(); if (office) office.setBoard(view);
    });
    es.addEventListener('trade', e => { const x = JSON.parse(e.data); if (office) office.trade(x.kind, x.trade); later(); });
  }
  function head() {
    const v = view;
    $('dkState').textContent = T(STATE_TXT[v.state] || v.state); $('dkState').className = `dk-chip ${v.state === 'running' ? 'ok' : 'na'}`;
    $('dkMode').textContent = T(MODE_TXT[v.mode]) + (v.mode === 'mt5demo' && v.broker ? ` · ${v.broker}` : ''); $('dkMode').className = `dk-chip m-${v.mode}`;
    $('dkPause').textContent = T(v.state === 'running' ? '⏸ Пауза' : '▶ Продолжить');
    $('dkErr').classList.toggle('hidden', !v.lastError); $('dkErr').textContent = v.lastError || '';
  }
  $('dkPause').onclick = async () => {
    if (!view) return;
    const r = await api(`/api/desk/${view.id}/${view.state === 'running' ? 'pause' : 'resume'}`, {});
    if (!r.ok) return alert(r.error);
    view = r.desk; head(); renderLog(); loadList();
  };
  $('dkDel').onclick = async () => {
    if (!view) return;
    if (!confirm(T('Удалить деск «{0}»? Журнал и сделки удалятся вместе с ним.').replace('{0}', view.name))) return;
    let r = await api(`/api/desk/${view.id}/delete`, {});
    if (!r.ok && r.open) { if (!confirm(`${r.error}\n\n${T('Удалить всё равно?')}`)) return; r = await api(`/api/desk/${view.id}/delete`, { force: true }); }
    if (!r.ok) return alert(r.error);
    if (es) { es.close(); es = null; } cur = null; view = null; await loadList(); render();
  };
  $('dkSet').onclick = () => { if (view) setup(view); };

  function acc() {
    const v = view, st = v.stats || {}, d = v.day || {};
    const ret = v.start ? (v.equity / v.start - 1) * 100 : null;
    $('dkAcc').innerHTML = `
      <div class="dk-acc-top"><div><div class="muted">${v.mode === 'mt5demo' ? 'Эквити демо-счёта' : 'Эквити'}</div><div class="dk-big" data-noi18n>${f2(v.equity)} <small>USD</small></div></div>
        <div class="dk-acc-r"><div class="muted">Сегодня</div><div class="dk-mid ${d.pnl > 0 ? 'pos' : d.pnl < 0 ? 'neg' : ''}" data-noi18n>${money(d.pnl)}</div>${d.halted ? '<div class="dk-tag-bad">дневной стоп</div>' : ''}</div></div>
      ${spark(v.equityCurve, v.start)}
      <div class="dk-kv">
        <span>${T('Старт')}</span><b data-noi18n>${f2(v.start)}${ret !== null ? ` <i class="${ret >= 0 ? 'pos' : 'neg'}">${ret >= 0 ? '+' : ''}${ret.toFixed(2)}%</i>` : ''}</b>
        <span>${T('Сделок')}</span><b data-noi18n>${st.n ?? 0}${st.win !== null && st.win !== undefined ? ` · ${st.win}%` : ''}</b>
        <span>PF</span><b data-noi18n>${st.pf ?? '—'}</b>
        <span>${T('Итог сделок')}</span><b class="${st.net >= 0 ? 'pos' : 'neg'}" data-noi18n>${money(st.net)}</b>
        <span>${T('Входов сегодня')}</span><b data-noi18n>${d.trades ?? 0} / ${v.cfg ? v.cfg.risk.maxTradesDay : '—'}</b>
        <span>${T('Риск на сделку')}</span><b data-noi18n>${v.cfg ? v.cfg.risk.riskPct + '%' : '—'}</b>
      </div>${v.mode === 'mt5demo' && v.magic ? `<div class="muted dk-small" data-noi18n>magic ${v.magic}</div>` : ''}`;
  }
  // four numbers on top: account, today, open positions, trades
  function stats() {
    const v = view, st = v.stats || {}, d = v.day || {}, r = v.cfg ? v.cfg.risk : null;
    const dayPct = Number.isFinite(d.pnl) && d.startEq > 0 ? d.pnl / d.startEq * 100 : null;
    const cell = (l, val, sub, cls = '') => `<div class="dk-stat"><span class="muted">${l}</span><b class="${cls}" data-noi18n>${val}</b><span class="muted dk-small">${sub}</span></div>`;
    $('dkStats').innerHTML =
      cell(T(v.mode === 'mt5demo' ? 'Эквити демо-счёта' : 'Счёт'), `${f2(v.equity)} <small>USD</small>`, `${T('Старт')} <span data-noi18n>${f2(v.start)}</span>`) +
      cell(T('Сегодня'), dayPct !== null ? `${dayPct >= 0 ? '+' : ''}${dayPct.toFixed(2)}%` : money(d.pnl), d.halted ? T('дневной стоп') : `${T('Входов сегодня')} <span data-noi18n>${d.trades ?? 0}${r ? ' / ' + r.maxTradesDay : ''}</span>`, d.pnl > 0 ? 'pos' : d.pnl < 0 ? 'neg' : '') +
      cell(T('Открыто'), `${(v.positions || []).length}${r ? ' / ' + r.maxOpen : ''}`, r ? `${T('Риск на сделку')} <span data-noi18n>${r.riskPct}%</span>` : '') +
      cell(T('Сделок'), String(st.n ?? 0), `PF <span data-noi18n>${st.pf ?? '—'}</span>${st.win !== null && st.win !== undefined ? ` · ${T('винрейт')} <span data-noi18n>${st.win}%</span>` : ''}`);
  }
  // the pipeline as a row of tiles: what each panda said last
  const PIPE = ['scanner', 'analyst', 'calendar', 'news', 'risk', 'treasurer', 'chief', 'executor'];
  function team() {
    const ag = (view && view.agents) || {};
    $('dkTeam').innerHTML = PIPE.map(a => { const x = ag[a] || {}; return `<button class="dk-tile s-${x.state || 'none'}" data-a="${a}" style="--c:${OF.ACC[a]}" title="${esc(x.text ? T(x.text) : '')}"><i></i><b>${OF.NAMES[a]}</b><span data-noi18n>${esc(x.text ? T(x.text) : '—')}</span></button>`; }).join('');
    $('dkTeam').querySelectorAll('.dk-tile').forEach(el => el.onclick = () => { filter = el.dataset.a; filt.value = filter; $('dkRaw').open = true; renderLog(); $('dkRaw').scrollIntoView({ block: 'nearest' }); });
  }
  function spark(curve, start) {
    if (!curve || curve.length < 2) return '';
    const v = curve.map(c => c[1]), lo = Math.min(...v, start), hi = Math.max(...v, start), sp = hi - lo || 1, Wd = 340, Hd = 54;
    const X = i => (i / (v.length - 1) * Wd).toFixed(1), Y = x => (Hd - 3 - (x - lo) / sp * (Hd - 6)).toFixed(1), up = v[v.length - 1] >= start, col = up ? '#3ddc84' : '#ef5350';
    const pts = v.map((x, i) => `${X(i)},${Y(x)}`).join(' ');
    return `<div class="dk-spark"><svg viewBox="0 0 ${Wd} ${Hd}" preserveAspectRatio="none"><line x1="0" x2="${Wd}" y1="${Y(start)}" y2="${Y(start)}" stroke="#5d606b" stroke-dasharray="3 3" stroke-width="1"/><polygon points="0,${Hd} ${pts} ${Wd},${Hd}" fill="${col}" opacity=".12"/><polyline points="${pts}" fill="none" stroke="${col}" stroke-width="1.5" vector-effect="non-scaling-stroke"/></svg><span class="dk-sp-hi" data-noi18n>${f2(hi)}</span><span class="dk-sp-lo" data-noi18n>${f2(lo)}</span></div>`;
  }
  // one card per signal: the market, the direction, what each of the eight agents said, the chief's decision, the trade's result
  function setups() {
    const L = (view.setups || []).slice().reverse();
    $('dkSuN').textContent = L.length ? String(L.length) : '';
    const DEC = { go: ['Вошли', 'ok'], skip: ['Пропуск', 'na'], fail: ['Ордер не прошёл', 'bad'] };
    $('dkSetups').innerHTML = L.map(su => {
      const by = {}; for (const st of su.steps) by[st.agent] = st;
      const dots = OF.AGENTS.map(a => { const st = by[a]; return `<i class="dk-dotA ${st ? 's-' + st.state : 's-none'}" style="--c:${OF.ACC[a]}" title="${esc(T(OF.NAMES[a]))}${st ? ': ' + esc(st.text) : ''}" data-noi18n></i>`; }).join('');
      const dec = DEC[su.decision] || ['Решается…', 'na'], r = su.result, open = su.decision === 'go' && !r;
      const res = r ? `<span class="dk-chip ${r.net >= 0 ? 'ok' : 'bad'}" data-noi18n>${money(r.net)}${r.r !== null && r.r !== undefined ? ` · ${r.r >= 0 ? '+' : ''}${r.r}R` : ''}</span>` : open ? '<span class="dk-chip m-mt5demo">в позиции</span>' : '';
      const body = openSu.has(su.id) ? `<div class="dk-su-steps">${su.steps.map(st => `<div class="dk-row s-${st.state}"><span class="dk-ag" style="--c:${OF.ACC[st.agent]}">${OF.NAMES[st.agent]}</span><span class="dk-tx">${esc(st.text)}</span></div>`).join('')}</div>` : '';
      return `<div class="dk-su ${su.decision || ''} ${openSu.has(su.id) ? 'open' : ''}" data-id="${su.id}"><div class="dk-su-h"><b class="${su.side === 'long' ? 'pos' : 'neg'}" data-noi18n>${su.side === 'long' ? '▲ LONG' : '▼ SHORT'}</b><span data-noi18n>${esc(su.symbol)} ${esc(su.interval)}</span><span class="spacer"></span><span class="muted" data-noi18n>${utc(su.t)}</span></div>
        <div class="dk-su-m"><span class="dk-dots">${dots}</span><span class="spacer"></span><span class="dk-chip ${dec[1]}">${dec[0]}</span>${res}</div>
        ${su.decision === 'skip' && su.why ? `<div class="dk-su-why">${esc(su.why.join('; '))}</div>` : su.decision === 'go' ? `<div class="dk-su-why" data-noi18n>${pxs(su.symbol, su.entry ?? su.fill)} · SL ${pxs(su.symbol, su.sl)} · TP ${pxs(su.symbol, su.tp)} · ${su.qty} · ${T('риск')} ${su.riskMoney} USD</div>` : ''}${body}</div>`;
    }).join('') || `<div class="muted dk-small">${T('Сетапов пока нет: Сканер ждёт сигнал стратегии на закрытии бара.')}</div>`;
    $('dkSetups').querySelectorAll('.dk-su').forEach(el => el.onclick = () => { const id = el.dataset.id; if (openSu.has(id)) openSu.delete(id); else openSu.add(id); setups(); });
  }
  function positions() {
    const ps = view.positions || [], cl = (view.closed || []).slice(-8).reverse();
    $('dkPosN').textContent = `${ps.length} / ${view.cfg.risk.maxOpen}`;
    const pnl = p => { const px = p.last ?? p.entry; return Number.isFinite(p.profit) ? p.profit : (px - p.entry) * (p.side === 'long' ? 1 : -1) * p.qty * p.valuePerUnit; };
    $('dkPos').innerHTML = (ps.length ? `<table class="dk-tbl"><tr><th>Символ</th><th>Объём</th><th>Вход</th><th>SL / TP</th><th>P&L</th><th></th></tr>${ps.map(p => { const v = pnl(p); return `<tr><td data-noi18n><b class="${p.side === 'long' ? 'pos' : 'neg'}">${p.side === 'long' ? '▲' : '▼'}</b> ${esc(p.symbol)}</td><td data-noi18n>${p.qty}</td><td data-noi18n>${pxs(p.symbol, p.entry)}</td><td data-noi18n>${pxs(p.symbol, p.sl)}<br>${pxs(p.symbol, p.tp)}</td><td class="${v >= 0 ? 'pos' : 'neg'}" data-noi18n>${money(v)}</td><td><button class="dk-mini" data-close="${p.id}" title="Закрыть позицию">✕</button></td></tr>`; }).join('')}</table>` : `<div class="muted dk-small">Открытых позиций нет</div>`)
      + (cl.length ? `<details class="dk-cl"><summary>Последние сделки (${cl.length})</summary><table class="dk-tbl">${cl.map(c => `<tr><td data-noi18n>${c.side === 'long' ? '▲' : '▼'} ${esc(c.symbol)}</td><td data-noi18n>${utc(c.xt)}</td><td>${esc(T(EXIT[c.why] || c.why))}</td><td class="${c.net >= 0 ? 'pos' : 'neg'}" data-noi18n>${money(c.net)}${c.r !== null && c.r !== undefined ? ` · ${c.r}R` : ''}</td></tr>`).join('')}</table></details>` : '');
    $('dkPos').querySelectorAll('[data-close]').forEach(b => b.onclick = async () => {
      if (!confirm(T(view.mode === 'mt5demo' ? 'Закрыть позицию на демо-счёте по рынку?' : 'Закрыть позицию по текущей цене?'))) return;
      b.disabled = true; const r = await api(`/api/desk/${view.id}/close`, { pid: b.dataset.close }); if (!r.ok) alert(r.error); full();
    });
  }
  const EXIT = { sl: 'стоп', tp: 'тейк', strategy: 'выход стратегии', manual: 'вручную', broker: 'брокер', reverse: 'разворот' };
  function news() {
    const n = view.news || {}, cfg = view.cfg.news;
    const imp = { High: 'hi', Medium: 'md', Low: 'lo' };
    const ev = (n.next || []).map(e => `<div class="dk-ev"><span class="dk-imp ${imp[e.impact] || ''}"></span><span data-noi18n>${utc(e.t)}</span><b data-noi18n>${esc(e.country)}</b><span data-noi18n>${esc(e.title)}</span></div>`).join('');
    const mood = n.mood && n.mood.assets ? Object.entries(n.mood.assets).map(([k, m]) => `<div class="dk-mood"><b data-noi18n>${esc(k)}</b><span class="dk-mbar"><i style="left:${50 + Math.min(0, m.score) * 50}%;width:${Math.abs(m.score) * 50}%" class="${m.score >= 0 ? 'pos' : 'neg'}"></i></span><span data-noi18n class="${m.score >= 0 ? 'pos' : 'neg'}">${m.score >= 0 ? '+' : ''}${m.score}</span><div class="dk-why" data-noi18n>${esc(m.why || '')}</div></div>`).join('') : '';
    const heads = (n.heads || []).slice(0, 8).map(h => `<div class="dk-hl" data-noi18n>${h.t ? `<span>${utc(h.t).slice(6)}</span>` : ''}${esc(h.title)}</div>`).join('');
    const errs = Object.entries(n.feedsErr || {}).filter(([, v]) => v).map(([u, v]) => `${new URL(u).hostname}: ${v}`);
    $('dkNews').innerHTML = `
      ${cfg.calendar ? `<div class="dk-sub">Календарь · пауза ${cfg.before} мин до и ${cfg.after} мин после</div>${ev || `<div class="muted dk-small">${n.calAt ? 'Важных событий по этим валютам впереди нет' : 'Календарь ещё не загружен'}</div>`}${n.calErr ? `<div class="dk-err-s" data-noi18n>${esc(n.calErr)}</div>` : ''}` : '<div class="muted dk-small">Календарь выключен</div>'}
      ${cfg.headlines ? `<div class="dk-sub">Настроение заголовков${cfg.moodFilter ? ' · фильтр включён' : ' · для информации'}</div>${mood || `<div class="muted dk-small">${n.moodErr ? '' : 'Оценки ещё нет — появится после первых заголовков'}</div>`}${n.mood && n.mood.summary ? `<div class="dk-why" data-noi18n>${esc(n.mood.summary)}</div>` : ''}${n.moodErr ? `<div class="dk-err-s" data-noi18n>${esc(n.moodErr)}</div>` : ''}
        <details class="dk-cl"><summary>Заголовки</summary>${heads || '<div class="muted dk-small">пока пусто</div>'}${errs.length ? `<div class="dk-err-s" data-noi18n>${esc(errs.join('; '))}</div>` : ''}</details>` : ''}`;
  }
  function markets() {
    const mk = view.mk || {};
    $('dkMk').innerHTML = Object.entries(mk).map(([k, m]) => `<div class="dk-mkc ${m.error ? 'bad' : ''}"><b data-noi18n>${esc(m.symbol)} ${esc(m.interval)}</b><span class="muted" data-noi18n>${esc(m.src)}</span>
      <span class="dk-small" data-noi18n>${T('бэктест')}: ${m.base.n} ${T('сд.')}, PF ${m.base.pf ?? '—'}, ${m.base.win ?? '—'}%</span><span class="dk-small muted" data-noi18n>${T('последний бар')} ${utc(m.lastBar)}</span>${m.error ? `<span class="dk-err-s" data-noi18n>${esc(m.error)}</span>` : ''}</div>`).join('')
      + `<div class="dk-mkc dk-strat"><b data-noi18n>${esc(view.title || '')}</b><span class="muted dk-small">${esc(T(SRC[view.strategy?.source] || 'стратегия'))}</span></div>`;
  }
  const SRC = { chart: 'со графика', library: 'из библиотеки', mine: 'мой скрипт', builder: 'из конструктора', panda: 'от Panda' };
  function renderLog() {
    if (!view) return;
    let L = view.log || [];
    if (filter === 'trades') L = L.filter(e => ['chief', 'executor'].includes(e.agent) || e.kind);
    else if (filter !== 'all') L = L.filter(e => e.agent === filter);
    $('dkLog').innerHTML = L.slice(-150).reverse().map(e => `<div class="dk-row s-${e.state}"><span class="dk-t" data-noi18n>${hms(e.t)}</span><span class="dk-ag" style="--c:${OF.ACC[e.agent]}">${OF.NAMES[e.agent]}</span><span class="dk-tx">${esc(e.text)}</span></div>`).join('') || `<div class="muted dk-small">${T('Пока тихо: агенты ждут закрытия бара.')}</div>`;
  }

  // ───────── setup dialog (new desk / settings of an existing one)
  function overlay(cls) {
    const ov = document.createElement('div'); ov.className = 'ind-ov vd-ov dk-ov2';
    const dlg = document.createElement('div'); dlg.className = 'ind-dlg vd-dlg ' + (cls || ''); ov.appendChild(dlg); document.body.appendChild(ov);
    const onKey = e => { if (e.key === 'Escape') { e.stopPropagation(); close2(); } };
    const close2 = () => { document.removeEventListener('keydown', onKey, true); ov.remove(); };
    document.addEventListener('keydown', onKey, true);
    return { ov, dlg, close: close2 };
  }
  const TFS = ['1m', '3m', '5m', '15m', '30m', '1h', '4h', '1d'];
  async function setup(existing) {
    const edit = !!existing, c = existing ? existing.cfg : null;
    const R = c ? c.risk : { riskPct: 1, maxOpen: 3, maxPerSymbol: 1, dailyLossPct: 3, maxTradesDay: 10, maxSpreadX: 3, slMode: 'strategy', slAtr: 1.5, slPct: 0.5, tpMode: 'strategy', tpR: 2, followExits: true, allowMinLot: false, sessionFrom: '', sessionTo: '' };
    const NW = c ? c.news : { calendar: true, impact: ['High'], before: 30, after: 30, headlines: true, moodEvery: 30, moodFilter: false, moodBlock: 0.6, feeds: ['https://www.fxstreet.com/rss/news', 'https://cointelegraph.com/rss'] };
    const AN = c ? c.analyst : { minPf: 0 };
    const { dlg, close: close2 } = overlay('dk-setup');
    let lib = [], mine = [], built = null;
    if (!edit) { const [l, m] = await Promise.all([api('/api/library'), api('/api/scripts')]); lib = (Array.isArray(l) ? l : []).filter(x => /страт|strateg/i.test(x.category + ' ' + x.name + ' ' + x.file)); mine = Array.isArray(m) ? m : []; await loadList(); }
    const chart = S.scripts.filter(isStrategy);
    const markets = edit ? c.markets.slice() : [{ symbol: S.symbol, interval: TFS.includes(S.interval) ? S.interval : '5m' }];
    const num = (id, v, step = 'any', min = '') => `<input type="number" id="${id}" value="${v}" step="${step}" ${min !== '' ? `min="${min}"` : ''} data-noi18n>`;
    dlg.innerHTML = `<div class="ind-h"><b>${edit ? 'Настройки деска' : 'Новый деск'}</b><span class="sp"></span><button class="ind-x" title="Закрыть (Esc)">✕</button></div>
      <div class="ind-b vd-b dk-form">
        <div class="ind-row"><span class="ind-lbl">Название</span><span class="sp"></span><input type="text" id="dsName" data-noi18n value="${esc(edit ? existing.name : 'Мой деск')}"></div>
        ${edit ? `<div class="vd-meta" data-noi18n>${esc(existing.title)} · ${esc(c.markets.map(m => m.symbol + ' ' + m.interval).join(', '))} · ${esc(T(MODE_TXT[c.mode]))}</div><p class="vd-hint">Стратегия, рынки и режим задают деск — чтобы их сменить, соберите новый деск.</p>` : `
        <div class="ind-grp">1. Стратегия</div>
        <div class="dk-src" id="dsSrc">
          ${chart.map((s, i) => `<label class="dk-opt"><input type="radio" name="dsS" value="chart:${i}" ${i === 0 ? 'checked' : ''}><span>На графике: <b data-noi18n>${esc(s.result?.title || s.name)}</b></span></label>`).join('')}
          <label class="dk-opt"><input type="radio" name="dsS" value="lib" ${chart.length ? '' : 'checked'}><span>Из библиотеки</span><select id="dsLib" data-noi18n>${lib.map(x => `<option value="${esc(x.file)}">${esc(x.name)}</option>`).join('') || '<option value="">—</option>'}</select></label>
          <label class="dk-opt"><input type="radio" name="dsS" value="mine" ${mine.length ? '' : 'disabled'}><span>Мои скрипты</span><select id="dsMine" data-noi18n>${mine.map(x => `<option value="${esc(x.file)}">${esc(x.name)}</option>`).join('') || '<option value="">—</option>'}</select></label>
          <label class="dk-opt"><input type="radio" name="dsS" value="builder"><span>Конструктор правил без кода</span><button class="st-btn" id="dsBuild" type="button">Собрать правила…</button><span class="muted dk-small" id="dsBuilt"></span></label>
          <div class="dk-opt dk-panda"><span>Нужна своя идея словами?</span><button class="st-btn" id="dsPanda" type="button">${PANDA}<span>Попросить Panda</span></button></div>
        </div>
        <p class="vd-hint">Деск берёт стоп и тейк из strategy.exit(stop=…, limit=…) стратегии. Если стопа нет — ставит свой по ATR (ниже).</p>
        <div class="ind-grp">2. Рынки <span class="muted">(до 8)</span></div>
        <div id="dsMk"></div>
        <div class="dk-row-btns"><button class="st-btn" id="dsAddCur" type="button">＋ Текущий график</button><button class="st-btn" id="dsAdd" type="button">＋ Рынок</button></div>
        <div class="ind-grp">3. Что делает Исполнитель</div>
        <label class="dk-opt dk-mode"><input type="radio" name="dsMode" value="signals"><span><b>Сигналы</b> — деск сам ничего не открывает: каждый сетап, прошедший всех агентов, приходит в Telegram с входом, стопом, тейком и объёмом. Результаты считаются как на бумаге.</span></label>
        <label class="dk-opt dk-mode"><input type="radio" name="dsMode" value="paper" checked><span><b>Бумажный счёт</b> — сделки на виртуальном счёте с реальными котировками и издержками. Стартовый баланс: ${num('dsStart', 10000, 100, 10)} USD</span></label>
        <label class="dk-opt dk-mode ${mt5.ready ? '' : 'off'}"><input type="radio" name="dsMode" value="mt5demo" ${mt5.ready ? '' : 'disabled'}><span><b>MT5 демо</b> — ордера уходят в MetaTrader 5, только если терминал на демо-счёте; на реальном деск откажется. ${mt5.ready ? `<span class="muted" data-noi18n>${esc(mt5.server)}</span>` : '<span class="muted">MT5 не подключён</span>'}</span></label>`}
        <div class="ind-grp">${edit ? '' : '4. '}Риск-менеджер и Казначей</div>
        <div class="dk-grid">
          <label>Риск на сделку, %</label>${num('dsRisk', R.riskPct, 0.1, 0.01)}
          <label>Позиций одновременно</label>${num('dsMaxOpen', R.maxOpen, 1, 1)}
          <label>Позиций на символ</label>${num('dsPerSym', R.maxPerSymbol, 1, 1)}
          <label>Дневной лимит убытка, %</label>${num('dsDay', R.dailyLossPct, 0.5, 0)}
          <label>Входов в день</label>${num('dsTrades', R.maxTradesDay, 1, 1)}
          <label>Спред не шире обычного ×</label>${num('dsSpread', R.maxSpreadX, 0.5, 0)}
          <label>Стоп</label><select id="dsSl"><option value="strategy">из стратегии, иначе ATR</option><option value="atr">ATR</option><option value="pct">процент от цены</option></select>
          <label>Стоп: ATR × / %</label><span class="dk-two">${num('dsSlAtr', R.slAtr, 0.1, 0.1)}${num('dsSlPct', R.slPct, 0.05, 0.01)}</span>
          <label>Тейк</label><select id="dsTp"><option value="strategy">из стратегии</option><option value="r">в R от стопа</option><option value="none">без тейка</option></select>
          <label>Тейк, R</label>${num('dsTpR', R.tpR, 0.1, 0.1)}
          <label>Окно входов, UTC</label><span class="dk-two"><input type="text" id="dsFrom" placeholder="07:00" value="${esc(R.sessionFrom)}" data-noi18n><input type="text" id="dsTo" placeholder="21:00" value="${esc(R.sessionTo)}" data-noi18n></span>
        </div>
        <label class="ind-bool"><input type="checkbox" id="dsFollow" ${R.followExits ? 'checked' : ''}> <span>Закрывать, когда стратегия сама выходит (выходы и развороты)</span></label>
        <label class="ind-bool"><input type="checkbox" id="dsMinLot" ${R.allowMinLot ? 'checked' : ''}> <span>Если минимальный лот рискует больше заданного % — всё равно входить минимальным</span></label>
        <div class="ind-grp">Аналитик</div>
        <div class="dk-grid"><label>Не входить, если PF режима в бэктесте ниже</label>${num('dsMinPf', AN.minPf, 0.1, 0)}</div>
        <p class="vd-hint">0 — Аналитик только пишет оценку. Режим = тренд/флэт, волатильность и сессия бара перед входом; PF — как стратегия торговала в таком режиме на истории.</p>
        <div class="ind-grp">Календарь и Новостник</div>
        <label class="ind-bool"><input type="checkbox" id="dsCal" ${NW.calendar ? 'checked' : ''}> <span>Пауза вокруг важных новостей по валютам символа</span></label>
        <div class="dk-grid"><label>До / после события, мин</label><span class="dk-two">${num('dsBefore', NW.before, 5, 0)}${num('dsAfter', NW.after, 5, 0)}</span>
          <label>Важность</label><select id="dsImp"><option value="High">только высокая</option><option value="High,Medium">высокая и средняя</option></select></div>
        <label class="ind-bool"><input type="checkbox" id="dsHead" ${NW.headlines ? 'checked' : ''}> <span>Читать заголовки (RSS) и оценивать настроение через Claude (Haiku, ваша подписка)</span></label>
        <div class="dk-grid"><label>Оценивать раз в, мин</label>${num('dsEvery', NW.moodEvery, 5, 10)}</div>
        <label class="ind-bool"><input type="checkbox" id="dsMoodF" ${NW.moodFilter ? 'checked' : ''}> <span>Фильтр: не входить против сильного фона новостей (|оценка| ≥ ${num('dsMoodB', NW.moodBlock, 0.1, 0.1)})</span></label>
        <details class="dk-cl"><summary>Ленты новостей</summary><textarea id="dsFeeds" rows="3" data-noi18n>${esc(NW.feeds.join('\n'))}</textarea></details>
        <label class="ind-bool"><input type="checkbox" id="dsTg" ${!c || c.telegram ? 'checked' : ''}> <span>Сообщать о сделках в Telegram (если подключён в «Сигналах»)</span></label>
      </div>
      <div class="ind-f"><span class="dk-ferr" id="dsErr" data-noi18n></span><span class="sp"></span><button class="ind-btn" data-a="close">Отмена</button><button class="ind-btn pri" data-a="go">${edit ? 'Сохранить' : 'Собрать деск'}</button></div>`;
    dlg.querySelector('#dsSl').value = R.slMode; dlg.querySelector('#dsTp').value = R.tpMode; dlg.querySelector('#dsImp').value = NW.impact.includes('Medium') ? 'High,Medium' : 'High';
    dlg.querySelector('.ind-x').onclick = close2; dlg.querySelector('[data-a="close"]').onclick = close2;
    const err = t => { dlg.querySelector('#dsErr').textContent = t || ''; };
    if (!edit) {
      const mkBox = dlg.querySelector('#dsMk');
      const drawMk = () => {
        mkBox.innerHTML = markets.map((m, i) => `<div class="dk-mrow"><input type="text" value="${esc(m.symbol)}" data-i="${i}" class="dsSym" data-noi18n placeholder="XAUUSD"><select data-i="${i}" class="dsTf" data-noi18n>${TFS.map(t => `<option ${t === m.interval ? 'selected' : ''}>${t}</option>`).join('')}</select><button class="dk-mini" data-rm="${i}" type="button" title="Убрать">✕</button></div>`).join('');
        mkBox.querySelectorAll('.dsSym').forEach(x => x.oninput = () => { markets[+x.dataset.i].symbol = x.value.trim().toUpperCase(); });
        mkBox.querySelectorAll('.dsTf').forEach(x => x.onchange = () => { markets[+x.dataset.i].interval = x.value; });
        mkBox.querySelectorAll('[data-rm]').forEach(x => x.onclick = () => { markets.splice(+x.dataset.rm, 1); drawMk(); });
      };
      drawMk();
      dlg.querySelector('#dsAddCur').onclick = () => { if (markets.length < 8 && !markets.some(m => m.symbol === S.symbol && m.interval === S.interval)) markets.push({ symbol: S.symbol, interval: TFS.includes(S.interval) ? S.interval : '5m' }); drawMk(); };
      dlg.querySelector('#dsAdd').onclick = () => { if (markets.length < 8) markets.push({ symbol: '', interval: '5m' }); drawMk(); };
      dlg.querySelector('#dsBuild').onclick = () => {
        if (!window.QLDeskBuilder) return alert(T('Конструктор не загрузился'));
        window.QLDeskBuilder.open(r => { built = r; dlg.querySelector('input[value="builder"]').checked = true; dlg.querySelector('#dsBuilt').textContent = r.name; });
      };
      dlg.querySelector('#dsPanda').onclick = () => {
        close2(); close();
        A.setChatCollapsed && A.setChatCollapsed(false);
        const p = $('prompt');
        if (p) { p.value = T('Сделай стратегию для деска: ') + '\n' + T('Требования деска: strategy() со strategy.entry и strategy.exit(stop = …, limit = …) — стоп обязателен; без перерисовки; поставь её на график.'); p.focus(); p.setSelectionRange(T('Сделай стратегию для деска: ').length, T('Сделай стратегию для деска: ').length); p.dispatchEvent(new Event('input')); }
      };
    }
    dlg.querySelector('[data-a="go"]').onclick = async e => {
      const v = id => dlg.querySelector('#' + id), n = id => Number(v(id).value), ch = id => v(id).checked;
      const body = {
        name: v('dsName').value.trim() || 'Деск',
        risk: { riskPct: n('dsRisk'), maxOpen: n('dsMaxOpen'), maxPerSymbol: n('dsPerSym'), dailyLossPct: n('dsDay'), maxTradesDay: n('dsTrades'), maxSpreadX: n('dsSpread'), slMode: v('dsSl').value, slAtr: n('dsSlAtr'), slPct: n('dsSlPct'), tpMode: v('dsTp').value, tpR: n('dsTpR'), followExits: ch('dsFollow'), allowMinLot: ch('dsMinLot'), sessionFrom: v('dsFrom').value.trim(), sessionTo: v('dsTo').value.trim() },
        analyst: { minPf: n('dsMinPf') },
        news: { calendar: ch('dsCal'), before: n('dsBefore'), after: n('dsAfter'), impact: v('dsImp').value.split(','), headlines: ch('dsHead'), moodEvery: n('dsEvery'), moodFilter: ch('dsMoodF'), moodBlock: n('dsMoodB'), feeds: v('dsFeeds').value.split(/\s+/).filter(Boolean) },
        telegram: ch('dsTg'),
      };
      if ((body.risk.sessionFrom || body.risk.sessionTo) && !(/^\d\d:\d\d$/.test(body.risk.sessionFrom) && /^\d\d:\d\d$/.test(body.risk.sessionTo))) return err(T('Окно входов: оба времени в виде ЧЧ:ММ или оба пустые'));
      e.target.disabled = true;
      if (edit) {
        const r = await api(`/api/desk/${existing.id}/settings`, body);
        e.target.disabled = false; if (!r.ok) return err(r.error);
        close2(); view = r.desk; full(); loadList(); return;
      }
      const src = (dlg.querySelector('input[name="dsS"]:checked') || {}).value || '';
      let code = '', inputs = {}, source = 'chart';
      if (src.startsWith('chart:')) { const s = chart[+src.slice(6)]; code = s.code; inputs = { ...(s.inputs || {}) }; delete inputs.__none; source = 'chart'; }
      else if (src === 'lib') { const f = v('dsLib').value; if (!f) { e.target.disabled = false; return err(T('Выберите стратегию из библиотеки')); } const r = await api(`/api/library/file?f=${encodeURIComponent(f)}`); code = r.code || ''; source = 'library'; }
      else if (src === 'mine') { const f = v('dsMine').value; const r = await api(`/api/scripts/file?f=${encodeURIComponent(f)}`); code = r.code || ''; source = 'mine'; }
      else if (src === 'builder') { if (!built) { e.target.disabled = false; return err(T('Сначала соберите правила в конструкторе')); } code = built.code; source = 'builder'; }
      const mk = markets.filter(m => m.symbol);
      if (!mk.length) { e.target.disabled = false; return err(T('Добавьте хотя бы один рынок')); }
      body.code = code; body.inputs = inputs; body.source = source; body.markets = mk;
      body.mode = (dlg.querySelector('input[name="dsMode"]:checked') || {}).value || 'paper';
      body.account = { start: n('dsStart') };
      e.target.textContent = T('Считаю бэктест по рынкам…');
      const r = await api('/api/desk/create', body);
      e.target.disabled = false; e.target.textContent = T('Собрать деск');
      if (!r.ok) return err(r.error);
      close2(); cur = r.desk.id; await loadList(); if (!isOpen()) open(cur); else render();
    };
  }

  setInterval(() => { loadList(); }, 30000); loadList();
  window.QLDesk = { open, close, setup };
})();
