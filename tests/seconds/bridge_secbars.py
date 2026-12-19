#!/usr/bin/env python3
"""The bridge's `secbars` command on a stand-in MetaTrader5 module: ticks → 1-second Bid bars. python3 tests/seconds/bridge_secbars.py"""
import os, sys, tempfile, numpy as np
fake = tempfile.mkdtemp()
open(os.path.join(fake, 'MetaTrader5.py'), 'w').write('''
COPY_TICKS_ALL = -1
TICKS = None
class _I: digits = 3
def symbol_info(s): return _I() if s == "XAUUSDm" else None
def symbol_select(s, on): return True
def last_error(): return (1, "ok")
def copy_ticks_range(sym, f, t, flags): return TICKS
def __getattr__(name):
    if name.startswith("TIMEFRAME_"): return name
    raise AttributeError(name)
''')
sys.path.insert(0, fake); sys.path.insert(1, os.path.join(os.path.dirname(__file__), '..', '..'))
import MetaTrader5 as mt5, mt5bridge
dt = np.dtype([('time', '<i8'), ('bid', '<f8'), ('ask', '<f8'), ('last', '<f8'), ('volume', '<u8'), ('time_msc', '<i8'), ('flags', '<u4'), ('volume_real', '<f8')])
ok = []
def check(name, cond, msg=''):
    ok.append(bool(cond)); print(('✓' if cond else '✗'), name, '—', msg)
# second 1000: four ticks (one out of order), a tick with no Bid is dropped; second 1003: one tick; nothing in 1001–1002
rows = [(0, 100.0, 100.2, 0, 0, 1000100, 0, 0), (0, 99.5, 99.7, 0, 0, 1000900, 0, 0), (0, 101.0, 101.3, 0, 0, 1000500, 0, 0), (0, 100.5, 100.7, 0, 0, 1000950, 0, 0),
        (0, 0.0, 100.9, 0, 0, 1001100, 0, 0), (0, 102.0, 102.1, 0, 0, 1003000, 0, 0)]
mt5.TICKS = np.array(rows, dtype=dt)
d = mt5bridge.handle({'id': 1, 'cmd': 'secbars', 'symbol': 'XAUUSDm', 'from': 1000, 'to': 1004})['data']
check('ticks → 1-second bars: open/high/low/close by time, tick count, widest spread; no bar for seconds without a Bid tick',
      d == {'t': [1000, 1003], 'o': [100.0, 102.0], 'h': [101.0, 102.0], 'l': [99.5, 102.0], 'c': [100.5, 102.0], 'n': [4, 1], 'sp': [0.3, 0.1]}, str(d))
mt5.TICKS = np.array([], dtype=dt)
r = mt5bridge.handle({'id': 2, 'cmd': 'secbars', 'symbol': 'XAUUSDm', 'from': 1000, 'to': 1004, 'retry': False})
check('no ticks → empty arrays, not an error', r['ok'] and r['data']['t'] == [], str(r)[:80])
r = mt5bridge.handle({'id': 3, 'cmd': 'secbars', 'symbol': 'NOPE', 'from': 1000, 'to': 1004})
check('unknown symbol → NOSYM (the Node side then suggests names)', not r['ok'] and r['error'].startswith('NOSYM'), r.get('error'))
print('\n%d/%d passed' % (sum(ok), len(ok))); sys.exit(0 if all(ok) else 1)
