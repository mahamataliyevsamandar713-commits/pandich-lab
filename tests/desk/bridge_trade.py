#!/usr/bin/env python3
"""The bridge's desk commands on a stand-in MetaTrader5 module: demo lock, order with SL/TP, filling fallback, close, deals.
python3 tests/desk/bridge_trade.py"""
import os, sys, tempfile
fake = tempfile.mkdtemp()
open(os.path.join(fake, 'MetaTrader5.py'), 'w').write('''
ACCOUNT_TRADE_MODE_DEMO = 0
TRADE_RETCODE_DONE = 10009
TRADE_RETCODE_DONE_PARTIAL = 10010
TRADE_RETCODE_INVALID_FILL = 10030
TRADE_ACTION_DEAL = 1
ORDER_TYPE_BUY = 0
ORDER_TYPE_SELL = 1
POSITION_TYPE_BUY = 0
POSITION_TYPE_SELL = 1
ORDER_FILLING_FOK = 0
ORDER_FILLING_IOC = 1
ORDER_FILLING_RETURN = 2
ORDER_TIME_GTC = 0
class NS:
    def __init__(self, **k): self.__dict__.update(k)
ACC = NS(trade_mode=0, login=12345678, server="Broker-Demo", balance=10000.0, equity=10000.0, currency="USD", leverage=100, trade_allowed=True)
SYM = NS(name="XAUUSDm", digits=3, point=0.001, trade_tick_size=0.001, trade_tick_value=0.1, trade_contract_size=100.0, volume_min=0.01,
         volume_max=200.0, volume_step=0.01, trade_stops_level=50, trade_freeze_level=0, filling_mode=2, trade_mode=4, spread=160, currency_profit="USD")
TICK = NS(bid=2400.0, ask=2400.16, time=0)
POS = []
SENT = []
REFUSE_FILL = set()
def account_info(): return ACC
def symbol_info(s): return SYM if s == "XAUUSDm" else None
def symbol_select(s, on): return True
def symbol_info_tick(s): return TICK
def last_error(): return (1, "ok")
def positions_get(**k):
    if "ticket" in k: return tuple(p for p in POS if p.ticket == k["ticket"])
    if "symbol" in k: return tuple(p for p in POS if p.symbol == k["symbol"])
    return tuple(POS)
def history_deals_get(**k):
    return (NS(ticket=900, time=1000, type=0, entry=0, price=2400.16, volume=0.1, profit=0.0, commission=-0.5, swap=0.0, fee=0.0, reason=3, magic=777, symbol="XAUUSDm", comment="in"),
            NS(ticket=901, time=2000, type=1, entry=1, price=2410.0, volume=0.1, profit=98.4, commission=-0.5, swap=0.0, fee=0.0, reason=5, magic=777, symbol="XAUUSDm", comment="tp"))
def order_send(rq):
    SENT.append(dict(rq))
    if rq["type_filling"] in REFUSE_FILL:
        return NS(retcode=10030, comment="Unsupported filling mode", deal=0, order=0, price=0.0, volume=0.0, bid=0.0, ask=0.0)
    if "position" in rq:
        global POS
        POS = [p for p in POS if p.ticket != rq["position"]]
        return NS(retcode=10009, comment="Request executed", deal=501, order=601, price=rq["price"], volume=rq["volume"], bid=TICK.bid, ask=TICK.ask)
    tk = 700 + len(POS)
    POS.append(NS(ticket=tk, identifier=tk, symbol=rq["symbol"], type=rq["type"], volume=rq["volume"], price_open=rq["price"], sl=rq["sl"], tp=rq["tp"],
                  price_current=rq["price"], profit=0.0, swap=0.0, time=1000, magic=rq["magic"], comment=rq["comment"]))
    return NS(retcode=10009, comment="Request executed", deal=500, order=tk, price=rq["price"], volume=rq["volume"], bid=TICK.bid, ask=TICK.ask)
def __getattr__(name):
    if name.startswith("TIMEFRAME_"): return name
    raise AttributeError(name)
''')
sys.path.insert(0, fake); sys.path.insert(1, os.path.join(os.path.dirname(__file__), '..', '..'))
import MetaTrader5 as mt5, mt5bridge
ok = []
def check(name, cond, msg=''):
    ok.append(bool(cond)); print(('✓' if cond else '✗'), name, '—', msg)
