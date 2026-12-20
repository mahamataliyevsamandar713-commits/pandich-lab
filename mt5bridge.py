"""Pandich Lab ↔ MetaTrader 5 bridge (read-only market data).

Protocol: one JSON object per line on stdin  -> one JSON object per line on stdout.
  {"id": 1, "cmd": "init"}                                   -> terminal/account info + UTC offset
  {"id": 2, "cmd": "symbols"}                                -> Market Watch symbols
  {"id": 3, "cmd": "rates", "symbol": "XAUUSD", "tf": "15m", "count": 1500}
  {"id": 4, "cmd": "info", "symbol": "XAUUSD"}
  {"id": 5, "cmd": "find", "terms": ["NAS", "NAS100", "USTEC"], "limit": 20}  -> all broker symbols matching (not only Market Watch)
  {"id": 6, "cmd": "account"}  -> {server, login, company, connected}: the account the terminal is on now
  {"id": 7, "cmd": "secbars", "symbol": "XAUUSD", "from": 1765000000, "to": 1765086400}
      -> 1-second Bid bars built from the terminal's ticks (seconds in the terminal clock): t, o, h, l, c, n (ticks), sp (max spread)
  Desk (DEMO accounts only — every trade command checks account_info().trade_mode == DEMO and refuses otherwise):
  {"id": 8, "cmd": "trade_info", "symbol": "XAUUSD"} -> lot size/step, tick value, stops/freeze level, filling, bid/ask + account mode
  {"id": 9, "cmd": "order", "symbol": "XAUUSD", "side": "buy", "volume": 0.1, "sl": 2400.0, "tp": 2450.0, "magic": 7123, "comment": "Desk", "deviation": 20}
  {"id": 10, "cmd": "positions", "magic": 7123}       -> open positions of this desk
  {"id": 11, "cmd": "close", "ticket": 123, "magic": 7123, "deviation": 20}
  {"id": 12, "cmd": "deals", "position": 123, "from": 1765000000}  -> deals of a position (its exit price, profit, commission, swap)
Times are returned exactly as MT5 gives them (trade-server time, seconds); the Node side
converts to UTC with the detected offset. Trade requests are sent only by the desk commands above and only on a DEMO account.
"""
import sys
import json
import math
import time
import re
from datetime import datetime, timezone

try:
    import MetaTrader5 as mt5
except Exception as e:  # package missing / wrong Python
    sys.stdout.write(json.dumps({"id": 0, "fatal": "import MetaTrader5 failed: %s" % e}) + "\n")
    sys.stdout.flush()
    sys.exit(2)

TF = {
    "1m": mt5.TIMEFRAME_M1, "3m": mt5.TIMEFRAME_M3, "5m": mt5.TIMEFRAME_M5, "15m": mt5.TIMEFRAME_M15,
    "30m": mt5.TIMEFRAME_M30, "1h": mt5.TIMEFRAME_H1, "2h": mt5.TIMEFRAME_H2, "4h": mt5.TIMEFRAME_H4,
    "1d": mt5.TIMEFRAME_D1, "1w": mt5.TIMEFRAME_W1, "1M": mt5.TIMEFRAME_MN1,
    "2m": mt5.TIMEFRAME_M2, "4m": mt5.TIMEFRAME_M4, "6m": mt5.TIMEFRAME_M6, "10m": mt5.TIMEFRAME_M10,
    "12m": mt5.TIMEFRAME_M12, "20m": mt5.TIMEFRAME_M20, "3h": mt5.TIMEFRAME_H3, "6h": mt5.TIMEFRAME_H6,
    "8h": mt5.TIMEFRAME_H8, "12h": mt5.TIMEFRAME_H12,
}
MAX_HOURS = 14 * 3600


def detect_offset():
    """Server-time minus UTC, rounded to 30 min, from fresh Market Watch ticks. None if it can't be trusted.
    A tick that is simply old (market closed) can still land near a half-hour step by chance, so at least two
    symbols must agree (or the only visible symbol must be fresh)."""
    now = time.time()
    votes, seen = {}, 0
    for s in mt5.symbols_get() or []:
        if not s.visible:
            continue
        t = mt5.symbol_info_tick(s.name)
        if t is None or not t.time:
            continue
        seen += 1
        diff = t.time - now
        off = int(round(diff / 1800.0) * 1800)
        if abs(off) <= MAX_HOURS and abs(diff - off) <= 120:
            votes[off] = votes.get(off, 0) + 1
    if not votes:
        return None
    off, n = max(votes.items(), key=lambda kv: kv[1])
    if n >= 2 or seen == 1:
        return off
    return None


