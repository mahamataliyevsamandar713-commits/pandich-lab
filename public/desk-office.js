// Pandich Lab — «Деск»: the pixel office. Eight panda agents, each with its own outfit and desk. A step of the desk's pipeline makes
// the previous agent get up and carry the paper along the aisle to the next one; the chief stamps the decision; the wall screen shows
// the market of the current setup with entry / stop / target; a closed trade makes the whole team react.
// Everything is drawn in code on a 480×270 canvas scaled up without smoothing; texts are DOM over the canvas (translatable, crisp).
(() => {
  const W = 480, H = 270, AISLE = 200;
  const AGENTS = ['news', 'calendar', 'scanner', 'analyst', 'risk', 'treasurer', 'executor', 'chief'];
  const NAMES = { news: 'Новостник', calendar: 'Календарь', scanner: 'Сканер', analyst: 'Аналитик', risk: 'Риск-менеджер', treasurer: 'Казначей', executor: 'Исполнитель', chief: 'Шеф' };
  const DX = [22, 134, 246, 358], ROWY = [148, 232], DW = 84;
  const POS = {}; AGENTS.forEach((a, i) => { POS[a] = { x: DX[i % 4], y: ROWY[i < 4 ? 0 : 1], row: i < 4 ? 0 : 1 }; });
  const ACC = { news: '#ff7043', calendar: '#64b5f6', scanner: '#26a69a', analyst: '#9575cd', risk: '#fbc02d', treasurer: '#66bb6a', executor: '#ef5350', chief: '#ffd54f' };
  const SHIRT = { news: '#d9633a', calendar: '#4a86cf', scanner: '#1d8c81', analyst: '#6a4bb5', risk: '#c4941b', treasurer: '#2f8a3a', executor: '#c24040', chief: '#39464f' };
  const K = '#1b1b21', WH = '#f3f2ec', SH = '#d5d3cb', NO = '#2c2c33', PK = '#f2a7b5';
  const mkRnd = seed => { let s = seed; return () => ((s = (s * 9301 + 49297) % 233280) / 233280); };
  let rnd = mkRnd(7);

  // ───────── static scene
  function skyColors() {
    const h = new Date().getHours();
    if (h >= 7 && h < 17) return ['#7fb8f0', '#cfe6ff', false];
    if (h >= 17 && h < 20) return ['#e8875a', '#f7c98b', false];
    if (h >= 5 && h < 7) return ['#8f9fd6', '#f5c6a5', false];
    return ['#0c1a33', '#1f3359', true];
  }
  function drawScene(g) {
    const px = (x, y, w, h, c) => { g.fillStyle = c; g.fillRect(x | 0, y | 0, w | 0, h | 0); };
    rnd = mkRnd(7);
    px(0, 0, W, 100, '#22303b');
    for (let x = 0; x < W; x += 24) px(x, 0, 1, 100, '#273642');
    px(0, 96, W, 4, '#161f27'); px(0, 95, W, 1, '#2e3e4b');
    // floor
    px(0, 100, W, H - 100, '#6a523f');
    for (let y = 100; y < H; y += 8) { px(0, y, W, 1, '#5a4434'); for (let x = (y * 13) % 41; x < W; x += 41 + ((y * 7) % 13)) px(x, y + 1, 1, 7, '#5d4736'); }
    for (let i = 0; i < 120; i++) px(rnd() * W, 102 + rnd() * (H - 104), 2, 1, '#735a46');
    // the aisle runner between the two rows: this is where the pandas walk
    px(0, 178, W, 26, '#2c5753'); px(0, 180, W, 22, '#33625d');
    for (let x = 4; x < W; x += 8) { px(x, 180, 4, 1, '#3f7570'); px(x, 201, 4, 1, '#3f7570'); }
    // window
    const [top, bot, night] = skyColors();
    px(14, 12, 84, 68, '#76838f'); px(16, 14, 80, 64, top);
    for (let j = 0; j < 30; j++) px(16, 48 + j, 80, 1, j % 2 ? bot : top);
    if (night) for (let i = 0; i < 18; i++) px(17 + rnd() * 78, 15 + rnd() * 26, 1, 1, '#e8f0ff');
    for (const [x, y] of [[18, 54], [26, 42], [36, 58], [44, 36], [54, 50], [64, 44], [74, 56], [82, 40], [90, 52]]) { px(x, y, 7, 78 - y, night ? '#13243d' : '#5d6f86'); if (night) for (let k = y + 3; k < 76; k += 4) px(x + 3, k, 1, 1, '#ffd36b'); }
    px(55, 14, 2, 64, '#76838f'); px(16, 45, 80, 2, '#76838f'); px(12, 80, 88, 3, '#8d9aa6');
    // the wall screen (market chart drawn live)
    px(124, 6, 248, 86, '#3a4652'); px(126, 8, 244, 82, '#0b1014'); px(244, 92, 8, 4, '#2b343d');
    // clock
    px(384, 16, 22, 22, '#cfd8dc'); px(386, 18, 18, 18, '#f5f5f0');
    // bamboo poster
    px(418, 10, 50, 66, '#d9cfb0'); px(420, 12, 46, 62, '#efe6c8');
    for (const bx of [428, 441, 454]) { px(bx, 15, 3, 56, '#5c9e46'); for (let y = 22; y < 70; y += 10) px(bx, y, 3, 1, '#3d7a31'); px(bx + 3, 24 + (bx % 7), 6, 2, '#6fbf55'); px(bx - 6, 40 + (bx % 5), 6, 2, '#6fbf55'); }
    // water cooler + plants
    px(104, 62, 12, 12, '#9ad3f0'); px(105, 63, 10, 10, '#bfe6fa'); px(102, 74, 16, 24, '#d8dde2'); px(108, 80, 3, 2, '#5a6570');
    plant(px, 2, 150); plant(px, 462, 150); plant(px, 462, 236); plant(px, 2, 236);
  }
  function plant(px, x, y) {
    px(x, y + 16, 14, 12, '#8a5a3c'); px(x - 1, y + 15, 16, 3, '#a06c48');
    for (const [dx, h] of [[3, 22], [6, 28], [9, 18], [11, 24]]) { px(x + dx, y + 16 - h, 2, h, '#4e9a3e'); for (let k = 4; k < h; k += 6) px(x + dx, y + 16 - h + k, 2, 1, '#3a7a2e'); px(x + dx + 2, y + 18 - h, 4, 2, '#6fbf55'); }
  }

  function mount(host) {
    host.classList.add('dk-office'); host.innerHTML = '';
    const cv = document.createElement('canvas'); cv.width = W; cv.height = H; cv.className = 'dk-cv'; host.appendChild(cv);
    const ov = document.createElement('div'); ov.className = 'dk-ov'; host.appendChild(ov);
    const g = cv.getContext('2d'); g.imageSmoothingEnabled = false;
    const px = (x, y, w, h, c) => { g.fillStyle = c; g.fillRect(Math.round(x), Math.round(y), w | 0, h | 0); };
    const bgc = document.createElement('canvas'); bgc.width = W; bgc.height = H; const bg = bgc.getContext('2d');
    let bgAt = 0;
    const seatX = a => POS[a].x + 24, aisleX = a => POS[a].x + 24;
    const st = {}; for (const a of AGENTS) st[a] = { state: 'idle', icon: null, iconUntil: 0, mood: null, moodAt: 0, moodUntil: 0, workUntil: 0, phase: Math.random() * 4000, walk: null, paper: 0, sipAt: 0 };
    const notes = [], coins = []; let lastStep = null, chart = null, stamp = null, lastActivity = 0;
    const pct = (x, y) => `left:${(x / W * 100).toFixed(3)}%;top:${(y / H * 100).toFixed(3)}%`;
    const tags = {}, bubbles = {};
    for (const a of AGENTS) {
      const p = POS[a];
      const tag = document.createElement('div'); tag.className = 'dk-tag'; tag.dataset.a = a; tag.style.cssText = pct(p.x + DW / 2, p.y + 22);
      tag.innerHTML = `<i style="background:${ACC[a]}"></i>${NAMES[a]}`; ov.appendChild(tag); tags[a] = tag;
      tag.onclick = () => host.dispatchEvent(new CustomEvent('dk-agent', { detail: a }));
      const b = document.createElement('div'); b.className = 'dk-bubble hidden'; b.dataset.noi18n = ''; b.style.cssText = pct(seatX(a), p.y - 30); ov.appendChild(b); bubbles[a] = b;
    }
    const scrL = document.createElement('div'); scrL.className = 'dk-scr-l'; scrL.style.cssText = pct(129, 9); scrL.dataset.noi18n = ''; ov.appendChild(scrL);
    const scrR = document.createElement('div'); scrR.className = 'dk-scr-r'; scrR.style.cssText = `right:${((W - 367) / W * 100).toFixed(3)}%;top:${(9 / H * 100).toFixed(3)}%`; ov.appendChild(scrR);
    const lvl = {}; for (const k of ['sl', 'tp', 'en']) { const e = document.createElement('div'); e.className = `dk-lvl dk-lvl-${k} hidden`; e.dataset.noi18n = ''; ov.appendChild(e); lvl[k] = e; }
    const hit = document.createElement('div'); hit.className = 'dk-hits'; ov.appendChild(hit);
    for (const a of AGENTS) { const p = POS[a]; const d = document.createElement('button'); d.className = 'dk-hit'; d.title = NAMES[a]; d.style.cssText = `${pct(p.x, p.y - 30)};width:${(DW / W * 100).toFixed(2)}%;height:${(52 / H * 100).toFixed(2)}%`; d.onclick = () => host.dispatchEvent(new CustomEvent('dk-agent', { detail: a })); hit.appendChild(d); }

    // ───────── a panda: head 16×14, body 12×9, legs 4; footY = the pixel row under the feet
    function panda(a, cx, footY, o = {}) {
      const top = footY - 27, c = SHIRT[a], by = top + 14, f = o.face || 1;
      px(cx - 8, top, 5, 5, K); px(cx + 3, top, 5, 5, K);
      px(cx - 7, top + 2, 14, 12, WH); px(cx - 8, top + 4, 16, 8, WH); px(cx - 6, top + 13, 12, 1, SH);
      px(cx - 6, top + 6, 4, 4, K); px(cx + 2, top + 6, 4, 4, K);
      if (o.mood === 'happy') { px(cx - 5, top + 8, 2, 1, '#fff'); px(cx + 3, top + 8, 2, 1, '#fff'); px(cx - 2, top + 12, 4, 1, NO); px(cx - 3, top + 11, 1, 1, NO); px(cx + 2, top + 11, 1, 1, NO); }
      else if (o.mood === 'sad') { px(cx - 5, top + 8, 2, 1, '#fff'); px(cx + 3, top + 8, 2, 1, '#fff'); px(cx - 2, top + 12, 4, 1, NO); px(cx - 3, top + 13, 1, 1, NO); px(cx + 2, top + 13, 1, 1, NO); px(cx + 6, top + 9 + (o.tear || 0), 1, 2, '#81d4fa'); }
      else { if (!o.blink) { px(cx - 5, top + 7, 2, 2, '#fff'); px(cx + 3, top + 7, 2, 2, '#fff'); px(cx - 5 + (f > 0 ? 1 : 0), top + 8, 1, 1, K); px(cx + 3 + (f > 0 ? 1 : 0), top + 8, 1, 1, K); } px(cx - 1, top + 12, 2, 1, SH); }
      px(cx - 1, top + 10, 2, 1, NO); px(cx - 7, top + 10, 1, 1, PK); px(cx + 6, top + 10, 1, 1, PK);
      // body
      px(cx - 6, by, 12, 9, c);
      if (a === 'chief') { px(cx - 2, by, 4, 2, '#eceff1'); px(cx - 1, by + 1, 2, 6, '#e53935'); }
      if (a === 'analyst') px(cx - 1, by, 2, 5, '#311b92');
      if (a === 'treasurer') px(cx - 1, by + 3, 3, 3, '#ffd54f');
      if (a === 'risk') { px(cx - 6, by + 3, 12, 1, '#fff59d'); px(cx - 6, by + 6, 12, 1, '#fff59d'); }
      if (o.carry) { px(cx - 8, by + 2, 3, 4, K); px(cx + 5, by + 2, 3, 4, K); px(cx + f * 6 - 3, by + 1, 7, 6, '#f5f5f0'); px(cx + f * 6 - 2, by + 2, 5, 1, o.carry); px(cx + f * 6 - 2, by + 4, 4, 1, '#b0bec5'); }
      else if (o.seated) { const k = o.type ? Math.floor(o.t / 130) % 2 : -1; px(cx - 8, by + 5 - (k === 0 ? 1 : 0), 3, 4, K); px(cx + 5, by + 5 - (k === 1 ? 1 : 0), 3, 4, K); }
      else if (o.cheer) { px(cx - 9, by - 3, 3, 6, K); px(cx + 6, by - 3, 3, 6, K); }
      else { px(cx - 8, by + 1, 3, 6, K); px(cx + 5, by + 1, 3, 6, K); }
      if (!o.seated) { const fr = o.frame || 0; px(cx - 5, by + 9, 4, fr === 1 ? 3 : 4, K); px(cx + 1, by + 9, 4, fr === 2 ? 3 : 4, K); }
      // role
      const ac = ACC[a];
      if (a === 'news') { px(cx - 8, top - 1, 16, 2, ac); px(cx - 10, top + 4, 3, 7, ac); px(cx + 7, top + 4, 3, 7, ac); }
      else if (a === 'calendar') { px(cx - 6, top - 1, 12, 3, ac); px(cx - 8, top + 1, 16, 2, ac); px(cx - 1, top - 2, 2, 1, '#bbdefb'); }
      else if (a === 'scanner') { px(cx - 7, top, 14, 3, ac); px(f > 0 ? cx + 5 : cx - 11, top + 3, 6, 1, '#127a70'); px(cx, top - 4, 1, 4, '#cfd8dc'); px(cx - 1, top - 5, 3, 2, '#ff5252'); }
      else if (a === 'analyst') { for (const ex of [cx - 7, cx + 1]) { px(ex, top + 5, 6, 1, ac); px(ex, top + 10, 6, 1, ac); px(ex, top + 5, 1, 6, ac); px(ex + 5, top + 5, 1, 6, ac); } px(cx - 1, top + 7, 2, 1, ac); }
      else if (a === 'risk') { px(cx - 8, top - 2, 16, 5, ac); px(cx - 9, top + 3, 18, 1, '#f9a825'); px(cx - 1, top - 3, 2, 1, '#fff59d'); }
      else if (a === 'treasurer') { px(cx - 8, top + 3, 16, 1, '#1b5e20'); px(cx - 7, top + 4, 14, 1, 'rgba(102,187,106,.6)'); }
      else if (a === 'executor') { px(cx - 8, top - 1, 16, 1, '#90a4ae'); px(cx - 10, top + 4, 3, 6, '#90a4ae'); px(cx - 10, top + 10, 5, 1, '#90a4ae'); px(cx - 6, top + 11, 2, 1, ac); }
      else if (a === 'chief') { px(cx - 5, top - 2, 10, 3, ac); px(cx - 5, top - 4, 2, 2, ac); px(cx - 1, top - 4, 2, 2, ac); px(cx + 3, top - 4, 2, 2, ac); px(cx - 1, top - 1, 2, 1, '#e53935'); }
    }
    function desk(a, t) {
      const p = POS[a], x = p.x, y = p.y, s = st[a], working = t < s.workUntil;
      px(x, y, DW, 3, '#c79e7b'); px(x, y + 3, DW, 3, '#b28a69'); px(x, y + 6, DW, 14, '#8b6a51'); px(x, y + 19, DW, 1, '#5e4636'); px(x + 4, y + 9, DW - 8, 1, '#9a785c');
      if (a === 'chief') { px(x + 6, y + 10, 20, 5, '#d4af37'); px(x + 7, y + 11, 18, 3, '#f1d36b'); }
      // monitor 28×20
      const mx = x + 50, my = y - 21; px(mx, my, 28, 20, '#2b3138'); px(mx + 12, y - 1, 4, 2, '#2b3138'); px(mx + 8, y, 12, 1, '#20252b');
      const state = working ? 'work' : s.state, sx = mx + 2, sy = my + 2, sw = 24, sh = 16, k = Math.floor(t / 180), busy = state === 'work';
      px(sx, sy, sw, sh, state === 'bad' ? '#3a1416' : state === 'warn' ? '#3a3110' : '#0f1c18');
      if (a === 'scanner') { for (let i = 0; i < 8; i++) { const h = 3 + ((i * 5 + (busy ? k : 0)) % 9), up = (i + (busy ? k : 0)) % 3; px(sx + 1 + i * 3, sy + sh - 1 - h, 2, h, up ? '#26a69a' : '#ef5350'); } if (busy) px(sx + (k * 3) % sw, sy, 1, sh, 'rgba(255,255,255,.35)'); }
      else if (a === 'analyst') { for (let i = 0; i < 6; i++) { const h = 3 + ((i * 3 + (busy ? k : 1)) % 10); px(sx + 2 + i * 4, sy + sh - 1 - h, 3, h, i % 2 ? '#b39ddb' : '#7e57c2'); } }
      else if (a === 'news') { for (let i = 0; i < 5; i++) px(sx + 2, sy + 2 + i * 3, 6 + ((i * 5 + (busy ? k : 0)) % 14), 1, i === 0 ? '#ff7043' : '#ffccbc'); }
      else if (a === 'calendar') { px(sx + 2, sy + 1, 20, 3, '#e53935'); for (let i = 0; i < 5; i++) for (let j = 0; j < 3; j++) px(sx + 2 + i * 4, sy + 5 + j * 4, 3, 3, state === 'bad' && i === 2 && j === 1 && k % 2 ? '#ef5350' : '#90caf9'); }
      else if (a === 'risk') { const c = state === 'bad' ? '#ef5350' : '#fbc02d'; px(sx + 8, sy + 2, 8, 9, c); px(sx + 9, sy + 11, 6, 2, c); px(sx + 11, sy + 13, 2, 1, c); px(sx + 11, sy + 4, 2, 5, '#0f1c18'); px(sx + 11, sy + 10, 2, 1, '#0f1c18'); }
      else if (a === 'treasurer') { for (let i = 0; i < 4; i++) px(sx + 3 + i * 5, sy + 4 + ((i + (busy ? k : 0)) % 4), 4, 9, '#ffd54f'); px(sx + 1, sy + 14, 22, 1, '#8d6e63'); }
      else if (a === 'executor') { px(sx + 2, sy + 4, 9, 8, busy && k % 2 ? '#66bb6a' : '#2e7d32'); px(sx + 13, sy + 4, 9, 8, busy && !(k % 2) ? '#ef5350' : '#8e2424'); }
      else if (a === 'chief') { px(sx + 3, sy + 2, 18, 12, '#eceff1'); for (let i = 0; i < 4; i++) px(sx + 5, sy + 4 + i * 2, 12 - i * 2, 1, '#90a4ae'); }
      // things on the desk
      if (a === 'treasurer') { px(x + 4, y - 3, 6, 3, '#ffd54f'); px(x + 5, y - 5, 6, 2, '#ffca28'); px(x + 6, y - 7, 5, 2, '#ffd54f'); }
      if (a === 'executor') { px(x + 4, y - 3, 7, 3, '#b71c1c'); px(x + 5, y - 5, 5, 2, '#ff5252'); }
      if (a === 'calendar') { px(x + 4, y - 9, 8, 9, '#eceff1'); px(x + 4, y - 9, 8, 3, '#e53935'); px(x + 6, y - 4, 4, 2, '#455a64'); }
      if (a === 'news') { px(x + 3, y - 2, 9, 2, '#eceff1'); px(x + 4, y - 4, 9, 2, '#cfd8dc'); }
      if (a === 'risk') { px(x + 4, y - 6, 6, 6, '#ff7043'); px(x + 5, y - 7, 4, 1, '#eceff1'); }
      if (a === 'analyst' || a === 'scanner') { px(x + 5, y - 5, 5, 5, '#eceff1'); px(x + 10, y - 4, 2, 3, '#eceff1'); px(x + 6, y - 4, 3, 1, '#6d4c41'); }
      // the paper that was just handed over
      if (t < s.paper) { px(x + 36, y - 2, 9, 2, '#f5f5f0'); px(x + 37, y - 4, 9, 2, '#fffde7'); }
      // the chief's stamp on a decision
      if (a === 'chief' && stamp && t - stamp.t0 < 5000) {
        const q = (t - stamp.t0) / 260, c = stamp.ok ? '#2e7d32' : '#c62828';
        px(x + 30, y - 5, 14, 5, '#fffde7');
        if (q < 1) { const dy = Math.round((1 - q) * 9); px(x + 34, y - 15 - dy, 6, 6, '#6d4c41'); px(x + 33, y - 9 - dy, 8, 3, c); }
        else { px(x + 32, y - 4, 10, 3, c); if (stamp.ok) { px(x + 35, y - 3, 1, 1, '#fff'); px(x + 36, y - 2, 1, 1, '#fff'); px(x + 37, y - 3, 1, 1, '#fff'); px(x + 38, y - 4, 1, 1, '#fff'); } else { px(x + 35, y - 4, 1, 1, '#fff'); px(x + 37, y - 4, 1, 1, '#fff'); px(x + 36, y - 3, 1, 1, '#fff'); px(x + 35, y - 2, 1, 1, '#fff'); px(x + 37, y - 2, 1, 1, '#fff'); } }
      }
    }
    function chair(a) { const p = POS[a], cx = seatX(a); px(cx - 11, p.y - 26, 22, 26, '#2d3238'); px(cx - 10, p.y - 25, 20, 24, a === 'chief' ? '#6b3b2f' : '#3a414a'); }
    function icon(state, x, y, t) {
      if (state === 'ok') { for (const [i, j] of [[0, 2], [1, 3], [2, 2], [3, 1], [4, 0]]) px(x + i, y + j, 1, 2, '#66bb6a'); }
      else if (state === 'warn') { px(x + 2, y - 1, 2, 4, '#ffca28'); px(x + 2, y + 4, 2, 2, '#ffca28'); }
      else if (state === 'bad') { for (let i = 0; i < 5; i++) { px(x + i, y + i, 2, 1, '#ef5350'); px(x + 4 - i, y + i, 2, 1, '#ef5350'); } }
      else if (state === 'work') { const k = Math.floor(t / 250) % 4; for (let i = 0; i < 3; i++) px(x + i * 3, y + 2, 2, 2, i < k ? '#eceff1' : '#546e7a'); }
    }
    function seated(a, t) {
      const p = POS[a], s = st[a], working = t < s.workUntil, cx = seatX(a);
      const mood = t < s.moodUntil ? s.mood : null;
      let dy = 0; if (mood === 'happy') dy = -Math.abs(Math.round(Math.sin((t - s.moodAt) / 110) * 4)); else if (!working && ((t + s.phase) % 2600) < 300) dy = 1;
      const blink = !mood && ((t + s.phase * 3) % 4200) < 140;
      panda(a, cx, p.y + 3 + dy, { seated: true, type: working, t, mood, blink, tear: Math.floor((t - s.moodAt) / 160) % 5, cheer: mood === 'happy' });
      const ic = t < s.iconUntil ? s.icon : working ? 'work' : null;
      if (ic) icon(ic, cx - 2, p.y - 36 + dy, t);
    }
    // ───────── walking: seat → aisle → the other agent's place in the aisle → hand over → back
    function startWalk(a, b, t, color) {
      const from = aisleX(a), to = aisleX(b) + (POS[b].row === POS[a].row && a !== b ? 0 : 0), dist = Math.abs(to - from);
      const go = Math.max(260, Math.min(1300, dist / 0.2)), out = 170;
      st[a].walk = { b, t0: t, from, to, out, go, color, drop: t + out + go, end: t + out + go + 240 + go + out };
      return out + go;
    }
    function walker(a, t) {
      const w = st[a].walk; if (!w) return;
      const e = t - w.t0, home = POS[a].y + 3;
      let x = w.from, y = AISLE, face = w.to >= w.from ? 1 : -1, carry = w.color, frame = Math.floor(t / 110) % 3;
      const ease = q => (q < 0.5 ? 2 * q * q : 1 - Math.pow(-2 * q + 2, 2) / 2);
      if (e < w.out) { y = home + (AISLE - home) * (e / w.out); }
      else if (e < w.out + w.go) { x = w.from + (w.to - w.from) * ease((e - w.out) / w.go); }
      else if (e < w.out + w.go + 240) { x = w.to; frame = 0; carry = null; }
      else if (e < w.out + w.go + 240 + w.go) { x = w.to + (w.from - w.to) * ease((e - w.out - w.go - 240) / w.go); face = -face; carry = null; }
      else { carry = null; frame = 0; y = AISLE + (home - AISLE) * Math.min(1, (e - w.out - 2 * w.go - 240) / w.out); face = 1; }
      px(x - 7, y, 14, 2, 'rgba(0,0,0,.25)');
      panda(a, x, y, { face, frame, carry });
      if (t >= w.end) st[a].walk = null;
    }
    // ───────── the wall screen: candles of one market + this desk's levels and trades
    function drawChart(t) {
      const x0 = 128, y0 = 20, w = 210, h = 66;
      for (let y = y0 + 6; y < y0 + h; y += 12) px(x0, y, w + 28, 1, '#12191f');
      if (!chart || !chart.bars || chart.bars.length < 5) { const k = Math.floor(t / 400) % 3; for (let i = 0; i < 3; i++) px(244 + i * 6, 48, 3, 3, i === k ? '#3ddc84' : '#1b4d33'); for (const e of Object.values(lvl)) e.classList.add('hidden'); return; }
      const n = Math.min(chart.bars.length, 52), bars = chart.bars.slice(-n), pos = chart.positions || [];
      let lo = Math.min(...bars.map(b => b.l)), hi = Math.max(...bars.map(b => b.h));
      for (const p of pos) for (const v of [p.sl, p.tp, p.entry]) if (Number.isFinite(v)) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
      const pad = (hi - lo) * 0.06 || 1; lo -= pad; hi += pad;
      const Y = v => y0 + h - 1 - Math.round((v - lo) / (hi - lo) * (h - 2)), X = i => x0 + 2 + i * 4, iOf = ts => { let k = -1; for (let i = 0; i < n; i++) if (bars[i].t <= ts) k = i; return k; };
      const line = (v, c, dash) => { const y = Y(v); for (let x = x0; x < x0 + w + 4; x += dash ? 4 : 1) px(x, y, dash ? 2 : 1, 1, c); return y; };
      const show = (k, v, y) => { const e = lvl[k]; if (!Number.isFinite(v)) return e.classList.add('hidden'); e.classList.remove('hidden'); e.textContent = v.toFixed(chart.digits ?? 2); e.style.cssText = pct(342, y - 3); };
      const p0 = pos[0];
      if (p0) { show('sl', p0.sl, p0.sl !== null ? line(p0.sl, '#ef5350', true) : 0); show('tp', p0.tp, p0.tp !== null ? line(p0.tp, '#3ddc84', true) : 0); show('en', p0.entry, line(p0.entry, '#90a4ae', true)); }
      else { show('sl'); show('tp'); show('en', bars[n - 1].c, Y(bars[n - 1].c)); }
      for (let i = 0; i < n; i++) { const b = bars[i], up = b.c >= b.o, c = up ? '#26a69a' : '#ef5350', yo = Y(b.o), yc = Y(b.c), yh = Y(b.h), yl = Y(b.l); px(X(i) + 1, yh, 1, yl - yh + 1, c); px(X(i), Math.min(yo, yc), 3, Math.max(1, Math.abs(yc - yo)), c); }
      const mark = (ts, price, side, c) => { const i = iOf(ts); if (i < 0) return; const x = X(i) + 1, y = Y(price), d = side === 'long' ? 1 : -1; for (let r = 0; r < 3; r++) px(x - r, y + d * (3 + r), 1 + 2 * r, 1, c); };
      for (const c of chart.closed || []) { mark(c.et, c.entry, c.side, '#b0bec5'); const i = iOf(c.xt); if (i >= 0) { const x = X(i) + 1, y = Y(c.exit), col = c.net >= 0 ? '#3ddc84' : '#ef5350'; px(x - 2, y - 2, 5, 5, col); px(x - 1, y - 1, 3, 3, '#0b1014'); } }
      for (const p of pos) mark(p.et, p.entry, p.side, p.side === 'long' ? '#3ddc84' : '#ef5350');
      if (chart.setup && Math.floor(t / 300) % 2 && Date.now() / 1000 - chart.setup.t < 600) { const i = iOf(chart.setup.t); if (i >= 0) px(X(i) - 1, y0, 5, 2, chart.setup.decision === 'go' ? '#3ddc84' : chart.setup.decision === 'skip' ? '#ffca28' : '#90a4ae'); }
    }
    function frame(t) {
      if (t - bgAt > 60000 || !bgAt) { drawScene(bg); bgAt = t; }
      g.drawImage(bgc, 0, 0);
      drawChart(t);
      const d = new Date(), cx = 395, cy = 27, mi = d.getMinutes() / 60 * Math.PI * 2, ho = (d.getHours() % 12 + d.getMinutes() / 60) / 12 * Math.PI * 2;
      for (let r = 0; r < 7; r++) px(cx + Math.round(Math.sin(mi) * r), cy - Math.round(Math.cos(mi) * r), 1, 1, '#37474f');
      for (let r = 0; r < 4; r++) px(cx + Math.round(Math.sin(ho) * r), cy - Math.round(Math.cos(ho) * r), 1, 1, '#c62828');
      const row = r => AGENTS.filter(a => POS[a].row === r);
      for (const a of row(0)) { chair(a); if (!st[a].walk) seated(a, t); } for (const a of row(0)) desk(a, t);
      for (const a of AGENTS.filter(x => st[x].walk).sort((p, q) => POS[p].row - POS[q].row)) walker(a, t);
      for (const a of row(1)) { chair(a); if (!st[a].walk) seated(a, t); } for (const a of row(1)) desk(a, t);
      for (let i = notes.length - 1; i >= 0; i--) {
        const n = notes[i], q = (t - n.t0) / n.ms; if (q >= 1) { notes.splice(i, 1); continue; }
        const e = q < 0.5 ? 2 * q * q : 1 - Math.pow(-2 * q + 2, 2) / 2, x = n.a.x + (n.b.x - n.a.x) * e, y = n.a.y + (n.b.y - n.a.y) * e - Math.sin(q * Math.PI) * n.arc;
        px(x, y, 7, 6, '#f5f5f0'); px(x + 1, y + 1, 5, 1, n.c); px(x + 1, y + 3, 4, 1, '#b0bec5');
      }
      for (let i = coins.length - 1; i >= 0; i--) { const c = coins[i], e = (t - c.t0) / 1000; if (e > 2.2) { coins.splice(i, 1); continue; } if (e < 0) continue; const y = c.y + c.vy * e + 160 * e * e; if (y > H) continue; px(c.x + c.vx * e, y, 3, 3, c.c); px(c.x + c.vx * e + 1, y + 1, 1, 1, '#fff8e1'); }
      // a quiet office still lives: now and then somebody takes a sip
      if (t - lastActivity > 9000 && Math.floor(t / 5000) !== frame._sip) { frame._sip = Math.floor(t / 5000); const a = AGENTS[Math.floor(Math.random() * 8)]; if (!st[a].walk) { st[a].workUntil = t + 900; } }
    }
    let raf = 0, alive = true, lastDraw = 0;
    const loop = t => { if (!alive) return; if (t - lastDraw > 66) { frame(t); lastDraw = t; } raf = requestAnimationFrame(loop); };
    raf = requestAnimationFrame(loop);

    function bubble(a, text) {
      const b = bubbles[a]; if (!b) return;
      if (window.QLI18n) text = window.QLI18n.t(text); // the desk speaks Russian; show the bubble in the interface language
      b.textContent = text.length > 120 ? text.slice(0, 118) + '…' : text;
      b.classList.remove('hidden'); b.classList.remove('dk-fade'); void b.offsetWidth; b.classList.add('dk-pop');
      clearTimeout(b._t); b._t = setTimeout(() => { b.classList.add('dk-fade'); setTimeout(() => b.classList.add('hidden'), 400); }, 7000);
    }
    const queue = []; let qT = null;
    const pump = () => { qT = null; const ev = queue.shift(); if (!ev) return; const fast = queue.length > 18, wait = play(ev, fast); if (queue.length) qT = setTimeout(pump, wait + (fast ? 120 : 500)); };
    function land(ev, t) {
      const a = ev.agent, s = st[a];
      s.state = ev.state; s.workUntil = t + (ev.state === 'work' ? 2200 : 1400);
      if (ev.state !== 'idle' && ev.state !== 'work') { s.icon = ev.state; s.iconUntil = t + 6000; }
      if (a === 'chief' && (ev.kind === 'go' || ev.kind === 'skip')) stamp = { t0: t, ok: ev.kind === 'go' };
      if (!ev.quiet || ev.state === 'work') bubble(a, ev.text);
    }
    // returns how long until the step "lands" on its agent (the paper has to be carried there first)
    function play(ev, fast) {
      const a = ev.agent; if (!st[a]) return 0;
      const t = performance.now(); lastActivity = t;
      let delay = 0; const prev = lastStep && lastStep.a !== a && t - lastStep.t < 15000 ? lastStep.a : null;
      if (prev) {
        if (!fast && !st[prev].walk && !st[a].walk) delay = startWalk(prev, a, t, ACC[a]);
        else { delay = 420; notes.push({ a: { x: seatX(prev), y: POS[prev].y - 14 }, b: { x: seatX(a) + 14, y: POS[a].y - 6 }, t0: t, ms: 420, arc: 22, c: ACC[a] }); }
        setTimeout(() => { if (!alive) return; const tt = performance.now(); st[a].paper = tt + 6000; land(ev, tt); }, delay);
      } else land(ev, t);
      lastStep = { a, t: t + delay };
      return delay;
    }
    return {
      step(ev) { queue.push(ev); if (queue.length > 40) queue.splice(0, queue.length - 40); if (!qT) qT = setTimeout(pump, 0); },
      trade(kind, tr) {
        const t = performance.now(); lastActivity = t;
        if (kind === 'exit') {
          const win = tr.net >= 0;
          AGENTS.forEach((a, i) => Object.assign(st[a], { mood: win ? 'happy' : ['executor', 'chief', 'treasurer', 'risk'].includes(a) ? 'sad' : null, moodAt: t + i * 90, moodUntil: t + (win ? 2600 : 3400) + i * 90 }));
          if (win) for (let i = 0; i < 46; i++) coins.push({ x: 20 + Math.random() * (W - 40), y: 96 + Math.random() * 20, vx: (Math.random() - 0.5) * 30, vy: -60 - Math.random() * 60, t0: t + Math.random() * 500, c: Math.random() < 0.7 ? '#ffd54f' : '#ffca28' });
        }
        if (kind === 'entry') Object.assign(st.executor, { mood: 'happy', moodAt: t, moodUntil: t + 1500 });
      },
      setAgents(agents) { for (const [a, v] of Object.entries(agents || {})) if (st[a]) st[a].state = v.state; },
      setBoard(v) {
        const f = x => (Number.isFinite(x) ? x.toLocaleString('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '—'), day = v.day && Number.isFinite(v.day.pnl) ? v.day.pnl : null;
        scrR.innerHTML = `<span data-noi18n>${f(v.equity)} USD</span>${day === null ? '' : `<b class="${day > 0 ? 'pos' : day < 0 ? 'neg' : ''}" data-noi18n>${day >= 0 ? '+' : ''}${f(day)}</b>`}`;
      },
      setChart(c) { chart = c; scrL.textContent = c && c.symbol ? `${c.symbol} · ${c.interval}${c.bars && c.bars.length ? ' · ' + c.bars[c.bars.length - 1].c.toFixed(c.digits ?? 2) : ''}` : ''; },
      destroy() { alive = false; cancelAnimationFrame(raf); clearTimeout(qT); queue.length = 0; host.innerHTML = ''; },
    };
  }
  window.QLDeskOffice = { mount, AGENTS, NAMES, ACC };
})();
