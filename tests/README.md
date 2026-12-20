# Tests

## Pine reference set — `node tests/pine/run.mjs`
49 Pine v6 cases plus every script in `library/`, run through the app's own `/api/run`:
- `ta.*` (sma, ema, rma, wma, rsi, atr, tr, stdev, highest/lowest, cci, stoch, change, obv, vwap, bands, macd, crossover, pivots, supertrend) compared bar by bar with independent formulas in `tests/pine/ref.mjs` (TradingView definitions);
- sessions, `dayofweek`, `timeframe.change`, `request.security` (higher TF with `[1]`, another symbol, `security_lower_tf`);
- language: UDT + methods, map, matrix, arrays, enum inputs, `var`, `str.format`;
- what the chart receives: label/line/box caps, `extend`, tables with merges, shapes, fill, plotcandle/plotbar, polyline, linefill;
- strategy fills (next bar open) and `strategy.exit` stop/limit;
- warm-up check of the repaint job (values that depend on how much history is loaded): EMA(1000) and a `var` counter must warn, SMA(20) and EMA(200) must not.

Without `--url` it starts its own server on Binance data (no MT5) and pins the data to one bar so all cases see the same history. Options: `--url http://127.0.0.1:3779`, `--symbol`, `--interval`, `--only <name>`, `--json out.json`. Exit code 1 if a case fails.

## Chart UI — `python3 tests/ui/chart_ui.py`
A real browser (Playwright + Chrome) on MOCK data: layout switches 1/2h/4/2v, window resize and the chat panel (Pine tables must follow the price pane), cell scripts surviving layout switches, symbol/TF switch, chart types, Bar Replay, legend remove/hide, plotcandle pane, polyline and linefill pixels, `display.data_window` plots not stretching the scale, pitchfork / Fib extension tools and drawing sync between two charts, page errors. Needs `pip install playwright`; `--chrome` sets the browser path, `--url` uses a running app.

## Statistics — `node tests/stats/run.mjs`
MinTRL (minimum track record length, Bailey & López de Prado 2012, eq. 11) against reference numbers computed with the same formula as `purgedcv.min_track_record_length`, PSR at n = MinTRL equals 1 − α, and ∞ when the Sharpe is not above the target. CPCV on synthetic grids: a real edge gives PBO < 0.3 and positive paths, pure noise gives a mean PBO of 0.5 ± 0.15 over 30 grids, and CPCV adds no trials. The forward post-mortem: MFE / MAE in ATR at entry and the six categories (against us at once, loss after swings, was ≥ 1 ATR up then lost, ≈ zero, profit but gave back over half, profit kept), shares and results by regime, the line in Panda's forward summary.

## Panda commands — `node tests/agent/replay.mjs`, `node tests/agent/research.mjs`
A stand-in for Claude Code (`fake-claude*.sh`) runs Panda's real `ql.mjs` commands inside a chat turn on MOCK data.
- `replay.mjs`: in Bar Replay, `context`, `bars` and `run` end at the cursor; `validate` and `repaint` are blocked.
- `research.mjs`: the hypothesis journal — a lesson only after a result, a derived idea needs an existing parent and a "why", every entry carries the shared trial count; SKILL.md for external agents is generated locally with no URLs.

## Broker switch — `node tests/broker/run.mjs`, `python3 tests/broker/ui.py`
A stand-in MT5 bridge (`fake-bridge.mjs`, same line protocol as `mt5bridge.py`) switches from broker A (XAUUSDm, UTC+2) to broker B (XAUUSD and XAUUSD_GB, UTC+3) while the app runs.
- `run.mjs`: the switch is noticed, caches and aliases dropped, the offset re-detected, an ambiguous symbol is not guessed, alerts move on the user's choice, forward tests stop and do not resume on the other broker, ⟳ reconnect notices a switch back, a switch made while the app was closed is noticed at start, the log masks the login.
- `ui.py`: two charts and the watchlist move to the new broker; the choice dialog for gold; the toast; at start, a chart symbol the broker does not have is reported.