def ok(i, data):
    return {"id": i, "ok": True, "data": data}


# ───────── desk: trading on a DEMO account only ─────────
DEMO = getattr(mt5, "ACCOUNT_TRADE_MODE_DEMO", 0)
RC_DONE = getattr(mt5, "TRADE_RETCODE_DONE", 10009)
RC_PARTIAL = getattr(mt5, "TRADE_RETCODE_DONE_PARTIAL", 10010)
RC_INVALID_FILL = getattr(mt5, "TRADE_RETCODE_INVALID_FILL", 10030)


def demo_guard():
    """None when the terminal is on a demo account, else the reason to refuse."""
    ai = mt5.account_info()
    if ai is None:
        return "NOACCOUNT no account info: %s" % (mt5.last_error(),)
    if ai.trade_mode != DEMO:
        return "NOTDEMO account %s on %s is not a demo account (trade_mode=%s): the desk trades demo accounts only" % (ai.login, ai.server, ai.trade_mode)
    return None


def account_view(ai):
    if ai is None:
        return None
    return {"mode": ai.trade_mode, "demo": ai.trade_mode == DEMO, "server": ai.server, "login": ai.login, "balance": ai.balance,
            "equity": ai.equity, "currency": ai.currency, "leverage": ai.leverage, "trade_allowed": bool(ai.trade_allowed)}


def fillings(s):
    """Filling types the symbol allows (SYMBOL_FILLING_FOK = 1, SYMBOL_FILLING_IOC = 2 bit flags), then RETURN."""
    fm = int(getattr(s, "filling_mode", 0) or 0)
    out = []
    if fm & 1:
        out.append(mt5.ORDER_FILLING_FOK)
    if fm & 2:
        out.append(mt5.ORDER_FILLING_IOC)
    out.append(mt5.ORDER_FILLING_RETURN)
    return out


def norm_volume(s, v):
    step = s.volume_step or 0.01
    v = int(float(v) / step + 1e-9) * step
    v = min(max(v, s.volume_min), s.volume_max or v)
    dec = max(0, -int(math.floor(math.log10(step) + 1e-9))) if step < 1 else 0
    return round(v, dec)


def send_deal(req, s):
    """order_send with the symbol's filling types in turn (a broker may refuse one with INVALID_FILL)."""
    last = None
    for f in fillings(s):
        req["type_filling"] = f
        r = mt5.order_send(req)
        if r is None:
            return None, "order_send returned None: %s" % (mt5.last_error(),)
        last = r
        if r.retcode != RC_INVALID_FILL:
            break
    return last, None


def result_view(r):
    return {"retcode": r.retcode, "done": r.retcode in (RC_DONE, RC_PARTIAL), "comment": r.comment, "deal": r.deal, "order": r.order,
            "price": r.price, "volume": r.volume, "bid": r.bid, "ask": r.ask, "retcode_external": getattr(r, "retcode_external", 0)}


def position_view(p):
    return {"ticket": p.ticket, "identifier": p.identifier, "symbol": p.symbol, "side": "buy" if p.type == mt5.POSITION_TYPE_BUY else "sell",
            "volume": p.volume, "price_open": p.price_open, "sl": p.sl, "tp": p.tp, "price_current": p.price_current,
            "profit": p.profit, "swap": p.swap, "time": p.time, "magic": p.magic, "comment": p.comment}


