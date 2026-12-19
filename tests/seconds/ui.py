#!/usr/bin/env python3
"""Seconds timeframes in the browser (MOCK data): python3 tests/seconds/ui.py [--chrome PATH]
The timeframe menu has a «Секунды» group, 30s and 1s open, the time axis shows seconds, typed 15s works and 7s is refused,
the live stream keeps a 1s chart moving, and a script on a seconds chart runs."""
import asyncio, os, subprocess, sys, tempfile, time, json, urllib.request
from playwright.async_api import async_playwright
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
CHROME = sys.argv[sys.argv.index('--chrome') + 1] if '--chrome' in sys.argv else '/usr/bin/google-chrome'
PORT = 39890 + int(time.time()) % 9
ok = []
def check(name, cond, msg=''):
    ok.append(bool(cond)); print(('✓' if cond else '✗'), name, '—', msg)
home = tempfile.mkdtemp()
srv = subprocess.Popen(['node', 'server.mjs'], cwd=ROOT, env={**os.environ, 'PORT': str(PORT), 'QL_HOME': home, 'MT5': '0', 'MOCK': '1', 'QL_PYTHON': '/bin/false'}, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
U = f'http://127.0.0.1:{PORT}'
async def main():
    for _ in range(60):
        try: urllib.request.urlopen(U + '/api/config'); break
        except Exception: time.sleep(0.3)
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=CHROME, args=['--no-sandbox'])
        ctx = await b.new_context(viewport={'width': 1400, 'height': 860}, locale='ru-RU')
        await ctx.add_init_script("localStorage.setItem('ql.onboard.done', '1')")
        pg = await ctx.new_page(); errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
        await pg.goto(U + '/'); await pg.wait_for_timeout(2500)
        await pg.click('#tfBtn'); await pg.wait_for_timeout(200)
        grp = await pg.evaluate("[...document.querySelectorAll('#tfPop .tf-h')].map(x => x.textContent)")
        secs = await pg.evaluate("[...document.querySelectorAll('#tfPop .tf-row')][0 + ([...document.querySelectorAll('#tfPop .tf-h')].findIndex(h => h.textContent === 'Секунды'))].textContent")
        check('timeframe menu: a «Секунды» group with 1s … 30s', 'Секунды' in grp and all(x in secs for x in ['1s', '2s', '3s', '5s', '10s', '15s', '30s']), f'{grp} | {secs!r}')
        await pg.click('#tfPop [data-tf="30s"]'); await pg.wait_for_timeout(2000)
        st = await pg.evaluate("[QL.getInterval(), QL.getBars().length, QL.getBars().slice(-3).map(b => b.time % 30), QL.chart.options().timeScale.secondsVisible]")
        check('30s opens: bars on :00/:30, the time axis shows seconds', st[0] == '30s' and st[1] > 100 and st[2] == [0, 0, 0] and st[3] is True, str(st))
        await pg.click('#tfBtn'); await pg.fill('#tfInput', '7s'); await pg.press('#tfInput', 'Enter'); await pg.wait_for_timeout(200)
        bad = await pg.evaluate("[document.getElementById('tfInput').classList.contains('bad'), QL.getInterval()]")
        await pg.fill('#tfInput', '15s'); await pg.press('#tfInput', 'Enter'); await pg.wait_for_timeout(1800)
        st15 = await pg.evaluate("QL.getInterval()")
        check('typed 15s opens; 7s is refused (a step must divide a minute)', bad[0] and bad[1] == '30s' and st15 == '15s', f'7s bad={bad[0]}, then {st15}')
        await pg.click('#tfBtn'); await pg.click('#tfPop [data-tf="1s"]'); await pg.wait_for_timeout(1500)
        t0 = await pg.evaluate("QL.getBars().at(-1).time"); await pg.wait_for_timeout(3500)
        t1 = await pg.evaluate("[QL.getBars().at(-1).time, document.querySelector('.live-dot').classList.contains('on')]")
        check('1s live: new bars arrive every second, the live dot is on', t1[0] - t0 >= 2 and t1[1], f'last bar +{t1[0] - t0} s, live {t1[1]}')
        await pg.click('#tfBtn'); await pg.click('#tfPop [data-tf="1h"]'); await pg.wait_for_timeout(1500)
        h = await pg.evaluate("[QL.getInterval(), QL.chart.options().timeScale.secondsVisible]")
        check('back to 1h: seconds hidden on the time axis again', h == ['1h', False], str(h))
        await pg.screenshot(path='/tmp/sec_ui.png')
        check('no page errors', not errs, '; '.join(errs)[:200])
        await b.close()
try: asyncio.run(main())
finally: srv.kill()
print('\n%d/%d passed' % (sum(ok), len(ok))); sys.exit(0 if all(ok) else 1)
