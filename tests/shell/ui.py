#!/usr/bin/env python3
"""App shell in the browser (MOCK data): python3 tests/shell/ui.py [--chrome PATH]
Section rail on the left, Panda on the right (resizable from its left edge), timeframe shortcuts and «Спросить Panda» in the header,
status bar at the bottom, light/dark theme that repaints the chart and survives a reload."""
import asyncio, os, subprocess, sys, tempfile, time, urllib.request
from playwright.async_api import async_playwright
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
CHROME = sys.argv[sys.argv.index('--chrome') + 1] if '--chrome' in sys.argv else '/usr/bin/google-chrome'
PORT = 39870 + int(time.time()) % 9
ok = []
def check(name, cond, msg=''):
    ok.append(bool(cond)); print(('✓' if cond else '✗'), name, '—', msg)
home = tempfile.mkdtemp()
srv = subprocess.Popen(['node', 'server.mjs'], cwd=ROOT, env={**os.environ, 'PORT': str(PORT), 'QL_HOME': home, 'MT5': '0', 'MOCK': '1', 'QL_PYTHON': '/bin/false', 'CLAUDE_BIN': '/bin/false'}, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
U = f'http://127.0.0.1:{PORT}'
async def main():
    for _ in range(60):
        try: urllib.request.urlopen(U + '/api/config'); break
        except Exception: time.sleep(0.3)
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=CHROME, args=['--no-sandbox'])
        ctx = await b.new_context(viewport={'width': 1440, 'height': 900}, locale='ru-RU')
        await ctx.add_init_script("localStorage.setItem('ql.onboard.done', '1'); localStorage.setItem('ql.onboard', 'done')")
        pg = await ctx.new_page(); errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
        await pg.goto(U + '/'); await pg.wait_for_timeout(3000)
        box = lambda sel: pg.evaluate("s => { const r = document.querySelector(s).getBoundingClientRect(); return [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)]; }", sel)
        nav, chat, ws, bar = await box('#navRail'), await box('#chatPanel'), await box('.workspace'), await box('.topbar')
        check('rail on the left, chart in the middle, Panda on the right', nav[0] == 0 and nav[2] == 76 and ws[0] == 76 and chat[0] > ws[0] and chat[0] + chat[2] == 1440, f'{nav} {ws} {chat}')
        check('status bar at the bottom with the clock and data status', bar[1] + bar[3] == 900 and bar[3] == 26 and await pg.evaluate("document.querySelector('.topbar').contains(document.getElementById('dataStatus'))"), str(bar))
        names = await pg.evaluate("[...document.querySelectorAll('#navRail [data-nav]')].map(b => b.dataset.nav)")
        check('rail sections', names == ['chart', 'desk', 'search', 'forward', 'library', 'journal'] and await pg.evaluate("document.getElementById('navRail').contains(document.getElementById('settingsBtn'))"), str(names))
        fits = await pg.evaluate("(() => { const t = document.querySelector('.toolbar').getBoundingClientRect(); return [...document.querySelectorAll('.toolbar > *')].filter(e => e.offsetParent).every(e => e.getBoundingClientRect().right <= t.right + 1); })()")
        check('header row fits its width', fits)
        # desk as a section
        await pg.click('[data-nav="desk"]'); await pg.wait_for_timeout(1200)
        dk = await box('#dkPanel')
        check('Деск opens beside the rail and above the status bar', dk[0] == 76 and dk[1] == 0 and dk[1] + dk[3] == 874 and await pg.evaluate("document.querySelector('[data-nav=desk]').classList.contains('on')"), str(dk))
        await pg.click('[data-nav="chart"]'); await pg.wait_for_timeout(400)
        check('График closes the desk', await pg.evaluate("document.getElementById('dkPanel').classList.contains('hidden') && document.querySelector('[data-nav=chart]').classList.contains('on')"))
        # timeframe shortcuts
        await pg.click('#tfQuick [data-tf="1h"]'); await pg.wait_for_timeout(1500)
        check('timeframe shortcut switches the chart', await pg.evaluate("QLApp.S.interval === '1h' && document.querySelector('#tfQuick [data-tf=\"1h\"]').classList.contains('on')"))
        await pg.evaluate("QLApp.setChart(null, '3m')"); await pg.wait_for_timeout(1500)
        check('a timeframe outside the shortcuts shows in the menu button', await pg.evaluate("!document.querySelector('#tfQuick .on') && getComputedStyle(document.getElementById('tfTxt')).display !== 'none' && document.getElementById('tfTxt').textContent.trim() === '3m'"))
        # Ask Panda
        await pg.click('#askPandaBtn'); await pg.wait_for_timeout(500)
        c1 = await pg.evaluate("document.getElementById('chatPanel').classList.contains('collapsed')")
        await pg.click('#askPandaBtn'); await pg.wait_for_timeout(500)
        c2 = await pg.evaluate("document.getElementById('chatPanel').classList.contains('collapsed')")
        check('«Спросить Panda» hides and shows the panel', c1 and not c2)
        # resize from the left edge
        chat = await box('#chatPanel'); x, y = chat[0], 450
        await pg.mouse.move(x, y); await pg.mouse.down(); await pg.mouse.move(x - 120, y, steps=6); await pg.mouse.up(); await pg.wait_for_timeout(400)
        chat2 = await box('#chatPanel')
        check('dragging the left edge to the left widens Panda', chat2[2] == chat[2] + 120 and chat2[0] + chat2[2] == 1440, f'{chat[2]} → {chat2[2]}')
        # theme
        bg = lambda: pg.evaluate("QLApp.chart.options().layout.background.color")
        d0 = await bg()
        await pg.click('#themeBtn'); await pg.wait_for_timeout(400)
        l0 = await bg(); th = await pg.evaluate("document.documentElement.dataset.theme")
        check('theme button switches to light and repaints the chart', th == 'light' and d0.lower() == '#0d0f12' and l0.lower() == '#ffffff', f'{d0} → {l0}')
        check('light tokens applied', (await pg.evaluate("getComputedStyle(document.body).backgroundColor")) == 'rgb(243, 244, 246)')
        await pg.reload(); await pg.wait_for_timeout(2500)
        check('theme survives a reload', await pg.evaluate("document.documentElement.dataset.theme") == 'light' and (await bg()).lower() == '#ffffff')
        await pg.click('[data-nav="journal"]'); await pg.wait_for_timeout(1000)
        check('Журнал opens from the rail', await pg.evaluate("!!document.querySelector('.jr-ov, .jr-panel, [class*=jr-]')"))
        # GitHub star: a link in the rail, and one ask after the app has helped twice, never again
        check('star link in the rail', await pg.evaluate("document.getElementById('starBtn').getAttribute('href')") == 'https://github.com/pandich93/pandich-lab')
        await pg.evaluate("localStorage.removeItem('ql.star.asked'); localStorage.removeItem('ql.star.wins'); window.dispatchEvent(new CustomEvent('ql:win', { detail: 'panda' }))"); await pg.wait_for_timeout(200)
        one = await pg.evaluate("!!document.getElementById('starAsk')")
        await pg.evaluate("window.dispatchEvent(new CustomEvent('ql:win', { detail: 'panda' }))"); await pg.wait_for_timeout(200)
        two = await pg.evaluate("!!document.getElementById('starAsk')")
        check('star ask appears after the second win, not the first', not one and two)
        await pg.click('#starAskNo'); await pg.wait_for_timeout(200)
        await pg.evaluate("window.dispatchEvent(new CustomEvent('ql:win', { detail: 'report' }))"); await pg.wait_for_timeout(200)
        check('«Не сейчас» closes it for good', not await pg.evaluate("!!document.getElementById('starAsk')") and await pg.evaluate("localStorage.getItem('ql.star.asked')") == '1')
        await pg.evaluate("localStorage.removeItem('ql.star.asked'); localStorage.removeItem('ql.star.wins'); window.dispatchEvent(new CustomEvent('ql:win', { detail: 'report' }))"); await pg.wait_for_timeout(200)
        check('a validation report counts as a full win', await pg.evaluate("!!document.getElementById('starAsk')"))
        await pg.evaluate("localStorage.setItem('ql.star.asked', '1'); document.getElementById('starAsk')?.remove()")
        check('no page errors', not errs, str(errs[:3]))
        await b.close()
try: asyncio.run(main())
finally: srv.terminate()
print(f'{sum(ok)}/{len(ok)} passed'); sys.exit(0 if all(ok) else 1)