def handle_desk(i, req, cmd):
    if cmd == "trade_info":
        sym = req["symbol"]
        s = mt5.symbol_info(sym)
        if s is None:
            return err(i, "NOSYM %s" % sym)
        mt5.symbol_select(sym, True)
        t = mt5.symbol_info_tick(sym)
        return ok(i, {"name": s.name, "digits": s.digits, "point": s.point, "tick_size": s.trade_tick_size, "tick_value": s.trade_tick_value,
                      "contract": s.trade_contract_size, "vmin": s.volume_min, "vmax": s.volume_max, "vstep": s.volume_step,
                      "stops": s.trade_stops_level, "freeze": s.trade_freeze_level, "filling": s.filling_mode, "trade_mode": s.trade_mode,
                      "bid": t.bid if t else None, "ask": t.ask if t else None, "currency_profit": s.currency_profit,
                      "account": account_view(mt5.account_info())})
    if cmd == "positions":
        magic = int(req.get("magic") or 0)
        ps = mt5.positions_get() or []
        return ok(i, [position_view(p) for p in ps if not magic or p.magic == magic])
    if cmd == "deals":
        pos = int(req["position"])
        ds = mt5.history_deals_get(position=pos)
        if ds is None:
            return ok(i, [])
        return ok(i, [{"ticket": d.ticket, "time": d.time, "type": d.type, "entry": d.entry, "price": d.price, "volume": d.volume,
                       "profit": d.profit, "commission": d.commission, "swap": d.swap, "fee": getattr(d, "fee", 0.0),
                       "reason": d.reason, "magic": d.magic, "symbol": d.symbol, "comment": d.comment} for d in ds])
    # everything below sends trade requests: demo accounts only
    g = demo_guard()
    if g:
        return err(i, g)
    if cmd == "order":
        sym, side = req["symbol"], req["side"]
        s = mt5.symbol_info(sym)
        if s is None:
            return err(i, "NOSYM %s" % sym)
        if not mt5.symbol_select(sym, True):
            return err(i, "symbol_select(%s) failed: %s" % (sym, mt5.last_error()))
        t = mt5.symbol_info_tick(sym)
        if t is None or not t.bid or not t.ask:
            return err(i, "NOQUOTE no quote for %s" % sym)
        buy = side == "buy"
        price = t.ask if buy else t.bid
        vol = norm_volume(s, req["volume"])
        if vol <= 0 or vol < s.volume_min:
            return err(i, "BADVOL volume %s below the minimum %s" % (req["volume"], s.volume_min))
        d = s.digits
        sl = round(float(req["sl"]), d) if req.get("sl") else 0.0
        tp = round(float(req["tp"]), d) if req.get("tp") else 0.0
        mind = (s.trade_stops_level or 0) * s.point
        if sl and abs(price - sl) <= mind:
            return err(i, "STOPSLEVEL stop %s is closer than the broker's stops level (%s points) to %s" % (sl, s.trade_stops_level, price))
        if tp and abs(price - tp) <= mind:
            return err(i, "STOPSLEVEL target %s is closer than the broker's stops level (%s points) to %s" % (tp, s.trade_stops_level, price))
        rq = {"action": mt5.TRADE_ACTION_DEAL, "symbol": sym, "volume": vol, "type": mt5.ORDER_TYPE_BUY if buy else mt5.ORDER_TYPE_SELL,
              "price": price, "sl": sl, "tp": tp, "deviation": int(req.get("deviation", 20)), "magic": int(req.get("magic") or 0),
              "comment": str(req.get("comment") or "Desk")[:31], "type_time": mt5.ORDER_TIME_GTC}
        r, e = send_deal(rq, s)
        if e:
            return err(i, e)
        out = result_view(r)
        out["request_price"] = price
        if out["done"]:
            # the position that this deal opened (hedging: identifier = opening order; netting: the symbol's position)
            for p in mt5.positions_get(symbol=sym) or []:
                if p.magic == rq["magic"] and (p.identifier == r.order or p.ticket == r.order):
                    out["position"] = position_view(p)
                    break
            else:
                for p in mt5.positions_get(symbol=sym) or []:
                    if p.magic == rq["magic"]:
                        out["position"] = position_view(p)
                        break
        return ok(i, out)
    if cmd == "close":
        ticket, magic = int(req["ticket"]), int(req.get("magic") or 0)
        ps = mt5.positions_get(ticket=ticket)
        if not ps:
            return err(i, "NOPOS position %s is not open" % ticket)
        p = ps[0]
        if magic and p.magic != magic:
            return err(i, "FOREIGN position %s belongs to magic %s, not this desk (%s)" % (ticket, p.magic, magic))
        s = mt5.symbol_info(p.symbol)
        mt5.symbol_select(p.symbol, True)
        t = mt5.symbol_info_tick(p.symbol)
        if s is None or t is None:
            return err(i, "NOQUOTE no quote for %s" % p.symbol)
        buy_pos = p.type == mt5.POSITION_TYPE_BUY
        rq = {"action": mt5.TRADE_ACTION_DEAL, "symbol": p.symbol, "volume": p.volume, "type": mt5.ORDER_TYPE_SELL if buy_pos else mt5.ORDER_TYPE_BUY,
              "position": p.ticket, "price": t.bid if buy_pos else t.ask, "deviation": int(req.get("deviation", 20)), "magic": p.magic,
              "comment": str(req.get("comment") or "Desk close")[:31], "type_time": mt5.ORDER_TIME_GTC}
        r, e = send_deal(rq, s)
        if e:
            return err(i, e)
        return ok(i, result_view(r))
    return err(i, "unknown cmd %s" % cmd)