H = mt5bridge.handle

r = H({'id': 1, 'cmd': 'trade_info', 'symbol': 'XAUUSDm'})
d = r.get('data') or {}
check('trade_info: lot limits, tick value, stops level, quote and the account mode', r['ok'] and d['vmin'] == 0.01 and d['tick_value'] == 0.1 and d['stops'] == 50 and d['account']['demo'] is True, str(d)[:160])

mt5.ACC.trade_mode = 2  # a real account
r = H({'id': 2, 'cmd': 'order', 'symbol': 'XAUUSDm', 'side': 'buy', 'volume': 0.1, 'sl': 2390, 'tp': 2420, 'magic': 777})
check('a real account: the order is refused and nothing is sent', not r['ok'] and r['error'].startswith('NOTDEMO') and not mt5.SENT, r.get('error', '')[:90])
r = H({'id': 3, 'cmd': 'close', 'ticket': 1, 'magic': 777})
check('a real account: close is refused too', not r['ok'] and r['error'].startswith('NOTDEMO'), r.get('error', '')[:60])
mt5.ACC.trade_mode = 0

r = H({'id': 4, 'cmd': 'order', 'symbol': 'XAUUSDm', 'side': 'buy', 'volume': 0.1, 'sl': 2400.13, 'tp': 2420, 'magic': 777})
check('a stop inside the broker stops level is refused before sending', not r['ok'] and r['error'].startswith('STOPSLEVEL') and not mt5.SENT, r.get('error', '')[:90])

mt5.REFUSE_FILL = {1}  # the symbol says IOC (filling_mode 2) but the server refuses it → RETURN is tried
r = H({'id': 5, 'cmd': 'order', 'symbol': 'XAUUSDm', 'side': 'buy', 'volume': 0.1234, 'sl': 2390, 'tp': 2420, 'magic': 777, 'comment': 'Desk d123 XAUUSDm long'})
d = r.get('data') or {}
check('buy at Ask with SL/TP, volume floored to the step, IOC refused → RETURN', r['ok'] and d['done'] and d['request_price'] == 2400.16 and mt5.SENT[-1]['volume'] == 0.12 and mt5.SENT[-1]['type_filling'] == 2 and len(mt5.SENT) == 2, str(mt5.SENT[-1])[:160])
check('the opened position comes back (ticket, side, SL/TP, magic)', d.get('position', {}).get('ticket') == 700 and d['position']['side'] == 'buy' and d['position']['sl'] == 2390 and d['position']['magic'] == 777, str(d.get('position'))[:120])
mt5.REFUSE_FILL = set()

r = H({'id': 6, 'cmd': 'positions', 'magic': 777})
check('positions of this desk only (magic)', r['ok'] and len(r['data']) == 1 and r['data'][0]['ticket'] == 700, str(r['data'])[:100])
r = H({'id': 7, 'cmd': 'positions', 'magic': 999})
check('another magic sees nothing', r['ok'] and r['data'] == [], '')

r = H({'id': 8, 'cmd': 'close', 'ticket': 700, 'magic': 999})
check("a position of another magic is not closed", not r['ok'] and r['error'].startswith('FOREIGN'), r.get('error', '')[:80])
r = H({'id': 9, 'cmd': 'close', 'ticket': 700, 'magic': 777})
check('close: opposite deal at Bid with position=ticket', r['ok'] and r['data']['done'] and mt5.SENT[-1]['position'] == 700 and mt5.SENT[-1]['type'] == 1 and mt5.SENT[-1]['price'] == 2400.0, str(mt5.SENT[-1])[:140])
r = H({'id': 10, 'cmd': 'close', 'ticket': 700, 'magic': 777})
check('closing twice → NOPOS', not r['ok'] and r['error'].startswith('NOPOS'), r.get('error', '')[:60])

r = H({'id': 11, 'cmd': 'deals', 'position': 700})
check('deals of a position: the exit deal with profit and commission', r['ok'] and r['data'][1]['entry'] == 1 and r['data'][1]['profit'] == 98.4 and r['data'][1]['commission'] == -0.5, str(r['data'][1])[:120])
print('\n%d/%d passed' % (sum(ok), len(ok))); sys.exit(0 if all(ok) else 1)
