// Panda's commands — the ONE place they are described.
// system.md gets the short index ({{COMMANDS}}, rendered by the server when it copies the agent files);
// `node ql.mjs help <command>` prints the details. A new feature = one entry here (+ its route in server.mjs).
export const COMMANDS = [
  // ── chart ──
  { name: 'context', group: 'Chart', usage: 'context',
    summary: 'what is on the active chart: symbol, TF, last price, ATR, daily stats, swings, indicators, user drawings, Market Profile levels, last 120 bars (UTC). Run it first for any question about "my chart".' },
  { name: 'bars', group: 'Chart', usage: 'bars <tf> [n] [SYMBOL]',
    summary: 'OHLCV CSV of another timeframe or symbol (n ≤ 500) — multi-timeframe analysis.',
    details: 'tf: 1s,2s,3s,5s,10s,15s,30s,1m,3m,5m,15m,30m,1h,2h,4h,1d,1w,1M. Seconds: MT5 builds them from the terminal\'s ticks (Bid; volume = tick count), Binance has native 1s. Without SYMBOL — the chart\'s symbol. Bar times are UTC.' },
  { name: 'chart', group: 'Chart', usage: 'chart <SYMBOL> <tf>',
    summary: 'switch the active chart (MT5 symbols with the broker suffix, e.g. XAUUSDm, or Binance BTCUSDT). It changes the user\'s screen — say where the chart is now.' },
  { name: 'draw', group: 'Chart', usage: "draw '<json>' | draw --file work/draw.json",
    summary: 'draw on the chart (levels, zones, Fibonacci, volume profile, anchored VWAP, long/short boxes).',
    details: `JSON object or array (≤ 50). Times: ISO UTC "2026-11-25 03:15" or unix seconds.
Types: hline {price}, hray {price,t}, vline {t}, trend|ray|extended|arrow|rect|ellipse|fib_retr|price_range|date_range {t1,p1,t2,p2},
text|price_label|flag {t,price,text}, callout {t,price,text}, long|short {t1,t2,entry,tp,sl}, channel {t1,p1,t2,p2,t3,p3},
fib_ext {t1,p1,t2,p2,t3,p3} (trend-based extension: swing A→B projected from C), pitchfork|schiff_pf|mschiff_pf {t1,p1,t2,p2,t3,p3} (Andrews / Schiff / modified Schiff: pivot, then the two swing ends),
vp_range {t1,t2} (volume profile between t1 and t2; optional rows, va, showVA, extendPoc), vp_anchor {t} (volume profile from t to the last bar),
avwap {t} (anchored VWAP; optional source hlc3|close|hl2|ohlc4, band1/band2: true for ±1σ/±2σ).
Optional on any: color (#hex), width (1-4), dash (solid|dashed|dotted), text, extend (true = to the right).
Example: node ql.mjs draw '[{"type":"hline","price":3550.5,"text":"S1","color":"#26a69a"}]'
Long JSON, or PowerShell as the shell (it breaks quotes in inline JSON): write work/draw.json and use --file.` },
  { name: 'draw-clear', group: 'Chart', usage: 'draw-clear', summary: 'remove the drawings you made earlier (before redrawing levels).' },
  { name: 'layout', group: 'Chart', usage: 'layout <1|2h|2v|3|4|6|8>', summary: 'screen layout with 1–8 charts — only when the user asks. You always work on the ACTIVE chart (the one the user clicked last).' },
  { name: 'replay', group: 'Chart', usage: 'replay <bars back | "YYYY-MM-DD HH:MM">', summary: 'start Bar Replay on the active chart (UTC) when the user wants to watch a setup unfold bar by bar.' },
  // ── Pine ──
  { name: 'run', group: 'Pine', usage: 'run work/current.pine',
    summary: 'compile and run a script on the active chart; prints plots / drawings / strategy stats or the exact error. A successful run is applied to the chart.' },
  { name: 'repaint', group: 'Pine', usage: 'repaint work/current.pine [check]',
    summary: 'repaint / look-ahead check: whole history vs bar by bar on the same closed bars. Status: repaint-status <id>.',
    details: `check = how many recent bars, 100–500, default 200. Compares plots, plotshape markers, bgcolor, alerts, strategy fills and label/line/box objects.
Verdicts: НЕ ПЕРЕРИСОВЫВАЕТ (does not repaint) / СДЕЛКИ ЧЕСТНЫЕ, РАЗМЕТКА ЗАДНИМ ЧИСЛОМ (trades clean, only drawings appear late — fine for markup) /
РИСУЕТ ЗАДНИМ ЧИСЛОМ (signals drawn back in time, with the delay in bars) / УДАЛЯЕТ ОБЪЕКТЫ НА ИСТОРИИ (deletes objects) / ПЕРЕРИСОВЫВАЕТ (repaints) /
НЕ ПРОВЕРЕНО (the script fails on a short history — fix and re-check). Intrabar (tick) changes inside a forming bar are not checked.` },
  { name: 'watch-add', group: 'Pine', usage: 'watch-add [file.pine] [name]',
    summary: 'turn a script with alert()/alertcondition() (or a strategy) into a Watch signal on the chart\'s symbol/TF: checked on every closed bar, Telegram if set up. Only when the user asks for alerts/signals.' },
  // ── honest testing ──
  { name: 'validate', group: 'Testing', usage: 'validate --file work/validate.json',
    summary: 'honest validation of a strategy() over a parameter grid on the active chart (costs included): verdict, region mean ± SE, deflated Sharpe, walk-forward, CPCV paths + PBO, Monte Carlo. Status: validate-status <id>.',
    details: `JSON: {"file":"work/current.pine","axes":[{"key":"<input title or variable>","range":"from:to:step"} | {"key":"…","values":[…]}],"bars":20000,"costs":{"spread":0.3,"slip":0.05,"commPct":0}}
1–3 axes, ≤ 400 runs; make the grid wide enough to see the edge of the plateau. bars: default 10 000, max 50 000 — 20 000+ on M15/H1, up to 50 000 on M1–M5 (then ≤ 24 runs).
costs optional: defaults = broker spread per bar + slippage (MT5), 0.1%/side commission (Binance). Runs on the CHART's symbol/TF — switch with chart first.
Research ideas: add "idea":"I1". Verdicts: НЕТ ЗНАЧИМОГО ПЕРЕВЕСА (no significant edge) / НУЖНА ПРОВЕРКА (needs a check) / НЕ ОЦЕНИВАЕТСЯ (too few trades) / ФОРВАРД-ТЕСТ НА ДЕМО (forward-test on demo).` },
  { name: 'examples', group: 'Testing', usage: 'examples --file work/examples.json',
    summary: 'author\'s examples: does the script take the trades shown in a video? Status: examples-status <id>.',
    details: `JSON: {"file":"work/current.pine","examples":[{"id":"E1","frame":"3:41","symbol":"EURUSD","tf":"5m","time":"2025-03-12 14:30","tz":"unknown","dir":"long","entry":1.0842,"sl":1.0831,"tp":1.0864}]}
Use the author's default inputs (no "inputs"). time: exactly what the axis shows, at the precision you really see. tz: the chart's label (e.g. "UTC-5") or "unknown" (searches ±14 h).
Statuses: MATCH (same direction, entry ≤ 0.5 ATR), NEAR (≤ 2 ATR), FAR, OPPOSITE, MISSED, NO DATA. Tests the formalisation only — hand-picked examples say nothing about profit.` },
  { name: 'crosscheck', group: 'Testing', usage: 'crosscheck --file work/xc.json',
    summary: 'portability: the same script with frozen inputs on other markets/timeframes (broker costs, no tuning). Status: crosscheck-status <id>.',
    details: 'JSON: {"file":"work/current.pine","inputs":{<region centre>},"markets":["EURUSD","XAUUSD","NAS100","BTCUSDT"],"tfs":["5m","15m","1h"]} — ≤ 16 rows; every row is out of sample.' },
  { name: 'history', group: 'Testing', usage: 'history <SYMBOL> <tf> [bars]',
    summary: 'how much history is available (the broker\'s MT5 first; for forex/metals/indices the public quote archive fills the rest); prints the span.' },
  { name: 'forward-start', group: 'Testing', usage: 'forward-start work/current.pine',
    summary: 'paper forward test with the script\'s current inputs frozen (put the chosen inputs into the input() defaults first). After a ФОРВАРД-ТЕСТ НА ДЕМО verdict or when the user asks.',
    details: 'Every closed bar the app records fills with broker costs and compares them with the backtest (frequency, win rate, mean trade, drawdown vs Monte Carlo, losing streak, trades that appeared or vanished). First checkpoint = 20 closed trades.' },
  { name: 'forward-status', group: 'Testing', usage: 'forward-status',
    summary: 'every forward test: journal vs backtest and the verdict (РАНО СУДИТЬ / ДЕРЖИТСЯ / ПРЕДУПРЕЖДЕНИЕ / КРИТИЧНО). Fewer than 20 closed trades proves nothing.' },
  // ── desk ──
  { name: 'desk-start', group: 'Desk', usage: 'desk-start work/current.pine [--mode paper|signals] [--markets XAUUSDm:5m,BTCUSDT:15m] [--risk 1] [--name "My desk"]',
    summary: 'start a desk: the strategy() trades on every closed bar of the listed markets (default: the chart) on a paper account or as Telegram signals, with risk limits. Only when the user asks for a desk / auto-trading on paper.',
    details: `The script must be a strategy() with strategy.entry and strategy.exit(stop = …, limit = …): the desk takes its stop and target from there (no stop → 1.5 ATR). Check repaint first.
--risk = % of equity per trade (default 1). Up to 8 markets. MT5 demo desks are started only by the user in the Desk window. The desk follows the rules only — you do not pick its trades.` },
  { name: 'desk-status', group: 'Desk', usage: 'desk-status', summary: 'every desk: state, mode, markets, equity, closed trades, win rate, PF. A few trades prove nothing.' },
  { name: 'desk-pause', group: 'Desk', usage: 'desk-pause <id> | desk-resume <id>', summary: 'pause or resume a desk (ids from desk-status).' },
  // ── research & memory ──
  { name: 'research-plan', group: 'Research', usage: 'research-plan --file work/research.json', summary: 'register research ideas before testing (frozen from then on; "append": true adds one — a derived idea also needs "parent" and "why"). See research.md.' },
  { name: 'research-skip', group: 'Research', usage: 'research-skip <id> <reason>', summary: 'mark an idea as not testable / skipped.' },
  { name: 'attempt', group: 'Research', usage: 'attempt <file.pine> "<one-line logic>" [--grid \'{"<input title>":[v1,v2],…}\']', summary: 'auto-search turn only: score one strategy (or up to 12 parameter sets of it) on the development data against the search criteria (see autosearch.md).' },
  { name: 'research-note', group: 'Research', usage: 'research-note <id> <lesson>', summary: 'after an idea\'s validation: what the result says about its mechanism (hypothesis journal, stamped with the trial count).' },
  { name: 'research-summary', group: 'Research', usage: 'research-summary', summary: 'table idea → verdict with the shared trial count and the hypothesis journal.' },
  { name: 'youtube', group: 'Research', usage: 'youtube <link>', summary: 'reads a YouTube video (description, chapters, transcript) and watches it (12–24 key frames) into work/video_<id>.md. See video.md.' },
  { name: 'journal', group: 'Research', usage: 'journal [query | YouTube link]',
    summary: 'earlier chats: verdicts, videos, your last advice. Use it when the user refers to an earlier check and as step 0 of video/research.' },
];

