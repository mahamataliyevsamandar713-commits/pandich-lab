// Pandich Lab agent CLI — called by Claude Code (via Bash) to work with the user's live chart.
// Usage:
//   node ql.mjs run <file.pine>               compile+run on the current chart, print summary (applied to chart if OK)
//   node ql.mjs chart <SYMBOL> [interval]     switch chart symbol/timeframe
//   node ql.mjs context                       what is on the chart: symbol, TF, stats, swings, indicators, drawings, last 120 bars
//   node ql.mjs bars <interval> [n] [SYMBOL]  OHLCV CSV of another timeframe/symbol (n ≤ 500)
//   node ql.mjs draw '<json>' | --file f.json draw object(s) on the chart (JSON object or array)
//   node ql.mjs draw-clear                    remove drawings previously made by Panda
//   node ql.mjs validate --file spec.json     honest grid validation of a strategy (region, deflated Sharpe, walk-forward, Monte Carlo, verdict)
//   node ql.mjs validate-status <job id>      wait for a validation that is still running
//   node ql.mjs research-plan --file plan.json  register research ideas (frozen before testing)
//   node ql.mjs research-skip <id> <reason>   mark an idea as not testable / skipped
//   node ql.mjs research-note <id> <lesson>   what a finished idea's result says (hypothesis journal)
//   node ql.mjs research-summary              table idea → verdict for the current research
//   node ql.mjs repaint [file.pine] [check]   repaint / look-ahead check of a script on the current chart (check = recent bars, default 200)
//   node ql.mjs repaint-status <job id>       wait for a repaint check that is still running
//   node ql.mjs forward-start [file.pine]     paper forward test of a strategy with frozen inputs (runs on every closed bar)
//   node ql.mjs forward-status                all forward tests: journal vs backtest, verdict
//   node ql.mjs desk-start [file.pine] [--mode paper|signals] [--markets SYM:tf,…] [--risk 1]   start a desk (strategy on every closed bar, paper / signals)
//   node ql.mjs desk-status | desk-pause <id> | desk-resume <id>
//   node ql.mjs youtube <link>                YouTube video → work/video_<id>.md (description, chapters, transcript)
//   node ql.mjs journal [query | YouTube link]  earlier chats: verdicts, videos, last advice (was this checked before?)
//   node ql.mjs watch-add [file.pine] [name]   turn the script's alerts into a Watch signal (every closed bar, Telegram)
//   node ql.mjs layout <1|2h|2v|3|4|6|8>       screen layout: 1 to 8 charts
//   node ql.mjs replay <bars back | "YYYY-MM-DD HH:MM">  start Bar Replay on the user's chart
//   any command + --head N                     print only the first N lines of the answer
// Env (set by server when it spawns claude): QL_PORT, QL_SID
import fs from 'node:fs';
import path from 'node:path';
import { commandHelp } from './commands.mjs'; // the one description of every command

const PORT = process.env.QL_PORT || '3777';
const SID = process.env.QL_SID || '';
const base = `http://127.0.0.1:${PORT}`;

async function post(p, body) {
  const r = await fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json', 'x-ql-sid': String(SID || '') }, body: JSON.stringify({ sid: SID, ...body }) });
  return r.json();
}
// --head N (any command): print only the first N lines of the answer — instead of `| head`, which the session refuses
const argv = process.argv.slice(2);
let HEAD = 0;
{ const i = argv.indexOf('--head'); if (i >= 0) { HEAD = Math.max(1, parseInt(argv[i + 1], 10) || 40); argv.splice(i, 2); } }
const clip = t => {
  const s = String(t ?? ''); if (!HEAD) return s;
  const lines = s.split('\n'); return lines.length <= HEAD ? s : lines.slice(0, HEAD).join('\n') + `\n… (${lines.length - HEAD} more lines — run again without --head to see them)`;
};
const out = r => { console.log(clip(r.ok ? r.summary : `ERROR: ${r.error}`)); process.exit(r.ok ? 0 : 1); };

