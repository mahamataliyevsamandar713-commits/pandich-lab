#!/bin/bash
# Stand-in for Claude Code in an auto-search turn. Plain mode: tries a forbidden command, submits 4 EMA crosses (the 4th must be refused).
# Twin mode (task "twin check"): the same strategy under three names. VARIATIONS mode: checks the base file, sends a 12-set grid, a tiny-target/huge-stop variant and a 13-set grid (must be refused).
BRIEF=$(cat)
echo "ARGS: $*" >> "${FAKE_LOG:-/dev/null}"
N=$(echo "$BRIEF" | grep -o 'attempt [0-9]* of' | head -1 | grep -o '[0-9]*')
mk() { printf '//@version=6\nstrategy("%s", overlay = true, initial_capital = 10000, default_qty_type = strategy.percent_of_equity, default_qty_value = 10)\nf = input.int(%s, "Fast")\ns = input.int(%s, "Slow")\nif ta.crossover(ta.ema(close, f), ta.ema(close, s))\n    strategy.entry("L", strategy.long)\nif ta.crossunder(ta.ema(close, f), ta.ema(close, s))\n    strategy.close("L")\n' "$1" "$2" "$3" > "work/$4.pine"; }
tpsl() { printf '//@version=6\nstrategy("%s", overlay = true, initial_capital = 10000, default_qty_type = strategy.percent_of_equity, default_qty_value = 10)\ntp = input.float(%s, "TP ATR")\nsl = input.float(%s, "SL ATR")\na = ta.atr(14)\nif ta.crossover(ta.ema(close, 5), ta.ema(close, 20)) and strategy.position_size == 0\n    strategy.entry("L", strategy.long)\nif strategy.position_size > 0\n    strategy.exit("X", "L", limit = strategy.position_avg_price + tp * a, stop = strategy.position_avg_price - sl * a)\n' "$1" "$2" "$3" > "work/$4.pine"; }
if echo "$BRIEF" | grep -q 'MODE: VARIATIONS'; then
  BF=$(echo "$BRIEF" | grep -o 'work/base_[a-z0-9]*\.pine' | head -1)
  OUT=$( {
    echo "== base"; [ -f "$BF" ] && head -2 "$BF" | tail -1 || echo "NO BASE FILE $BF"
    tpsl "Base TPSL: grid" 1 1 "V$N"; echo "== grid"; node ql.mjs attempt "work/V$N.pine" "base signal, TP/SL in ATR" --grid '{"TP ATR":[0.5,1,1.5],"SL ATR":[0.5,1,1.5,2]}'
    tpsl "Base TPSL: tiny TP" 0.1 8 "W$N"; echo "== tiny"; node ql.mjs attempt "work/W$N.pine" "tiny target, huge stop"
    echo "== big"; node ql.mjs attempt "work/V$N.pine" "too many sets" --grid '{"TP ATR":[0.5,1,1.5,2,2.5,3,3.5],"SL ATR":[1,2]}'
  } 2>&1 )
elif echo "$BRIEF" | grep -q 'twin check'; then
  OUT=$( {
    for k in 0 1 2; do mk "Same cross: copy $((N + k))" 5 20 "T$((N + k))"; echo "== twin $k"; node ql.mjs attempt "work/T$((N + k)).pine" "EMA(5/20) cross under another name"; done
  } 2>&1 )
else
  OUT=$( {
    echo "== context"; node ql.mjs context --head 2
    for k in 0 1 2 3; do i=$((N + k)); mk "EMA cross: v$i" $((3 + i % 5)) $((12 + 2 * (i % 7))) "A$i"; echo "== attempt $i"; node ql.mjs attempt "work/A$i.pine" "EMA($((3 + i % 5))/$((12 + 2 * (i % 7)))) cross, exit on the opposite cross"; done
  } 2>&1 )
fi
echo "$OUT" >> "${FAKE_LOG:-/dev/null}"
python3 -c "import json,sys; print(json.dumps({'type':'assistant','message':{'content':[{'type':'text','text':'tried variations'}]}}))"
echo '{"type":"result","is_error":false,"result":"ok","num_turns":1,"total_cost_usd":0,"usage":{"input_tokens":1,"output_tokens":1}}'
