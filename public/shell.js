/* Pandich Lab — app shell: light/dark theme, section rail on the left, timeframe shortcuts and the "Ask Panda" button in the header,
   status bar at the bottom. Loaded right after app.js; in a multi-chart cell (embed) only the theme part runs. */
(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const A = window.QLApp || {}, EMBED = !!A.EMBED;
  const KEY = 'ql.theme';
  const CHART = {
    dark: { bg: '#0D0F12', text: '#9AA1AC', grid: '#171A20', line: '#262B34' },
    light: { bg: '#FFFFFF', text: '#57606C', grid: '#EEF0F3', line: '#DDE1E7' },
  };
  const REPO = 'https://github.com/pandich93/pandich-lab';
  const getTheme = () => { try { return localStorage.getItem(KEY) === 'light' ? 'light' : 'dark'; } catch { return 'dark'; } };
  function applyTheme(t) {
    document.documentElement.dataset.theme = t;
    const c = CHART[t];
    try {
      if (A.chart) A.chart.applyOptions({ layout: { background: { color: c.bg }, textColor: c.text, panes: { separatorColor: c.line } },
        grid: { vertLines: { color: c.grid }, horzLines: { color: c.grid } }, rightPriceScale: { borderColor: c.line }, timeScale: { borderColor: c.line } });
    } catch { /* chart not ready */ }
    try { if (window.monaco) window.monaco.editor.setTheme(t === 'light' ? 'vs' : 'pandich'); } catch { /* editor not loaded */ }
    const b = $('themeBtn'); if (b) b.innerHTML = t === 'light' ? ICON.moon : ICON.sun;
    window.dispatchEvent(new CustomEvent('ql:theme', { detail: t }));
  }
  function setTheme(t) { try { localStorage.setItem(KEY, t); } catch { /* private mode */ } applyTheme(t); }
  window.addEventListener('storage', e => { if (e.key === KEY) applyTheme(getTheme()); }); // multi-chart cells and the Panda window follow
  const svg = d => `<svg viewBox="0 0 20 20" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const ICON = {
    chart: svg('<path d="M3 17V7M8 17V4M13 17v-7M18 17V9"/>'),
    desk: svg('<rect x="3" y="4" width="14" height="9" rx="1.5"/><path d="M7 17h6M10 13v4"/>'),
    search: svg('<path d="M8 3h4M9 3v5l-4.5 7.5A1 1 0 005.4 17h9.2a1 1 0 00.9-1.5L11 8V3"/>'),
    forward: svg('<path d="M3 15l5-5 3 3 6-7M13 6h4v4"/>'),
    library: svg('<path d="M4 4v12M8 4v12M12 5l4 11"/>'),
    journal: svg('<path d="M5 3h9a1 1 0 011 1v13l-5.5-3L4 17V4a1 1 0 011-1z"/>'),
    sun: svg('<circle cx="10" cy="10" r="3.2"/><path d="M10 2.5v2M10 15.5v2M2.5 10h2M15.5 10h2M4.8 4.8l1.4 1.4M13.8 13.8l1.4 1.4M4.8 15.2l1.4-1.4M13.8 6.2l1.4-1.4"/>'),
    moon: svg('<path d="M15.5 12A6.5 6.5 0 018 4.5 6.5 6.5 0 1015.5 12z"/>'),
    star: svg('<path d="M10 2.8l2.2 4.6 5 .7-3.6 3.5.9 5-4.5-2.4-4.5 2.4.9-5L2.8 8.1l5-.7z"/>'),
  };
  const PANDA = '<svg viewBox="0 0 24 24" width="30" height="30" aria-hidden="true"><circle cx="5.6" cy="6" r="3" fill="currentColor"/><circle cx="18.4" cy="6" r="3" fill="currentColor"/><circle cx="12" cy="13" r="8.4" fill="var(--panel)" stroke="currentColor" stroke-width="1.6"/><ellipse cx="8.7" cy="12.3" rx="1.9" ry="2.6" transform="rotate(-28 8.7 12.3)" fill="currentColor"/><ellipse cx="15.3" cy="12.3" rx="1.9" ry="2.6" transform="rotate(28 15.3 12.3)" fill="currentColor"/><ellipse cx="12" cy="16.4" rx="1.4" ry="1" fill="currentColor"/></svg>';

  applyTheme(getTheme());
  if (EMBED || document.body.classList.contains('chat-win')) return;

  function build() {
    // ── section rail
    const nav = document.createElement('nav'); nav.className = 'navrail'; nav.id = 'navRail'; nav.setAttribute('aria-label', 'Разделы');
    const deskOpen = () => { const p = $('dkPanel'); return !!p && !p.classList.contains('hidden'); };
    const closeDesk = () => { if (deskOpen() && window.QLDesk) window.QLDesk.close(); };
    const items = [
      { id: 'chart', label: 'График', icon: ICON.chart, run: closeDesk },
      { id: 'desk', label: 'Деск', icon: ICON.desk, run: () => window.QLDesk && window.QLDesk.open(), need: 'QLDesk' },
      { id: 'search', label: 'Автопоиск', icon: ICON.search, run: () => { closeDesk(); window.QLSearch.open(); }, need: 'QLSearch' },
      { id: 'forward', label: 'Форвард', icon: ICON.forward, run: () => { closeDesk(); window.QLForward.list(); }, need: 'QLForward' },
      { id: 'library', label: 'Библиотека', icon: ICON.library, run: () => { closeDesk(); window.QLLibrary.open(); }, need: 'QLLibrary' },
      { id: 'journal', label: 'Журнал', icon: ICON.journal, run: () => { closeDesk(); window.QLJournal.open(); }, need: 'QLJournal' },
    ].filter(i => !i.need || window[i.need]);
    nav.innerHTML = `<div class="nav-logo" title="Pandich Lab">${PANDA}</div>` +
      items.map(i => `<button class="nav-btn" data-nav="${i.id}">${i.icon}<span>${i.label}</span></button>`).join('') +
      `<div class="nav-sp"></div><a class="nav-btn nav-ico" id="starBtn" href="${REPO}" target="_blank" rel="noopener" title="Поставить звезду Pandich Lab на GitHub" aria-label="Поставить звезду Pandich Lab на GitHub">${ICON.star}</a><button class="nav-btn nav-ico" id="themeBtn" title="Тема: светлая / тёмная" aria-label="Тема: светлая / тёмная"></button>`;
    document.body.prepend(nav);
    for (const i of items) nav.querySelector(`[data-nav="${i.id}"]`).onclick = () => i.run();
    $('themeBtn').onclick = () => setTheme(getTheme() === 'light' ? 'dark' : 'light');
    $('themeBtn').innerHTML = getTheme() === 'light' ? ICON.moon : ICON.sun;
    const gear = $('settingsBtn'); if (gear) nav.appendChild(gear); // keeps its status dot and handlers
    const dot = document.querySelector('#dkBtn .dk-dot'), dn = nav.querySelector('[data-nav="desk"]'); // mirror the "desk is working" dot of the hidden top button
    if (dot && dn) { const m = document.createElement('i'); dn.appendChild(m); const cp = () => { m.className = dot.className; }; cp(); new MutationObserver(cp).observe(dot, { attributes: true, attributeFilter: ['class'] }); }
    const mark = () => { const d = deskOpen(); nav.querySelector('[data-nav="chart"]').classList.toggle('on', !d); nav.querySelector('[data-nav="desk"]')?.classList.toggle('on', d); };
    mark();
    const watchDesk = () => { const p = $('dkPanel'); if (!p) return false; new MutationObserver(mark).observe(p, { attributes: true, attributeFilter: ['class'] }); return true; };
    if (!watchDesk()) { const mo = new MutationObserver(() => { if (watchDesk()) { mo.disconnect(); mark(); } }); mo.observe(document.body, { childList: true }); }

    // ── header: timeframe shortcuts
    const tfBtn = $('tfBtn'), tfTxt = $('tfTxt');
    if (tfBtn && tfTxt && A.setChart && A.S) {
      const QUICK = ['1m', '5m', '15m', '1h', '4h', '1d'];
      const q = document.createElement('div'); q.className = 'tf-quick'; q.id = 'tfQuick';
      q.innerHTML = QUICK.map(t => `<button data-tf="${t}">${t === '1d' ? 'D' : t}</button>`).join('');
      tfBtn.parentElement.before(q);
      q.onclick = e => { const b = e.target.closest('button'); if (b && b.dataset.tf !== A.S.interval) A.setChart(null, b.dataset.tf); };
      const sync = () => { const cur = A.S.interval; let hit = false; q.querySelectorAll('button').forEach(b => { const on = b.dataset.tf === cur; b.classList.toggle('on', on); hit = hit || on; }); tfBtn.classList.toggle('other', !hit); };
      new MutationObserver(sync).observe(tfTxt, { childList: true, characterData: true, subtree: true }); sync();
    }
    // ── header: Ask Panda
    const tb = document.querySelector('.toolbar'), chat = $('chatPanel');
    if (tb && chat && A.setChatCollapsed) {
      const ask = document.createElement('button'); ask.className = 'btn ask'; ask.id = 'askPandaBtn'; ask.textContent = 'Спросить Panda'; ask.title = 'Показать или скрыть Panda (Ctrl+\\)';
      tb.appendChild(ask);
      ask.onclick = () => A.setChatCollapsed(!chat.classList.contains('collapsed'));
      const syncAsk = () => ask.classList.toggle('on', !chat.classList.contains('collapsed'));
      new MutationObserver(syncAsk).observe(chat, { attributes: true, attributeFilter: ['class'] }); syncAsk();
    }
    // ── a one-time ask for a GitHub star, after the app has helped a couple of times (two Panda answers or one validation report).
    // Asked once ever: either button closes it for good.
    const SK = 'ql.star.asked', WK = 'ql.star.wins';
    const lsGet = k => { try { return localStorage.getItem(k); } catch { return null; } };
    const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } };
    $('starBtn').addEventListener('click', () => lsSet(SK, '1'));
    window.addEventListener('ql:win', e => {
      if (lsGet(SK) || document.getElementById('starAsk')) return;
      const n = (+lsGet(WK) || 0) + (e.detail === 'report' ? 2 : 1); lsSet(WK, String(n));
      if (n < 2) return;
      const c = document.createElement('div'); c.className = 'star-ask'; c.id = 'starAsk'; c.setAttribute('role', 'dialog'); c.setAttribute('aria-label', 'Нравится Pandich Lab?');
      c.innerHTML = `<b>Нравится Pandich Lab?</b><p>Звезда на GitHub помогает другим трейдерам найти этот бесплатный инструмент. Это займёт пару секунд.</p>
        <div class="star-acts"><a class="btn ask" id="starAskGo" href="${REPO}" target="_blank" rel="noopener">${ICON.star}<span>Поставить звезду</span></a><button class="btn" id="starAskNo">Не сейчас</button></div>`;
      document.body.appendChild(c);
      const done = () => { lsSet(SK, '1'); c.remove(); };
      $('starAskGo').addEventListener('click', done); $('starAskNo').onclick = done;
    });
    // ── status bar: data status next to the backend badge
    const ds = $('dataStatus'), badge = $('backendBadge'); if (ds && badge) badge.after(ds);
    window.dispatchEvent(new Event('resize'));
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', build); else build();
  window.QLShell = { setTheme, getTheme };
})();
