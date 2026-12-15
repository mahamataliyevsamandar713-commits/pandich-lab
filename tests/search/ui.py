#!/usr/bin/env python3
"""Auto-search in the browser: python3 tests/search/ui.py
The «Автопоиск» mode opens the plan (questions as choices, budget, criteria); «Запустить» starts a search driven by the
stand-in Claude Code; the progress screen shows the counters, the funnel, the result cards and the attempts; a card can be
put on the chart and its full report opened; the topbar chip and the end toast appear."""
import asyncio, os, subprocess, sys, tempfile, time, urllib.request, random
from playwright.async_api import async_playwright
HERE = os.path.dirname(os.path.abspath(__file__)); ROOT = os.path.abspath(os.path.join(HERE, '..', '..'))
rows = []
def check(name, ok, msg=''):
    rows.append(bool(ok)); print(('✓' if ok else '✗'), name, '—', msg, flush=True)

async def main():
    home = tempfile.mkdtemp(); port = 39400 + random.randint(0, 90)
    env = {**os.environ, 'PORT': str(port), 'QL_HOME': home, 'MT5': '0', 'MOCK': '1', 'QL_PYTHON': '/bin/false', 'CLAUDE_BIN': os.path.join(HERE, 'fake-claude-search.sh')}
    srv = subprocess.Popen(['node', 'server.mjs'], cwd=ROOT, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    U = f'http://127.0.0.1:{port}'
    for _ in range(60):
        try: urllib.request.urlopen(U + '/api/config', timeout=1); break
        except Exception: time.sleep(0.4)
    try:
        async with async_playwright() as p:
            b = await p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
            ctx = await b.new_context(viewport={'width': 1400, 'height': 900}, locale='ru-RU')
            await ctx.add_init_script("localStorage.setItem('ql.onboard.done', '1'); localStorage.setItem('ql.lang', '\"ru\"')")
            pg = await ctx.new_page(); errs = []
            pg.on('pageerror', lambda e: errs.append(str(e)))
            await pg.goto(U + '/'); await pg.wait_for_timeout(3500)
            # a user's script on the chart, not selected
            await pg.evaluate("QLCell.applyScript({}, 'My EMA', '//@version=6\\nindicator(\"My EMA\", overlay=true)\\nplot(ta.ema(close, 20))\\n', null)"); await pg.wait_for_timeout(800)
            await pg.evaluate("QLCell.select && QLCell.select(null)")
            await pg.click('button.task[data-task="search"]')
            await pg.fill('#prompt', 'Найди трендовую стратегию на этом графике')
            await pg.press('#prompt', 'Enter'); await pg.wait_for_timeout(800)
            plan = await pg.evaluate("(() => { const b = document.getElementById('modalBox'); return b && !document.getElementById('modal').classList.contains('hidden') ? [b.querySelectorAll('.sr-chips').length, b.querySelectorAll('.sr-crit').length, document.getElementById('srTask').value] : null; })()")
            check('plan: base, goal, direction, style as choices; criteria catalog; task text', plan and plan[0] == 4 and plan[1] == 7 and 'трендовую' in plan[2], str(plan))
            base = await pg.evaluate("(() => { const bs = [...document.querySelectorAll('.sr-chips[data-name=\"base\"] .sr-chip')]; return [bs.filter(b => b.dataset.v.startsWith('script:')).map(b => b.innerText), (bs.find(b => b.classList.contains('on')) || {}).dataset?.v]; })()")
            check('a script on the chart is offered as the base without selecting it; default stays «new ideas»', base and any('My EMA' in x for x in base[0]) and base[1] == '', str(base))
            h1 = await pg.evaluate("[document.getElementById('srBars').value, document.getElementById('srSpan').innerText, document.getElementById('srHoldHint').innerText]")
            await pg.fill('#srBars', '50000'); await pg.fill('input[data-v="trades"]', '200'); await pg.wait_for_timeout(150)
            h2 = await pg.evaluate("[document.getElementById('srSpan').innerText, document.getElementById('srHoldHint').innerText]")
            check('history length with its span; held-out trade minimum follows the trades criterion', h1[0] == '20000' and '≥ 43' in h1[2] and h2[0] != h1[1] and '≥ 86' in h2[1], f'{h1[1]} | {h1[2][:40]} → {h2[0]} | {h2[1][:30]}')
            await pg.fill('#srBars', '20000'); await pg.fill('input[data-v="trades"]', '100')
            await pg.click('.sr-chips[data-name="preset"] .sr-chip[data-v="winrate"]'); await pg.wait_for_timeout(200)
            wr = await pg.evaluate("(() => { const q = k => document.querySelector(`.sr-crit input[data-k=\"${k}\"]`); return [q('win').checked, document.querySelector('input[data-v=\"win\"]').value, q('payoff').checked, q('payoff').disabled, !document.querySelector('.sr-wr').classList.contains('hidden'), q('sharpe').checked]; })()")
            check('high win rate preset: win ≥ 90, loss/win limit on and locked, warning shown', wr == [True, '90', True, True, True, False], str(wr))
            await pg.click('.sr-chips[data-name="preset"] .sr-chip[data-v="normal"]'); await pg.wait_for_timeout(200)
            msgs = await pg.evaluate("document.querySelectorAll('#msgs .msg.user').length")
            check('nothing sent to the chat', msgs == 0, f'{msgs} user messages')
            await pg.screenshot(path='/tmp/search_plan.png')
            # a small, loose search so that the stand-in passes and the held-out cap shows
            await pg.fill('#srAtt', '6')
            for k, v in [('pf', '0.01'), ('ddPct', '100000'), ('trades', '5'), ('sharpe', '-100')]: await pg.fill(f'input[data-v="{k}"]', v)
            await pg.click('#srStop'); await pg.click('#srTg')
            await pg.click('#srGo'); await pg.wait_for_timeout(1500)
            opened = await pg.evaluate("!document.getElementById('srPanel').classList.contains('hidden')")
            check('progress screen opens', opened, '')
            chip = None
            for _ in range(10):
                chip = await pg.evaluate("(() => { const c = document.getElementById('srChip'); return c && !c.classList.contains('hidden') ? c.innerText : null; })()")
                if chip: break
                await pg.wait_for_timeout(1000)
            check('topbar chip while running', chip and '/6' in chip, str(chip))
            done = None
            for _ in range(240):
                done = await pg.evaluate("(() => { const t = document.querySelector('#srBody .sr-hint b'); return t ? t.innerText : null; })()")
                if done and ('закончен' in done or 'ошибка' in done): break
                await pg.wait_for_timeout(1000)
            check('search finished', done and 'закончен' in done, str(done))
            await pg.wait_for_timeout(2500)
            st = await pg.evaluate("[...document.querySelectorAll('.sr-stats b')].map(x => x.innerText)")
            check('counters: attempts, time, failed, passed', len(st) == 4 and st[0].startswith('6 / 6'), str(st))
            fun = await pg.evaluate("[...document.querySelectorAll('.sr-st')].map(x => x.innerText.replace(/\\n/g, ' '))")
            check('funnel with held-out openings 5/5', len(fun) == 5 and '(5/5)' in fun[3], ' | '.join(fun))
            cards = await pg.evaluate("document.querySelectorAll('.sr-card').length")
            eqs = await pg.evaluate("document.querySelectorAll('.sr-card svg.sr-eq').length")
            check('result cards with equity split 70/30', cards >= 1 and eqs == cards, f'{cards} cards, {eqs} curves')
            reg = await pg.evaluate("(() => { const d = document.querySelector('.sr-card .sr-reg'); if (!d) return null; d.open = true; return [document.querySelectorAll('.sr-card .sr-reg').length, d.querySelectorAll('tr').length, d.querySelector('tr').innerText]; })()")
            check('cards: results by market regime, development and held-out side by side', reg and reg[0] == cards and reg[1] >= 12 and 'Отложенные' in reg[2], str(reg))
            await pg.screenshot(path='/tmp/search_reg.png')
            rows_ = await pg.evaluate("document.querySelectorAll('.sr-att tr').length - 1")
            check('attempts table', rows_ == 6, f'{rows_} rows')
            await pg.screenshot(path='/tmp/search_panel.png', full_page=False)
            await pg.click('.sr-add'); await pg.wait_for_timeout(2500)
            sc = await pg.evaluate("QLApp.S.scripts.map(s => s.name)")
            check('«На график» puts the strategy on the chart', any('EMA cross' in s for s in sc), str(sc))
            await pg.click('.sr-rep'); await pg.wait_for_timeout(1200)
            rep = await pg.evaluate("(() => { const d = document.querySelector('.vd-dlg.vd-rep'); return d ? d.innerText.slice(0, 60) : null; })()")
            await pg.screenshot(path='/tmp/search_report.png')
            check('«Открыть отчёт» shows the full validation report', rep is not None, (rep or '').replace('\n', ' '))
            toast = await pg.evaluate("[...document.querySelectorAll('.wt-toast')].map(x => x.innerText).join(' || ')")
            check('end toast', 'Автопоиск закончен' in toast, toast.replace('\n', ' | ')[:120])
            check('no page errors', not errs, '; '.join(errs)[:300])
            await b.close()
    finally:
        srv.kill()
    print(f"\n{sum(rows)}/{len(rows)} passed"); sys.exit(0 if all(rows) else 1)
asyncio.run(main())
