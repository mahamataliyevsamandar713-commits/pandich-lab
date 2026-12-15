// Pandich Lab — «Форвард-тест на бумаге»: a strategy with frozen parameters trades on paper on every new closed bar;
// the journal keeps each fill as it appeared and the app compares it with what the backtest promised.
(() => {
  const A = window.QLApp; if (!A || A.EMBED) return;
  const { esc, S } = A;
  const T = s => (window.QLI18n ? window.QLI18n.t(s) : s);
  const f = (x, d = 2) => (x === Infinity ? '∞' : Number.isFinite(x) ? (+x).toFixed(d) : '—');
  const pct = x => (Number.isFinite(x) ? (x * 100).toFixed(0) + '%' : '—');
  const dt = t => (t ? new Date(t * 1000).toISOString().slice(0, 16).replace('T', ' ') : '—');
  const VERD = { early: 'na', ok: 'ok', warn: 'warn', crit: 'bad' };
  const CHK = { ok: ['✓', 'ok'], warn: ['!', 'warn'], crit: ['✕', 'bad'], na: ['–', 'na'] };
  const isStrategy = s => !!(s && s.result && (s.result.declaration === 'strategy' || s.result.strategy));
  const api = (p, b) => fetch(p, b === undefined ? undefined : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }).then(r => r.json()).catch(e => ({ ok: false, error: e.message }));

  function overlay(cls) {
    const ov = document.createElement('div'); ov.className = 'ind-ov vd-ov';
    const dlg = document.createElement('div'); dlg.className = 'ind-dlg vd-dlg ' + (cls || ''); ov.appendChild(dlg); document.body.appendChild(ov);
    const onKey = e => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
    const close = () => { document.removeEventListener('keydown', onKey, true); ov.remove(); if (dlg._onClose) dlg._onClose(); };
    document.addEventListener('keydown', onKey, true);
    return { ov, dlg, close };
  }
  const inputsTxt = o => Object.entries(o || {}).filter(([k]) => k !== '__none').map(([k, v]) => `${k} = ${v}`).join(', ') || T('по умолчанию');

  // ───────── start ─────────
  async function start(s, inputs) {
    s = s || S.scripts.find(x => x.id === S.selectedId && isStrategy(x)) || S.scripts.find(isStrategy);
    if (!s) { alert(T('Нет стратегии на графике. Форвард-тест работает со скриптом strategy(…) — попросите Panda сделать стратегию.')); return; }
    if (!s.result) { await A.runScript(s); A.renderAll(); }
    if (!isStrategy(s)) { alert(T('Это индикатор, а не strategy(…). Попросите Panda переделать его в стратегию с входами и выходами.')); return; }
    const inp = { ...(s.inputs || {}), ...(inputs || {}) }; delete inp.__none;
    const { dlg, close } = overlay('vd-setup fw-setup');
    dlg.innerHTML = `<div class="ind-h"><b>Форвард-тест на бумаге</b><span class="sp"></span><button class="ind-x" title="Закрыть (Esc)">✕</button></div>
      <div class="ind-b vd-b">
        <div class="vd-meta" data-noi18n>${esc(s.result.title || s.name)} · ${esc(S.symbol)} ${esc(S.interval)}</div>
        <p class="vd-lead">Стратегия будет торговать на бумаге в реальном времени: на каждом закрытом баре Lab записывает её входы и выходы в журнал — так, как они появились, с издержками брокера. Потом журнал сравнивается с тем, что обещал бэктест.</p>
        <div class="ind-row"><span class="ind-lbl">Название</span><span class="sp"></span><input type="text" id="fwName" data-noi18n value="${esc(s.result.title || s.name || 'Strategy')}"></div>
        <div class="ind-grp">Параметры замораживаются</div>
        <div class="fw-inp" data-noi18n>${esc(inputsTxt(inp))}</div>
        <p class="vd-hint">Дальнейшие правки скрипта на графике не меняют идущий тест. Хотите другие параметры — это новый тест.</p>
        <div class="ind-grp">Правила заданы до первой сделки</div>
        <ul class="fw-rules"><li>Первая контрольная точка — 20 закрытых сделок; до неё решений не принимаем.</li>
          <li>Предупреждение / критично: доля прибыльных и средний результат сделки хуже бэктеста на 1,96 / 2,58 стандартной ошибки; частота сделок за пределами 5% / 1% вероятности; просадка больше 70% / 100% от 95-го перцентиля Монте-Карло бэктеста; серия убытков длиннее 95-го перцентиля.</li>
          <li>Любая сделка, появившаяся задним числом или исчезнувшая с истории, — сразу «критично»: стратегия перерисовывает.</li></ul>
        <label class="ind-bool"><input type="checkbox" id="fwTg" checked> <span>Сообщать о сделках в Telegram (если подключён)</span></label>
        <p class="vd-hint">Сделки записываются, пока Pandich Lab запущен. Если программа была закрыта, пропущенные сделки найдутся при следующем запуске и будут отмечены «после перерыва».</p>
      </div>
      <div class="ind-f"><span class="sp"></span><button class="ind-btn" data-a="close">Отмена</button><button class="ind-btn pri" data-a="go">Запустить форвард</button></div>`;
    dlg.querySelector('.ind-x').onclick = close; dlg.querySelector('[data-a="close"]').onclick = close;
    dlg.querySelector('[data-a="go"]').onclick = async e => {
      e.target.disabled = true; e.target.textContent = T('Считаю бэктест…');
      const r = await api('/api/forward/start', { code: s.code, inputs: inp, symbol: S.symbol, interval: S.interval, name: dlg.querySelector('#fwName').value, telegram: dlg.querySelector('#fwTg').checked });
      if (!r.ok) { e.target.disabled = false; e.target.textContent = T('Запустить форвард'); alert(r.error); return; }
      close(); show(r.test.id);
    };
  }

  // ───────── list ─────────
  async function list() {
    const { dlg, close } = overlay('fw-list');
    const render = async () => {
      const r = await api('/api/forward');
      const rows = (r.tests || []).map(t => `<tr class="fw-row" data-id="${t.id}"><td><b data-noi18n>${esc(t.name)}</b><div class="vd-cl" data-noi18n>${esc(t.symbol)} ${esc(t.interval)} · ${esc(T('старт'))} ${dt(t.startBar)}</div></td>
        <td><span class="rs-v ${t.state === 'stopped' ? 'na' : VERD[t.verdict.code]}">${esc(T(t.state === 'stopped' ? 'ОСТАНОВЛЕН' : t.verdict.title))}</span></td><td class="v" data-noi18n>${t.n}${t.open ? ` + ${t.open}` : ''}</td><td class="v ${t.net >= 0 ? 'pos' : 'neg'}" data-noi18n>${f(t.net)}</td></tr>`).join('');
      dlg.innerHTML = `<div class="ind-h"><b>Форвард-тесты</b><span class="sp"></span><button class="ind-x" title="Закрыть (Esc)">✕</button></div>
        <div class="ind-b vd-b">${rows ? `<table class="vd-tbl fw-tbl"><tr><th>Стратегия</th><th>Состояние</th><th>Сделок</th><th>Итог</th></tr>${rows}</table>` : `<div class="ind-empty">Форвард-тестов пока нет. Поставить стратегию на форвард можно из отчёта проверки («Поставить на форвард») или правым кликом по графику.</div>`}</div>
        <div class="ind-f">${S.scripts.some(isStrategy) ? '<button class="ind-btn" data-a="new">Новый форвард</button>' : ''}<span class="sp"></span><button class="ind-btn pri" data-a="close">Закрыть</button></div>`;
      dlg.querySelector('.ind-x').onclick = close; dlg.querySelector('[data-a="close"]').onclick = close;
      const nb = dlg.querySelector('[data-a="new"]'); if (nb) nb.onclick = () => { close(); start(); };
      dlg.querySelectorAll('.fw-row').forEach(tr => { tr.onclick = () => { close(); show(tr.dataset.id); }; });
    };
    await render();
  }

  // ───────── detail ─────────
  const fmtCheck = (c, v) => {
    if (v === null || v === undefined) return '—';
    if (c.key === 'win') return pct(v);
    if (c.key === 'trl') return typeof v === 'number' ? String(Math.round(v)) : String(v);
    if (c.key === 'freq' || c.key === 'streak' || c.key === 'repaint') return String(Math.round(v * 10) / 10);
    return f(v);
  };
  function curveSvg(cmp, capital) {
    const pts = cmp.curve; if (pts.length < 2) return '';
    const W = 600, H = 120, ys = pts.map(p => p.eq), lo = Math.min(0, ...ys), hi = Math.max(0, ...ys), sy = v => H - 6 - (v - lo) / ((hi - lo) || 1) * (H - 12);
    const d = pts.map((p, i) => `${i ? 'L' : 'M'}${(i / (pts.length - 1) * W).toFixed(1)},${sy(p.eq).toFixed(1)}`).join('');
    return `<svg class="vd-eq" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none"><line x1="0" x2="${W}" y1="${sy(0)}" y2="${sy(0)}" stroke="#555" stroke-dasharray="3 3"/><path d="${d}" fill="none" stroke="${ys[ys.length - 1] >= 0 ? '#26a69a' : '#ef5350'}" stroke-width="1.6"/></svg>`;
  }
  // forward results by the market regime of the bar before entry
  const REG = [['trend', 'Тренд / флэт', ['тренд', 'флэт']], ['vol', 'Волатильность', ['тихо', 'обычно', 'бурно']], ['sess', 'Сессия (UTC)', ['Азия', 'Европа', 'США', 'вечер']]];
  function regRows(R) {
    if (!R || !Object.keys(R).length) return '';
    return `<table class="vd-tbl fw-pm"><tr><th>Режим при входе</th><th>Сделок</th><th>Доля прибыльных</th><th>Итог</th></tr>${REG.map(([d, title, keys]) => `<tr><td colspan="4" class="vd-cl">${esc(T(title))}</td></tr>` + keys.map(k => { const o = (R[d] || {})[k]; return o ? `<tr><td>${esc(T(k))}</td><td class="v" data-noi18n>${o.n}</td><td class="v" data-noi18n>${pct(o.w / o.n)}</td><td class="v ${o.net > 0 ? 'pos' : o.net < 0 ? 'neg' : ''}" data-noi18n>${f(o.net)}</td></tr>` : ''; }).join('')).join('')}</table>`;
  }
  async function show(id) {
    const { dlg, close } = overlay('vd-rep fw-rep');
    let timer = null, armDel = false;
    dlg._onClose = () => clearInterval(timer);
    const render = async () => {
      const r = await api('/api/forward/' + id);
      if (!r.ok) { dlg.innerHTML = `<div class="ind-h"><b>Форвард-тест</b><span class="sp"></span><button class="ind-x">✕</button></div><div class="ind-b vd-b"><div class="ind-empty">${esc(r.error || '')}</div></div>`; dlg.querySelector('.ind-x').onclick = close; return; }
      const t = r.test, c = t.cmp, V = t.state === 'stopped' ? { code: 'na', title: 'ОСТАНОВЛЕН', text: 'Тест остановлен: новые сделки не записываются. Журнал и сравнение сохранены.' } : t.verdict;
      const flags = j => [j.vanished ? T('исчезла с истории') : '', j.late ? T('задним числом') : '', j.gap ? T('после перерыва') : '', !j.xt && !j.vanished ? T('открыта') : ''].filter(Boolean).join(', ');
      const jr = t.journal.slice().reverse().map(j => `<tr class="${j.vanished || j.late ? 'bad' : ''}"><td data-noi18n>${dt(j.et)}</td><td><span>${esc(T(j.side === 'long' ? 'лонг' : 'шорт'))}</span></td><td class="v" data-noi18n>${f(j.ep, 5).replace(/0+$/, '').replace(/\.$/, '')}</td>
        <td data-noi18n>${dt(j.xt)}</td><td class="v" data-noi18n>${j.xp !== undefined && j.xp !== null ? f(j.xp, 5).replace(/0+$/, '').replace(/\.$/, '') : '—'}</td><td class="v ${j.net === undefined ? "" : j.net >= 0 ? "pos" : "neg"}" data-noi18n>${j.net !== undefined ? f(j.net) : "—"}</td><td class="v" data-noi18n>${j.mfe !== undefined ? `+${f(j.mfe, 1)} / −${f(j.mae, 1)}` : '—'}</td><td class="fw-fl">${esc(flags(j))}</td></tr>`).join('');
      dlg.innerHTML = `<div class="ind-h"><b data-noi18n>${esc(t.name)} · ${esc(t.symbol)} ${esc(t.interval)}</b><span class="sp"></span><button class="ind-x" title="Закрыть (Esc)">✕</button></div>
        <div class="ind-b vd-b">
          <div class="vd-verdict ${VERD[V.code] || 'na'}"><div class="vd-vt">${esc(V.title)}</div><div class="vd-vs">${esc(V.text)}</div></div>
          <div class="vd-meta"><span data-noi18n>${esc(T('старт'))} ${dt(t.startBar)} · ${esc(T('последний бар'))} ${dt(t.lastBar)} · ${esc(t.broker || t.src)}</span>${t.lastError ? ` · <span class="vd-w">${esc(T('ошибка'))}: <span data-noi18n>${esc(t.lastError)}</span></span>` : ''}</div>
          <div class="vd-meta"><span>Параметры (заморожены)</span>: <span data-noi18n>${esc(inputsTxt(t.inputs))}</span> · <span>издержки</span>: <span>${esc(t.costs.source || '')}</span></div>
          <div class="stats">
            <div class="stat"><div class="k">Закрыто сделок</div><div class="v" data-noi18n>${c.n}${c.open ? ` (+${c.open} ${esc(T('открыта'))})` : ''}</div></div>
            <div class="stat"><div class="k">Итог после издержек</div><div class="v ${c.net >= 0 ? 'pos' : 'neg'}" data-noi18n>${f(c.net)}</div></div>
            <div class="stat"><div class="k">Доля прибыльных</div><div class="v" data-noi18n>${pct(c.win)}</div></div>
            <div class="stat"><div class="k">Profit factor</div><div class="v" data-noi18n>${f(c.pf)}</div></div>
            <div class="stat"><div class="k">Макс. просадка</div><div class="v" data-noi18n>${f(c.dd)}</div></div>
            <div class="stat"><div class="k">Дней на форварде</div><div class="v" data-noi18n>${f(c.days, 1)}</div></div>
          </div>
          ${curveSvg(c, t.capital)}
          <div class="ind-grp">Форвард против бэктеста</div>
          <table class="vd-gates fw-chk">${c.checks.map(k => { const [ic, cls] = CHK[k.status] || CHK.na; return `<tr class="${k.status === 'crit' ? 'fail' : k.status === 'ok' ? 'pass' : k.status}"><td class="ic">${ic}</td><td>${esc(T(k.label))}</td><td class="v"><span>бэктест</span> <span data-noi18n>${esc(fmtCheck(k, k.bt))}</span></td><td class="v"><span>форвард</span> <span data-noi18n>${esc(fmtCheck(k, k.fw))}</span></td><td class="nt">${esc(k.note || '')}</td></tr>`; }).join('')}</table>
          <div class="vd-hint"><span>Бэктест</span>: <span data-noi18n>${t.base.n}</span> <span>сделок</span> <span data-noi18n>${dt(t.base.from)} … ${dt(t.base.to)}</span>, <span>доля прибыльных</span> <span data-noi18n>${pct(t.base.win)}</span>, <span>средняя сделка</span> <span data-noi18n>${f(t.base.avg)}</span>.</div>
          ${t.cats ? `<div class="ind-grp">Разбор сделок</div>
          <table class="vd-tbl fw-pm"><tr><th>Как прошла сделка</th><th>Форвард</th><th>Доля</th><th>Итог</th><th>В бэктесте</th></tr>${t.cats.map(k => { const b = (t.base.cats || []).find(x => x.k === k.k); const worse = b && k.n >= 3 && k.k.startsWith('loss') && k.share > b.share * 1.5 + 0.05; return `<tr class="${worse ? 'warn' : ''}"><td><span>${esc(T(k.label))}</span>${k.note ? `<div class="vd-cl">${esc(T(k.note))}</div>` : ''}</td><td class="v" data-noi18n>${k.n}</td><td class="v" data-noi18n>${pct(k.share)}</td><td class="v ${k.net > 0 ? 'pos' : k.net < 0 ? 'neg' : ''}" data-noi18n>${k.n ? f(k.net) : ''}</td><td class="v" data-noi18n>${b ? pct(b.share) : '—'}</td></tr>`; }).join('')}</table>
          <div class="vd-hint">Ход считается в ATR бара перед входом: лучший (MFE) и худший (MAE) за время сделки. Строка подсвечена, если такой убыток на форварде встречается заметно чаще, чем в бэктесте.</div>
          ${regRows(t.regs)}` : ''}
          <div class="ind-grp">Журнал бумажных сделок</div>
          ${jr ? `<table class="vd-tbl fw-jr"><tr><th>Вход</th><th>Сторона</th><th>Цена</th><th>Выход</th><th>Цена</th><th>Итог</th><th>MFE / MAE, ATR</th><th>Отметки</th></tr>${jr}</table>` : '<div class="ind-empty">Сделок пока нет. Первая появится, когда стратегия даст сигнал на закрытом баре.</div>'}
        </div>
        <div class="ind-f"><label class="ind-bool fw-tgl"><input type="checkbox" id="fwTg2" ${t.telegram ? 'checked' : ''}> <span>Telegram</span></label>
          <button class="ind-btn" data-a="chart">Открыть график</button><span class="sp"></span>
          <button class="ind-btn" data-a="del">${armDel ? T('Точно удалить?') : T('Удалить')}</button>
          <button class="ind-btn" data-a="${t.state === 'stopped' ? 'resume' : 'stop'}">${t.state === 'stopped' ? T('Возобновить') : T('Остановить')}</button>
          <button class="ind-btn pri" data-a="close">Закрыть</button></div>`;
      dlg.querySelector('.ind-x').onclick = close; dlg.querySelector('[data-a="close"]').onclick = close;
      dlg.querySelector('[data-a="chart"]').onclick = async () => { await A.setChart(t.symbol, t.interval); };
      dlg.querySelector('#fwTg2').onchange = e => api(`/api/forward/${id}/telegram`, { on: e.target.checked });
      const sr = dlg.querySelector('[data-a="stop"],[data-a="resume"]'); sr.onclick = async () => { await api(`/api/forward/${id}/${sr.dataset.a}`, {}); render(); };
      dlg.querySelector('[data-a="del"]').onclick = async () => { if (!armDel) { armDel = true; render(); return; } await api(`/api/forward/${id}/delete`, {}); close(); };
    };
    await render();
    timer = setInterval(() => { if (dlg.isConnected) render(); }, 15000);
  }

  function chatCard(t) {
    const el = document.createElement('div'); el.className = 'vd-card ' + (VERD[t.verdict.code] || '');
    el.innerHTML = `<div class="vd-ct">📝 <span>Форвард-тест запущен</span>: <b data-noi18n>${esc(t.name)}</b></div>
      <div class="vd-cl" data-noi18n>${esc(t.symbol)} ${esc(t.interval)} · ${esc(T('старт'))} ${dt(t.startBar)}</div><button class="st-chatbtn">Открыть</button>`;
    el.querySelector('button').onclick = () => show(t.id);
    return el;
  }

  window.QLForward = { start, list, show, chatCard, isStrategy };
})();