## Auto-search — `node tests/search/run.mjs`, `python3 tests/search/ui.py`
`fake-claude-search.sh` stands in for Claude Code in every search turn (MOCK data, loose criteria so every attempt passes development).
- `run.mjs`: the 70/30 split and the windows (trades exiting in the held-out part are not development trades; held-out counts only trades entered there), the criteria and the closeness score, the brief carries no held-out numbers; then a whole search: the budget stops it, charts/history are refused inside a turn, 3 attempts per turn, the held-out data is opened at most 5 times, the finalist's full validation counts every attempt, code / report / delete.
- `run.mjs` also: the high-win-rate guards (no hard stop, overlapping positions), 92% win with loss 12× win fails while 91% with 5.5× passes; a variations search on an attached indicator — the base file reaches Panda, a 12-set grid = 12 trials, a tiny-target/huge-stop variant is rejected by the loss/win limit, a grid over 12 sets is refused.
- `run.mjs` also: market regimes (steady drift = trend, zig-zag = range, a burst = volatile, session by UTC hour), a label does not change when later bars change, results per regime; every attempt carries its development results by regime, the brief names them, the validation report has the regime table; a copy with the same trades does not spend a held-out opening; search turns close the data folder to the file tools (`--disallowedTools Read(<data>/**)`).
- `ui.py`: the plan (base, every script on the chart offered as the base, history length with its span and the held-out trade minimum, goal, direction, style as choices; the high-win-rate preset locks the loss/win limit; criteria), nothing sent to the chat, the progress screen (counters, funnel 5/5, cards with the 70/30 curve, attempts), results by market regime in each card, «На график», «Открыть отчёт», the topbar chip and the end toast.

## Forward post-mortem — `node tests/forward/run.mjs`
MOCK data: a paper forward starts (backtest trades already sorted into post-mortem categories); a test hook pretends it started 400 bars ago and steps once — every closed trade carries MFE / MAE in ATR, its category and exit id, every trade the regime of the bar before entry, the view sums the categories and the regimes.

## Seconds timeframes — `node tests/seconds/run.mjs`, `python3 tests/seconds/ui.py`, `python3 tests/seconds/bridge_secbars.py`
- `bridge_secbars.py`: the bridge's `secbars` on a stand-in MetaTrader5 module — ticks (one out of order, one without Bid) → 1-second Bid bars with tick count and the widest spread; no ticks → empty arrays; unknown symbol → NOSYM.
- `run.mjs`: the stand-in bridge (`tests/broker/fake-bridge.mjs`, server UTC+2, 1.2 days of ticks, none in every 7th second) — 30s / 1S / 60s→1m accepted, 7s / 90s refused; 1s bars in UTC with no bar for seconds without ticks; a 30s bar equals its 1-second bars; walking back day by day stops at the start of the tick history without an error; finished days come from the disk cache; the live stream updates several times a second; Pine on 5s (`timeframe.in_seconds()`, `timeframe.isseconds`, `request.security("30S")`); Binance 5s from native 1s klines (needs the internet).
- `ui.py`: the «Секунды» group in the timeframe menu, 30s with seconds on the time axis, typed 15s opens and 7s is refused, a 1s chart keeps moving live, back to 1h hides seconds.

## Desk — `node tests/desk/run.mjs`, `python3 tests/desk/bridge_trade.py`
- `run.mjs`, part 1 (MOCK): a paper desk on two markets replays the last bars as if they arrived live (`/api/debug/desk-replay`) — the strategy's own stop/target from `strategy.exit`, 1% sizing, exits at −1R / +2R, balance, every agent in the journal, setup cards (steps, decision, result in R), the wall-screen data, the live stream; limits: entries per day, calendar pause, headline-mood filter, analyst filter; the analyst gives no rating on a short backtest; settings never change mode/markets; pause / resume / manual close / delete; Panda's desk commands.
- `run.mjs`, part 2 (stand-in MT5 bridge): an MT5 demo desk sends orders with SL, TP and its magic number, a manual close is synced back with the broker's profit and commissions, a switch to a real account pauses the desk, a new desk on a real account is refused.
- `bridge_trade.py`: the bridge's trade commands on a stand-in MetaTrader5 module — the demo lock (a real account refuses `order` and `close`, nothing is sent), stops level, volume floored to the step, filling fallback after INVALID_FILL, positions by magic, a foreign position is not closed, deals of a position.

## App shell — `python3 tests/shell/ui.py`
Section rail, Panda on the right (resize from its left edge), timeframe shortcuts, «Спросить Panda», status bar, light/dark theme (chart repaint, reload), GitHub star link and its one-time ask. 19 checks.