def err(i, msg):
    return {"id": i, "ok": False, "error": msg}


def handle(req):
    i = req.get("id")
    cmd = req.get("cmd")
    if cmd == "init":
        kw = {"path": req["path"]} if req.get("path") else {}
        if not mt5.initialize(**kw):
            return err(i, "mt5.initialize failed: %s (is the MT5 terminal running?)" % (mt5.last_error(),))
        ti = mt5.terminal_info()
        ai = mt5.account_info()
        return ok(i, {
            "terminal": ti.name if ti else None,
            "company": ti.company if ti else None,
            "connected": bool(ti.connected) if ti else False,
            "server": ai.server if ai else None,
            "login": ai.login if ai else None,
            "offset": detect_offset(),
            "version": list(mt5.version() or []),
        })
    if cmd == "offset":
        return ok(i, {"offset": detect_offset()})
    if cmd == "account":
        # which trading account the terminal is on right now (the user can switch accounts/brokers in MT5 at any time)
        ti = mt5.terminal_info()
        ai = mt5.account_info()
        return ok(i, {
            "server": ai.server if ai else None,
            "login": ai.login if ai else None,
            "company": ai.company if ai else None,
            "connected": bool(ti.connected) if ti else False,
        })
    if cmd == "symbols":
        out = []
        for s in mt5.symbols_get() or []:
            if s.visible:
                out.append({"name": s.name, "desc": s.description, "digits": s.digits, "path": s.path})
        return ok(i, out)
    if cmd == "find":
        # search the broker's whole symbol list by name and description; terms[0] is what the user typed, the rest are aliases
        terms = [re.sub(r"[^A-Z0-9]", "", str(t).upper()) for t in (req.get("terms") or [])]
        terms = [t for t in terms if t]
        lim = max(1, min(int(req.get("limit", 20)), 100))
        hits = []
        for s in (mt5.symbols_get() or []) if terms else []:
            n = re.sub(r"[^A-Z0-9]", "", s.name.upper())
            d = re.sub(r"[^A-Z0-9]", "", (s.description or "").upper())
            best = 0.0
            for k, t in enumerate(terms):
                w = 1.0 if k == 0 else 0.85
                if n == t: sc = 100
                elif n.startswith(t): sc = 80 - min(len(n) - len(t), 20)
                elif t in n: sc = 60 - min(len(n) - len(t), 20)
                elif len(t) >= 3 and t in d: sc = 35
                else: continue
                best = max(best, sc * w)
            if best > 0:
                hits.append((best, s))
        hits.sort(key=lambda x: (-x[0], not x[1].visible, x[1].name))
        return ok(i, [{"name": s.name, "desc": s.description, "path": s.path, "digits": s.digits,
                       "visible": bool(s.visible), "score": round(sc, 1)} for sc, s in hits[:lim]])
    if cmd == "ticks":
        # last bid/ask for several symbols at once (watchlist, price alerts); unknown names are skipped
        out = []
        for name in (req.get("symbols") or [])[:60]:
            if mt5.symbol_info(name) is None:
                continue
            mt5.symbol_select(name, True)
            t = mt5.symbol_info_tick(name)
            if t is not None and (t.bid or t.last):
                out.append({"name": name, "bid": t.bid, "ask": t.ask, "last": t.last, "time": t.time})
        return ok(i, out)
    if cmd == "info":
        s = mt5.symbol_info(req["symbol"])
        if s is None:
            return err(i, "unknown symbol %s: %s" % (req["symbol"], mt5.last_error()))
        return ok(i, {"name": s.name, "desc": s.description, "digits": s.digits, "point": s.point,
                      "tick_size": s.trade_tick_size, "base": s.currency_base, "profit": s.currency_profit})
    if cmd == "rates":
        sym, tf, count = req["symbol"], req["tf"], int(req.get("count", 1500))
        if tf not in TF:
            return err(i, "unsupported timeframe %s" % tf)
        if mt5.symbol_info(sym) is None:
            return err(i, "NOSYM %s" % sym)  # not on this broker's server at all — Node side suggests similar names
        if not mt5.symbol_select(sym, True):
            return err(i, "symbol_select(%s) failed: %s" % (sym, mt5.last_error()))
        r = mt5.copy_rates_from_pos(sym, TF[tf], 0, max(1, min(count, 50000)))
        if r is None or len(r) == 0:
            return err(i, "no rates for %s %s: %s" % (sym, tf, mt5.last_error()))
        return ok(i, {
            "t": r["time"].tolist(), "o": r["open"].tolist(), "h": r["high"].tolist(), "l": r["low"].tolist(),
            "c": r["close"].tolist(), "tv": r["tick_volume"].tolist(), "rv": r["real_volume"].tolist(),
            "sp": r["spread"].tolist(), "pt": mt5.symbol_info(sym).point,  # spread in points (Bid chart) → validation costs
            "maxbars": getattr(mt5.terminal_info(), "maxbars", 0),  # Tools → Options → Charts → Max bars in chart
        })
    if cmd == "range":  # bars between two times (seconds in the terminal's bar clock, i.e. UTC + server offset)
        sym, tf = req["symbol"], req["tf"]
        if tf not in TF:
            return err(i, "unsupported timeframe %s" % tf)
        if mt5.symbol_info(sym) is None:
            return err(i, "NOSYM %s" % sym)
        mt5.symbol_select(sym, True)
        f = datetime.fromtimestamp(int(req["from"]), tz=timezone.utc)
        t = datetime.fromtimestamp(int(req["to"]), tz=timezone.utc)
        r = mt5.copy_rates_range(sym, TF[tf], f, t)
        if r is None or len(r) == 0:
            return err(i, "no rates for %s %s in range: %s" % (sym, tf, mt5.last_error()))
        return ok(i, {
            "t": r["time"].tolist(), "o": r["open"].tolist(), "h": r["high"].tolist(), "l": r["low"].tolist(),
            "c": r["close"].tolist(), "tv": r["tick_volume"].tolist(), "rv": r["real_volume"].tolist(),
            "sp": r["spread"].tolist(), "pt": mt5.symbol_info(sym).point,
        })
    if cmd == "secbars":  # every tick between two times → 1-second Bid bars (charts on 1s…30s timeframes)
        sym = req["symbol"]
        if mt5.symbol_info(sym) is None:
            return err(i, "NOSYM %s" % sym)
        mt5.symbol_select(sym, True)
        f = datetime.fromtimestamp(int(req["from"]), tz=timezone.utc)
        t = datetime.fromtimestamp(int(req["to"]), tz=timezone.utc)
        r = None
        for k in range(3):  # the terminal may still be downloading tick history: an empty first answer is retried
            r = mt5.copy_ticks_range(sym, f, t, mt5.COPY_TICKS_ALL)
            if r is not None and len(r) > 0:
                break
            if not req.get("retry", True):
                break
            time.sleep(0.4)
        empty = {"t": [], "o": [], "h": [], "l": [], "c": [], "n": [], "sp": []}
        if r is None:
            return err(i, "no ticks for %s: %s" % (sym, mt5.last_error()))
        if len(r) == 0:
            return ok(i, empty)
        import numpy as np
        bid, ask, ms = r["bid"], r["ask"], r["time_msc"].astype(np.int64)
        m = bid > 0
        bid, ask, ms = bid[m], ask[m], ms[m]
        if len(bid) == 0:
            return ok(i, empty)
        order = np.argsort(ms, kind="stable")  # ticks come in time order; sort anyway so a bar never mixes seconds
        bid, ask, ms = bid[order], ask[order], ms[order]
        sec = ms // 1000
        idx = np.flatnonzero(np.r_[True, sec[1:] != sec[:-1]])
        last = np.r_[idx[1:] - 1, len(bid) - 1]
        d = mt5.symbol_info(sym).digits
        spread = np.where(ask > 0, ask - bid, 0.0)
        return ok(i, {
            "t": sec[idx].tolist(), "o": np.round(bid[idx], d).tolist(), "h": np.round(np.maximum.reduceat(bid, idx), d).tolist(),
            "l": np.round(np.minimum.reduceat(bid, idx), d).tolist(), "c": np.round(bid[last], d).tolist(),
            "n": np.diff(np.r_[idx, len(bid)]).tolist(), "sp": np.round(np.maximum.reduceat(spread, idx), d).tolist(),
        })
    if cmd in ("trade_info", "positions", "deals", "order", "close"):
        return handle_desk(i, req, cmd)
    return err(i, "unknown cmd %s" % cmd)


def main():
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        req = None
        try:
            req = json.loads(line)
            res = handle(req)
        except Exception as e:  # never die on a bad request
            res = err(req.get("id") if isinstance(req, dict) else None, "%s: %s" % (type(e).__name__, e))
        sys.stdout.write(json.dumps(res) + "\n")
        sys.stdout.flush()
    mt5.shutdown()


if __name__ == "__main__":
    main()