export function commandIndex() {
  const groups = [...new Set(COMMANDS.map(c => c.group))];
  return groups.map(g => `**${g}**\n` + COMMANDS.filter(c => c.group === g).map(c => `- \`node ql.mjs ${c.usage}\` — ${c.summary}`).join('\n')).join('\n');
}

export function commandHelp(name) {
  if (!name) return commandIndex() + '\n\nDetails of one command: node ql.mjs help <command>. Any command + --head N prints only N lines.';
  const c = COMMANDS.find(x => x.name === name || x.name === String(name).replace(/-status$/, ''));
  if (!c) return `No command "${name}". Commands: ${COMMANDS.map(x => x.name).join(', ')}`;
  return `node ql.mjs ${c.usage}\n${c.summary}${c.details ? '\n\n' + c.details : ''}`;
}

// SKILL.md for an EXTERNAL agent (Claude Code, Codex…) on this computer: generated locally from this list on every start,
// never downloaded from a URL (a remote skill file is a channel for swapped instructions).
export function skillMd({ ql, port }) {
  const q = s => (/\s/.test(s) ? `"${s}"` : s);
  return `---
name: pandich-lab
description: Drive the Pandich Lab desktop app on this computer (charts, Pine v6 scripts, honest strategy validation) through its local command-line tool. Use when the user asks to look at their Pandich Lab chart, run or check a Pine script there, or validate a strategy.
---

# Pandich Lab

Pandich Lab runs a local server on 127.0.0.1:${port}. Every command below is \`node ${q(ql)} <command>\`${String(port) === '3777' ? '' : ` with \`QL_PORT=${port}\` in the environment`}.

Before you start:
- Pandich Lab must be open, and the user must have sent at least one message to Panda in the chat whose chart you will use — commands act on that chat's chart. Without it every command answers "no active chat session".
- Files (\`--file\`, \`run <file>\`) are read from YOUR working directory.
- Commands that change the user's screen (\`chart\`, \`run\`, \`draw\`, \`replay\`, \`layout\`): say what you changed.
- Honesty rules: never quote the best grid cell — quote the region mean ± SE and the verdict; a backtest without costs is not a result; while Bar Replay is on, tests are blocked and you only see bars up to the cursor.
- The app never places orders. Nothing here trades.

## Commands
${commandIndex()}

Details of one command: \`node ${q(ql)} help <command>\`. Any command + \`--head N\` prints only N lines.
`;
}