const [cmd, ...rest] = argv;
try {
  if (cmd === 'attempt' && rest[0]) { // auto-search: one strategy on the development data
    const gi = rest.indexOf('--grid'), grid = gi >= 0 ? rest.slice(gi + 1).join(' ') : null;
    out(await post('/api/agent/attempt', { code: fs.readFileSync(path.resolve(rest[0]), 'utf8'), logic: rest.slice(1, gi >= 0 ? gi : undefined).join(' '), grid }));
  } else if (cmd === 'run' && rest[0]) {
    out(await post('/api/agent/run', { code: fs.readFileSync(path.resolve(rest[0]), 'utf8') }));
  } else if (cmd === 'chart' && rest[0]) {
    out(await post('/api/agent/chart', { symbol: rest[0], interval: rest[1] }));
  } else if (cmd === 'context') {
    out(await post('/api/agent/context', {}));
  } else if (cmd === 'bars' && rest[0]) {
    out(await post('/api/agent/bars', { interval: rest[0], n: rest[1], symbol: rest[2] }));
  } else if (cmd === 'draw' && rest[0]) {
    const raw = rest[0] === '--file' ? fs.readFileSync(path.resolve(rest[1]), 'utf8') : rest.join(' ');
    let items; try { items = JSON.parse(raw); } catch (e) { console.log(`ERROR: invalid JSON: ${e.message}`); process.exit(1); }
    out(await post('/api/agent/draw', { items }));
  } else if (cmd === 'validate' && rest[0]) {
    const raw = rest[0] === '--file' ? fs.readFileSync(path.resolve(rest[1]), 'utf8') : rest.join(' ');
    let spec; try { spec = JSON.parse(raw); } catch (e) { console.log(`ERROR: invalid JSON: ${e.message}`); process.exit(1); }
    if (spec.file) { spec.code = fs.readFileSync(path.resolve(spec.file), 'utf8'); delete spec.file; }
    out(await post('/api/agent/validate', { spec }));
  } else if (cmd === 'crosscheck' && rest[0]) {
    const raw = rest[0] === '--file' ? fs.readFileSync(path.resolve(rest[1]), 'utf8') : rest.join(' ');
    let spec; try { spec = JSON.parse(raw); } catch (e) { console.log(`ERROR: invalid JSON: ${e.message}`); process.exit(1); }
    if (spec.file) { spec.code = fs.readFileSync(path.resolve(spec.file), 'utf8'); delete spec.file; }
    out(await post('/api/agent/crosscheck', { spec }));
  } else if (cmd === 'history') {
    out(await post('/api/agent/history', { symbol: rest[0], interval: rest[1], bars: rest[2] ? Number(rest[2]) : undefined }));
  } else if (cmd === 'examples' && rest[0]) {
    const raw = rest[0] === '--file' ? fs.readFileSync(path.resolve(rest[1]), 'utf8') : rest.join(' ');
    let spec; try { spec = JSON.parse(raw); } catch (e) { console.log(`ERROR: invalid JSON: ${e.message}`); process.exit(1); }
    if (spec.file) { spec.code = fs.readFileSync(path.resolve(spec.file), 'utf8'); delete spec.file; }
    out(await post('/api/agent/examples', { spec }));
  } else if (cmd === 'examples-status' && rest[0]) {
    out(await post('/api/agent/examples-status', { id: rest[0] }));
  } else if (cmd === 'crosscheck-status' && rest[0]) {
    out(await post('/api/agent/crosscheck-status', { id: rest[0] }));
  } else if (cmd === 'research-plan' && rest[0]) {
    const raw = rest[0] === '--file' ? fs.readFileSync(path.resolve(rest[1]), 'utf8') : rest.join(' ');
    let plan; try { plan = JSON.parse(raw); } catch (e) { console.log(`ERROR: invalid JSON: ${e.message}`); process.exit(1); }
    out(await post('/api/agent/research-plan', { plan }));
  } else if (cmd === 'research-skip' && rest[0]) {
    out(await post('/api/agent/research-skip', { id: rest[0], reason: rest.slice(1).join(' ') }));
  } else if (cmd === 'research-note' && rest[0]) {
    out(await post('/api/agent/research-note', { id: rest[0], text: rest.slice(1).join(' ') }));
  } else if (cmd === 'research-summary') {
    out(await post('/api/agent/research-summary', {}));
  } else if (cmd === 'validate-status' && rest[0]) {
    out(await post('/api/agent/validate-status', { id: rest[0] }));
  } else if (cmd === 'repaint') {
    const file = rest.find(x => /\.pine$/i.test(x)), n = rest.find(x => /^\d+$/.test(x));
    out(await post('/api/agent/repaint', { code: file ? fs.readFileSync(path.resolve(file), 'utf8') : undefined, check: n ? Number(n) : undefined }));
  } else if (cmd === 'repaint-status' && rest[0]) {
    out(await post('/api/agent/repaint-status', { id: rest[0] }));
  } else if (cmd === 'forward-start') {
    const file = rest.find(x => /\.pine$/i.test(x));
    out(await post('/api/agent/forward-start', { code: file ? fs.readFileSync(path.resolve(file), 'utf8') : undefined }));
  } else if (cmd === 'desk-start') {
    const file = rest.find(x => /\.pine$/i.test(x)), opt = k => { const i = rest.indexOf('--' + k); return i >= 0 ? rest[i + 1] : undefined; };
    const markets = (opt('markets') || '').split(',').map(x => x.trim()).filter(Boolean).map(x => { const [symbol, interval] = x.split(':'); return { symbol, interval }; });
    out(await post('/api/agent/desk-start', { code: file ? fs.readFileSync(path.resolve(file), 'utf8') : undefined, mode: opt('mode'), markets, risk: opt('risk'), name: opt('name'), start: opt('start') }));
  } else if (cmd === 'desk-status') {
    out(await post('/api/agent/desk-status', {}));
  } else if ((cmd === 'desk-pause' || cmd === 'desk-resume') && rest[0]) {
    out(await post('/api/agent/' + cmd, { id: rest[0] }));
  } else if (cmd === 'forward-status') {
    out(await post('/api/agent/forward-status', {}));
  } else if (cmd === 'youtube' && rest[0]) {
    out(await post('/api/agent/youtube', { url: rest[0] }));
  } else if (cmd === 'watch-add') {
    const file = rest.find(x => /\.pine$/i.test(x)), name = rest.filter(x => x !== file).join(' ');
    out(await post('/api/agent/watch-add', { code: file ? fs.readFileSync(path.resolve(file), 'utf8') : undefined, name: name || undefined }));
  } else if (cmd === 'layout' && rest[0]) {
    out(await post('/api/agent/layout', { layout: rest[0] }));
  } else if (cmd === 'replay' && rest[0]) {
    out(await post('/api/agent/replay', { at: rest.join(' ') }));
  } else if (cmd === 'journal') {
    out(await post('/api/agent/journal', { q: rest.join(' ') }));
  } else if (cmd === 'draw-clear') {
    out(await post('/api/agent/draw-clear', {}));
  } else if (cmd === 'help') {
    console.log(commandHelp(rest[0]));
  } else {
    console.log(`Unknown command "${cmd || ''}".\n\n` + commandHelp());
    process.exit(2);
  }
} catch (e) {
  console.log(`ERROR: Pandich Lab server not reachable on ${base} (${e.message})`);
  process.exit(1);
}
