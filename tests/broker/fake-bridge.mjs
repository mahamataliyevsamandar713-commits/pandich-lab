// Stand-in for mt5bridge.py (same line protocol). The account comes from the JSON file in FAKE_MT5_STATE: {"account":"A"|"B"}.
// A: XAUUSDm (~2000) + EURUSDm, server time UTC+2. B: XAUUSD and XAUUSD_GB (~3000, both in Market Watch) + EURUSD, UTC+3.
import fs from 'node:fs'; import readline from 'node:readline';
const ACC = {
  A: { server: 'BrokerA-Demo', login: 11111111, off: 7200, syms: [['XAUUSDm', 'Gold', 2000, true], ['EURUSDm', 'Euro', 1.1, true]] },
  B: { server: 'BrokerB-Live', login: 22222222, off: 10800, syms: [['XAUUSD', 'Gold', 3000, true], ['XAUUSD_GB', 'Gold (GB session)', 3000.5, true], ['EURUSD', 'Euro', 1.2, true]] },
};
const acc = () => { try { return ACC[JSON.parse(fs.readFileSync(process.env.FAKE_MT5_STATE, 'utf8')).account] || ACC.A; } catch { return ACC.A; } };
const TF = { '1m': 60, '5m': 300, '15m': 900, '1h': 3600, '4h': 14400, '1d': 86400 };
const norm = x => String(x).toUpperCase().replace(/[^A-Z0-9]/g, '');
const POS = { open: [], closed: [], seq: 1 }; // desk positions on the fake demo account
function handle(q) {
  const a = acc(), ok = data => ({ id: q.id, ok: true, data }), err = e => ({ id: q.id, ok: false, error: e });
  switch (q.cmd) {
    case 'init': return ok({ terminal: 'Fake MT5', company: 'MetaQuotes Ltd.', connected: true, server: a.server, login: a.login, offset: a.off, version: [5, 0, 1] });
    case 'account': return ok({ server: a.server, login: a.login, company: a.server.split('-')[0], connected: true });
    case 'offset': return ok({ offset: a.off });
    case 'symbols': return ok(a.syms.filter(s => s[3]).map(([name, desc]) => ({ name, desc, digits: 2, path: 'Fake\\' + name })));
    case 'find': {
      const t = (q.terms || []).map(norm).filter(Boolean);
      return ok(a.syms.filter(([n, d]) => t.some(x => norm(n).includes(x) || norm(d).includes(x))).map(([name, desc, , visible]) => ({ name, desc, digits: 2, path: '', visible, score: 80 })));
    }
    case 'rates': {
      const s = a.syms.find(x => x[0] === q.symbol); if (!s) return err('NOSYM ' + q.symbol);
      const step = TF[q.tf] || 900, n = Math.min(q.count || 500, 3000), now = Math.floor(Date.now() / 1000 / step) * step;
      const r = { t: [], o: [], h: [], l: [], c: [], rv: [], tv: [], sp: [], pt: 0.01, maxbars: 100000 };
      let p = s[2];
      for (let i = n - 1; i >= 0; i--) { const t = now - i * step, d = Math.sin(t / 7919) * s[2] * 0.002; const o = p, c = s[2] + d; r.t.push(t + a.off); r.o.push(o); r.c.push(c); r.h.push(Math.max(o, c) + s[2] * 0.0005); r.l.push(Math.min(o, c) - s[2] * 0.0005); r.rv.push(0); r.tv.push(100); r.sp.push(20); p = c; }
      return ok(r);
    }
    case 'info': { const s = a.syms.find(x => x[0] === q.symbol); return s ? ok({ name: s[0], digits: 2, point: 0.01, spread: 20 }) : err('NOSYM ' + q.symbol); }
    case 'ticks': return ok((q.symbols || []).map(n => a.syms.find(x => x[0] === n)).filter(Boolean).map(s => ({ name: s[0], bid: s[2], ask: s[2] + 0.2, last: 0, time: Math.floor(Date.now() / 1000) + a.off })));
    case 'secbars': { // 1-second Bid bars; tick history starts FAKE_TICK_DAYS days back; no ticks in seconds where t % 7 = 3
      const s = a.syms.find(x => x[0] === q.symbol); if (!s) return err('NOSYM ' + q.symbol);
      if (process.env.FAKE_LOG) fs.appendFileSync(process.env.FAKE_LOG, `secbars ${q.from} ${q.to}\n`);
      const now = Math.floor(Date.now() / 1000) + a.off, start = now - Number(process.env.FAKE_TICK_DAYS || 10) * 86400;
      const r = { t: [], o: [], h: [], l: [], c: [], n: [], sp: [] };
      for (let t = Math.max(q.from, start); t < Math.min(q.to, now + 1); t++) {
        if (t % 7 === 3) continue;
        const p = s[2] + Math.sin(t / 97) * s[2] * 0.001, o = p - 0.05 * Math.cos(t);
        r.t.push(t); r.o.push(+o.toFixed(2)); r.c.push(+p.toFixed(2)); r.h.push(+(Math.max(o, p) + 0.1).toFixed(2)); r.l.push(+(Math.min(o, p) - 0.1).toFixed(2)); r.n.push(1 + (t % 4)); r.sp.push(0.2 + (t % 3) / 10);
      }
      return ok(r);
    }
    // desk commands: account A is a demo account, B a real one (the bridge refuses trade requests there)
    case 'trade_info': {
      const s = a.syms.find(x => x[0] === q.symbol); if (!s) return err('NOSYM ' + q.symbol);
      const demo = a.server.endsWith('-Demo'), eq = 10000 + POS.closed.reduce((v, p) => v + p.profit, 0);
      return ok({ name: s[0], digits: 2, point: 0.01, tick_size: 0.01, tick_value: 1, contract: 100, vmin: 0.01, vmax: 50, vstep: 0.01, stops: 10, freeze: 0, filling: 2, trade_mode: 4, bid: s[2], ask: s[2] + 0.2,
        currency_profit: 'USD', account: { mode: demo ? 0 : 2, demo, server: a.server, login: a.login, balance: eq, equity: eq, currency: 'USD', leverage: 100, trade_allowed: true } });
    }
    case 'order': {
      if (!a.server.endsWith('-Demo')) return err(`NOTDEMO account ${a.login} on ${a.server} is not a demo account (trade_mode=2): the desk trades demo accounts only`);
      const s = a.syms.find(x => x[0] === q.symbol); if (!s) return err('NOSYM ' + q.symbol);
      const price = q.side === 'buy' ? s[2] + 0.2 : s[2], ticket = 9000 + POS.seq++;
      const pos = { ticket, identifier: ticket, symbol: q.symbol, side: q.side, volume: Math.floor(q.volume * 100 + 1e-9) / 100, price_open: price, sl: q.sl || 0, tp: q.tp || 0, price_current: price, profit: 0, swap: 0, time: Math.floor(Date.now() / 1000) + a.off, magic: q.magic, comment: q.comment };
      POS.open.push(pos); if (process.env.FAKE_LOG) fs.appendFileSync(process.env.FAKE_LOG, `order ${JSON.stringify(q)}\n`);
      return ok({ retcode: 10009, done: true, comment: 'Request executed', deal: ticket + 100000, order: ticket, price, volume: pos.volume, bid: s[2], ask: s[2] + 0.2, request_price: price, position: pos });
    }
    case 'positions': return ok(POS.open.filter(p => !q.magic || p.magic === q.magic));
    case 'close': {
      if (!a.server.endsWith('-Demo')) return err('NOTDEMO refused');
      const i = POS.open.findIndex(p => p.ticket === q.ticket); if (i < 0) return err('NOPOS position ' + q.ticket + ' is not open');
      if (q.magic && POS.open[i].magic !== q.magic) return err('FOREIGN position');
      const p = POS.open.splice(i, 1)[0], s = a.syms.find(x => x[0] === p.symbol), px = p.side === 'buy' ? s[2] : s[2] + 0.2;
      p.exit = px; p.profit = +((px - p.price_open) * (p.side === 'buy' ? 1 : -1) * p.volume * 100).toFixed(2); p.xt = Math.floor(Date.now() / 1000) + a.off; POS.closed.push(p);
      return ok({ retcode: 10009, done: true, comment: 'Request executed', deal: p.ticket + 200000, order: p.ticket + 300000, price: px, volume: p.volume, bid: s[2], ask: s[2] + 0.2 });
    }
    case 'deals': {
      const p = POS.closed.find(x => x.ticket === q.position); if (!p) return ok([]);
      return ok([{ ticket: p.ticket + 100000, time: p.time, type: 0, entry: 0, price: p.price_open, volume: p.volume, profit: 0, commission: -0.7, swap: 0, fee: 0, reason: 3, magic: p.magic, symbol: p.symbol, comment: '' },
        { ticket: p.ticket + 200000, time: p.xt, type: 1, entry: 1, price: p.exit, volume: p.volume, profit: p.profit, commission: -0.7, swap: 0, fee: 0, reason: 3, magic: p.magic, symbol: p.symbol, comment: '' }]);
    }
    default: return err('unknown ' + q.cmd);
  }
}
readline.createInterface({ input: process.stdin }).on('line', l => { let q; try { q = JSON.parse(l); } catch { return; } process.stdout.write(JSON.stringify(handle(q)) + '\n'); });
