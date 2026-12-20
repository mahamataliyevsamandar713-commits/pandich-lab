<div align="center">

# 🐼 Pandich Lab

### The AI lab for traders: say it in words, see it on the chart, find out if it really works.

Panda (Claude) writes Pine Script® v6 and draws it on a live chart · an honest validator tells you whether the backtest is real or curve-fitted · a team of panda agents paper-trades your strategy.<br>**Free, open source, runs on your own PC.**

[![Release](https://img.shields.io/github/v/release/pandich93/pandich-lab?label=download&color=f0b429)](https://github.com/pandich93/pandich-lab/releases/latest)
[![Stars](https://img.shields.io/github/stars/pandich93/pandich-lab?style=flat&color=f0b429)](https://github.com/pandich93/pandich-lab/stargazers)
[![License](https://img.shields.io/badge/license-AGPL--3.0-26a69a)](LICENSE)
![Platforms](https://img.shields.io/badge/platform-Windows%20%7C%20macOS-555)

### [⬇ Download for Windows](https://github.com/pandich93/pandich-lab/releases/latest/download/PandichLab-Setup.exe) &nbsp;·&nbsp; [⬇ Download for macOS](https://github.com/pandich93/pandich-lab/releases/latest/download/PandichLab-mac.dmg)

**English** · [Русский](README.ru.md) · [O'zbekcha](README.uz.md)

![Pandich Lab: ask Panda for an indicator, it appears on the chart; the Desk's panda team trades a strategy on a paper account; light theme](docs/img/demo_en.gif)

<sub>One message to Panda → the indicator is on the chart → the Desk's eight pandas trade a strategy on a paper account → light theme. Recorded on built-in demo data.</sub>

⭐ **Like it? Star the repo.** Stars are how other traders find a free tool like this.

</div>

## What you can do with it

### 💬 Describe an idea — Panda builds it

Write what you want the way you would tell a friend. Panda writes Pine Script v6, runs it on your chart, reads its own errors and fixes them, then explains what it drew. The code pastes straight into TradingView. Panda can also start from a screenshot or a YouTube video of a strategy.

![Panda wrote an EMA 20/50 indicator with trend shading and crossover labels and ran it on the XAUUSD chart](docs/img/chart_en.jpg)

### 🔬 Find out if the backtest is real

Most "profitable" strategies are curve-fitted. The validator does not pick the best cell of a parameter grid: it scores the stable region around it, corrects for the number of trials (deflated Sharpe), checks out-of-sample (walk-forward, CPCV/PBO), runs Monte Carlo and charges the broker's spread bar by bar. You get a plain verdict before you risk money.

![Validation report: the strategy shows an 86% win rate on demo data, and the validator flags it as too good to be true and overfit](docs/img/check_en.jpg)

<sub>On demo data this strategy wins 86% of trades. The validator doesn't buy it: "too good — look for a bug", and the parameter choice is overfit (PBO 87%).</sub>

### 🐼 Let the Desk trade it — on paper

Give the Desk a strategy and a list of markets. Eight panda agents run every signal through a pipeline: the Scanner finds it, the Analyst compares the market regime with the backtest, the Calendar pauses around high-impact news, the Risk manager and the Treasurer size the position, the Chief decides, the Executor places it. Rules trade, not the AI. Paper account, Telegram signals or an **MT5 demo** account — real accounts are refused.

![The Desk: account numbers, the eight agents with their latest word, the pixel office with the market on the wall screen](docs/img/desk_en.jpg)

| Every signal as a card: what each panda said, the decision, the result in R | Dark and light themes |
|---|---|
| ![Setups](docs/img/setups_en.jpg) | ![Light theme](docs/img/light_en.jpg) |

## Why not just ask a chatbot for Pine code?

| | A chatbot | Pandich Lab |
|---|---|---|
| Does the code compile? | You find out in TradingView | It runs on the chart right away; Panda reads the errors and fixes them |
| Does it look into the future or repaint? | Nobody checks | Repaint check; Bar Replay shows scripts only the bars revealed so far |
| Is the backtest real? | The best-looking settings | Stable region, deflated Sharpe, walk-forward, Monte Carlo, real spread |
| What next? | Copy, paste, hope | Paper forward test, then the Desk trades it on paper or an MT5 demo |

## What you need

| | Free, right away | Bring your own |
|---|---|---|
| Charts, drawing tools, Market Profile, volume profile, VWAP | ✅ | — |
| Indicator library, Pine editor, strategy tester, **honest validation** | ✅ | — |
| The **Desk** on a paper account | ✅ | — |
| The **Panda** AI chat (writes indicators and strategies) | — | a Claude Pro/Max subscription or an Anthropic API key |
| Your broker's quotes, the Desk on an MT5 demo account | — | MetaTrader 5, Windows only (otherwise Binance) |

Windows 10/11 (x64) or macOS 12+. No admin rights needed.

## Install in 3 steps

1. **Download:** [Windows — PandichLab-Setup.exe](https://github.com/pandich93/pandich-lab/releases/latest/download/PandichLab-Setup.exe) · [macOS — PandichLab-mac.dmg](https://github.com/pandich93/pandich-lab/releases/latest/download/PandichLab-mac.dmg) (Apple Silicon & Intel).
2. **Run it.** The installers are not code-signed yet:
   - **Windows:** "Windows protected your PC" → **More info** → **Run anyway**.
   - **macOS:** drag *Pandich Lab* into Applications; if macOS blocks it → System Settings → Privacy & Security → **Open Anyway**. The macOS build is newer and less tested than Windows.
3. **Click "Install everything"** in the first-run wizard. It installs Claude Code (plus Git Bash and, optionally, Python + MetaTrader5 on Windows) from the official sites and opens the Claude sign-in. Then a short tour shows you around and lets you validate an example strategy in one click.

The app updates itself. Interface: English, Русский, O'zbekcha. All versions are in [Releases](../../releases).

<details>
<summary><b>🤖 Install with an AI agent</b> (Claude Code, Codex CLI, Gemini CLI, Cursor…)</summary>

Copy this prompt into your AI coding agent. It downloads the official release, verifies it, installs it and checks that it runs, asking you before each step. Details: [docs/AI_INSTALL.md](docs/AI_INSTALL.md).

```text
Install the open-source desktop app "Pandich Lab" on this computer for me.

Official source (use nothing else): https://github.com/pandich93/pandich-lab
Download only from that repository's GitHub Releases.

Rules
- Answer me in the language I write in.
- Ask for my confirmation before each step that downloads, installs or changes something. One step at a time.
- No administrator/sudo rights are needed. Do not use them and do not change any system or security settings
  except the single macOS step marked "ask first".
- Do not touch unrelated files. If a step fails, show me the exact error and stop; do not improvise workarounds.

Steps
1. Detect the OS and CPU architecture. Supported: Windows 10/11 x64, macOS 12+ (Apple Silicon or Intel).
   On anything else use the "From source" fallback at the end.
2. Read https://api.github.com/repos/pandich93/pandich-lab/releases/latest and pick the asset:
   Windows -> PandichLab-<version>-win-x64.exe ; macOS -> PandichLab-<version>-mac-universal.dmg
   (the same files are also attached as PandichLab-Setup.exe / PandichLab-mac.dmg; prefer the versioned names,
   their checksums are listed in latest.yml / latest-mac.yml)
   Tell me the version, file name, size and URL, then download it to my Downloads folder.
   Verify the download: the size must match the API, and the SHA-512 (base64) must match the value in the
   release asset latest.yml (Windows) or latest-mac.yml (macOS). If it does not match, delete the file and stop.
3. Install:
   - Windows: run the installer with the /S flag (silent, per-user). It installs to
     %LOCALAPPDATA%\Programs\pandich-lab-desktop and creates Desktop and Start-menu shortcuts.
   - macOS: mount the .dmg, copy "Pandich Lab.app" to /Applications, unmount.
     The app is not notarized by Apple yet, so macOS blocks the first launch. ASK FIRST, and only if I agree run:
       xattr -dr com.apple.quarantine "/Applications/Pandich Lab.app"
     If I decline, explain how to allow it manually: System Settings -> Privacy & Security -> "Open Anyway".
4. The built-in AI assistant (Panda) uses my own Claude Code. Check `claude --version`.
   If it is missing, ask me, then install it with Anthropic's official installer:
     Windows (PowerShell):  irm https://claude.ai/install.ps1 | iex
     macOS:                 curl -fsSL https://claude.ai/install.sh | bash
   Do NOT sign in for me and never ask for my password or tokens. Tell me to run `claude` once myself and sign in
   with my Claude account. Charts and indicators work without it.
5. Start Pandich Lab. Wait up to 60 seconds and check that the local server answers on one of
   http://127.0.0.1:3779/api/config ... http://127.0.0.1:3785/api/config (the app picks the first free port).
   If it does not, show me the end of the log:
     Windows: %APPDATA%\Pandich Lab\logs\server.log
     macOS:   ~/Library/Application Support/Pandich Lab/logs/server.log
6. Optional, Windows only, and only if I ask for MetaTrader 5 quotes: check for 64-bit Python 3 and run
   `python -m pip install --upgrade MetaTrader5`. The MT5 terminal must be running and logged in.
7. Finish with a short report: installed version, install location, whether Claude Code is ready,
   and what I still have to do myself (sign in to Claude; the app's first-run wizard repeats these checks).

From source (Linux, or if I prefer not to use the installer)
- Needs Node.js 18+ and git. Then:
    git clone https://github.com/pandich93/pandich-lab.git
    cd pandich-lab && npm install && npm start
  Open http://localhost:3777 . The server listens on 127.0.0.1 only; never expose it to a network.
```

</details>

## All features

- **Panda, the AI assistant** (Claude):
  - writes and fixes Pine Script v6 and runs it on the chart through [PineTS](https://www.npmjs.com/package/pinets);
  - **strategy from a YouTube video** — reads the transcript and key frames, writes a rule card (what the author said, what had to be assumed), builds the strategy with the author's markup and checks it;
  - **research** — tests several ideas in a row through the same honest check and collects the verdicts;
  - **auto-search** — writes and rewrites strategies for hours (or variations of your own indicator) while the app scores every attempt on held-out data.
- **Honest validation:** parameter-grid region instead of the best cell, deflated Sharpe with trial counting, anchored walk-forward, CPCV/PBO, Monte Carlo, the broker's per-bar spread and slippage, market regimes per trade (trend/range, volatility, session). Extra checks: the video author's own examples, portability to other symbols and timeframes, repaint check, paper forward test with a post-mortem of every trade.
- **The Desk:** eight panda agents run your strategy on several markets; regime-aware analyst, news-calendar pause, optional headline mood via Claude, per-trade risk, position and daily limits; paper account, Telegram signals or an MT5 demo account (real accounts are refused by the bridge); a no-code rule builder for strategies.
- **Chart:**
  - any timeframe, from 1-second bars to custom ones like 22m, 90m, 2D;
  - 10 chart types, log and percent scales, dark and light themes;
  - 38 drawing tools, including volume profile (range and anchored) and anchored VWAP;
  - Market Profile (TPO): POC, value area, initial balance, naked POCs.
- **Multi-chart** with up to 8 panes, synced symbol, interval, crosshair and time.
- **Pine editor** (Monaco): highlighting, completion, inline errors, logs, strategy tester, version history, diff.
- **Bar Replay:** scripts re-run on revealed bars only, so they can't see the future. Paper trading with SL/TP and a results card: profit factor, drawdown, equity curve, CSV.
- **Watchlist & alerts:** quotes and price alerts on a level cross (a line on the chart, a notification and Telegram).
- **Watch mode:** the server evaluates `alert()` and `alertcondition()` on every closed bar and notifies Telegram or the browser, even with the tab closed.
- **History:** every Panda chat and validation report is saved — search, continue a chat, export to Markdown.
- **Library:** 24 built-in indicators and strategies, indicator templates, saved screen layouts.
- **Data:** crypto from Binance via its public data mirror; optionally your own MetaTrader 5 account (Windows only).

## How the AI works

Panda runs on **your own** Claude:

- **By default** through a local [Claude Code](https://docs.claude.com/en/docs/claude-code/overview) signed in to your Claude subscription. Usage counts against that plan's limits.
- **Or** with your own Anthropic API key: **Settings** (the gear at the bottom of the left rail) → Claude card → **Own API key**. The key stays on your computer; usage is billed to your Anthropic account.
- You choose the sign-in method; the app does not disable any of Claude Code's sign-in methods.

The project ships no credentials; every user brings their own. Claude writes strategies and reads headlines; it never decides a trade.

## FAQ

- **Is it free?** Yes: charts, the library, the tester, honest validation and the Desk on paper are free and need no account. The only paid part is your own Claude for the Panda chat (a Pro/Max subscription or an API key). Pandich Lab charges nothing for it and never sees your account.
- **Will it trade my money?** No. The Desk trades a paper account, sends Telegram signals or places orders on an **MT5 demo** account; the MetaTrader bridge refuses real accounts. Everything else only reads quotes.
- **The check says "no significant edge". Is that a bug?** Most likely not: that's how most social-media strategies end. That's the point — learn it on history, not on your deposit.
- **Can I use it without Claude?** Yes, everything except the chat.
- **Where is my data?** Only on your computer. The server listens on 127.0.0.1 and is not open to the network.

## Install from source

Requirements:
- [Node.js](https://nodejs.org) 18+;
- [Claude Code](https://docs.claude.com/en/docs/claude-code/overview): `npm install -g @anthropic-ai/claude-code`, then run `claude` once and sign in.

The chart works without Claude Code; only the chat needs it.

- **Windows:** run `start.bat`. MetaTrader 5 quotes need 64-bit Python 3 and a running MT5 terminal; `start.bat` installs the `MetaTrader5` package.
- **macOS / Linux:** run `./start.sh`, or `npm install && npm start`. Binance data only.

Build the installer yourself: `desktop\build-win.bat` (Windows) or `desktop/build-mac.sh` (macOS).

## Configuration

Copy `config.example.json` to `config.json`.

| Env var | Purpose |
|---|---|
| `PORT` | server port, default 3777 |
| `QL_PYTHON` | Python command for the MT5 bridge |
| `MT5_PATH` | path to `terminal64.exe` if you have several terminals |
| `MT5=0` | disable MT5 |
| `MOCK=1` | synthetic data for development |

Your data stays in `data/` and `scripts/`, both git-ignored.

## Interface language

Russian, Uzbek (O'zbekcha) and English. Pick it in the first-run wizard or in **Settings** → **App**. Panda replies in the interface language.

## Troubleshooting connections

Click the **gear at the bottom of the left rail**. It shows the status of Claude Code (Panda), MetaTrader 5, Binance, the internet and Telegram. Each problem comes with a plain-language fix and one-click actions: test Panda, sign in to Claude, install Claude Code, reconnect MT5, install the Python module. The dot on the gear shows the overall state: green means all good, yellow a warning, red a problem.

Still stuck? Click **Copy diagnostics** and paste the report into an [Issue](https://github.com/pandich93/pandich-lab/issues). The home path, user name, tokens and account number are masked in the report.

## Security

- The server binds to `127.0.0.1` and has no authentication. **Never expose it to a network.**
- Panda runs inside Claude Code with permission to edit files in `agent/` and run `node ql.mjs …` without step-by-step confirmation. Pine code executes inside the server process.

## Disclaimer

For research and education only. **Not financial advice.** Indicators, signals, replays, backtests and the Desk can be wrong. Trading involves risk of loss.

## Contributing

Bug reports, ideas and pull requests are welcome — see [CONTRIBUTING.md](CONTRIBUTING.md). If Pandich Lab saved you from a bad strategy, a ⭐ helps the next trader find it.

## License

Pandich Lab is licensed under the **GNU Affero General Public License v3.0 only**; see [LICENSE](LICENSE).
Third-party components and attributions are listed in [NOTICE](NOTICE). Charts are powered by TradingView Lightweight Charts™ (https://www.tradingview.com/).

Pandich Lab is an independent project. It is not affiliated with or endorsed by TradingView, Anthropic or MetaQuotes. Pine Script® is a trademark of TradingView, Inc. Claude and Claude Code are trademarks of Anthropic, PBC. MetaTrader is a trademark of MetaQuotes Ltd.
