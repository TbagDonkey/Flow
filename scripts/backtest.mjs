/* Backtest of Terry's rule: the PATTERN sets target and stop, an RSI DIVERGENCE in the pullback is the entry, flow is logged.
   No div, no trade. Run by .github/workflows/backtest.yml, or: node scripts/backtest.mjs <out dir>
   Pattern and divergence code is read out of index.html (PTCORE and DVCORE), so it tests what the dashboard shows.
   PRIMARY rule, fixed before any result was seen: first 5m/15m/30m div, at least 4R, held to target or stop. */
import fs from 'node:fs';
import path from 'node:path';
const OUT = process.argv[2] || 'out', HTML = process.env.HTML || path.join(path.dirname(path.dirname(new URL(import.meta.url).pathname)), 'index.html');
const html = fs.readFileSync(HTML, 'utf8'), core = k => new Function('return ' + html.match(new RegExp(`/\\*${k}:BEGIN\\*/([\\s\\S]*?)/\\*${k}:END\\*/`))[1])();
const DVC = core('DVCORE'), PTC = core('PTCORE'), DAY = 864e5, MIN = 6e4, T0 = Date.now(), BUDGET = +(process.env.BUDGET_MIN || 150) * MIN;
const DAYS = +(process.env.DAYS || 730), END = Math.floor(T0 / DAY) * DAY, START = END - DAYS * DAY, SPLIT = START + DAYS * .6 * DAY;
const COINS = (process.env.COINS || html.match(/const WATCH='([^']+)'/)[1]).split(/[ ,]+/).filter(Boolean);
const TFS = ['4h', '12h', '1d'], LTF = ['5m', '15m', '30m'], LMS = { '5m': 5 * MIN, '15m': 15 * MIN, '30m': 30 * MIN };
const BUF = .003;            /* stop 0.3% beyond the pattern's stop level, as in pattern-scanner */
const COST = .0015;          /* fees and slippage, in and out, as a share of price */
const MINR = [0, 2, 3, 4];
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function J(u) { for (let i = 0; ; i++) { try { const r = await fetch(u, { signal: AbortSignal.timeout(20000) }); if (r.status === 429 || r.status === 418) { await sleep(20000 * (i + 1)); throw new Error('rate limit') } if (r.status === 400) return []; if (!r.ok) throw new Error('HTTP ' + r.status); return await r.json() } catch (e) { if (i >= 4) throw e; await sleep(1000 * (i + 1)) } } }
async function klines(s, iv, from) {
  const out = []; for (let t = from; t < END;) { const a = await J(`https://data-api.binance.vision/api/v3/klines?symbol=${s}&interval=${iv}&startTime=${t}&endTime=${END - 1}&limit=1000`); for (const k of a) out.push({ t: +k[0], o: +k[1], h: +k[2], l: +k[3], c: +k[4], v: +k[7], tb: +k[10] }); if (a.length < 1000) break; t = out[out.length - 1].t + 1; await sleep(30) }
  return out }
const at = (cs, t) => { let a = 0, b = cs.length; while (a < b) { const m = (a + b) >> 1; if (cs[m].t < t) a = m + 1; else b = m } return a };
/* every pattern that confirmed, found in overlapping 1000-candle windows because the engine only remembers so many */
function patterns(cs, tf) {
  const seen = new Set(), out = [], ms = PTC.TF[tf].ms;
  for (let a = 0; ; a += 600) { const c = cs.slice(a, a + 1000); if (c.length < 100) break;
    for (const p of PTC.engine(c).pats) { if (!p.bdir || !p.bx) continue; const e = Math.max(p.bx, p.born); if (a && e < 400) continue; const x = PTC.entryOf(c, p, tf); if (!x || x.t < START) continue; const id = x.n + x.t + x.d; if (seen.has(id)) continue; seen.add(id); x.width = (p.x1 - p.x0) * ms; x.life = x.max * ms; out.push(x) }
    if (a + 1000 >= cs.length) break }
  return out.sort((a, b) => a.t - b.t) }
/* walk candles from index i. The stop is checked before the target inside a candle. div = also leave on a close beyond the div's extreme */
function walk(cs, ms, i, d, en, stop, tgt, until, div) {
  const r = Math.abs(en - stop), c = COST * en / r;
  for (; i < cs.length; i++) { const k = cs[i];
    if (d > 0 ? k.l <= stop : k.h >= stop) return { res: 'stop', r: -(Math.max(r, d > 0 ? en - Math.min(k.o, stop) : Math.max(k.o, stop) - en) / r) - c, c, at: k.t + ms, i };
    if (d > 0 ? k.h >= tgt : k.l <= tgt) return { res: 'target', r: Math.abs(tgt - en) / r - c, c, at: k.t + ms, i };
    if (div != null && d * (k.c - div) < 0) return { res: 'divfail', r: d * (k.c - en) / r - c, c, at: k.t + ms, i };
    if (k.t + ms >= until) return { res: 'expired', r: d * (k.c - en) / r - c, c, at: k.t + ms, i } }
  return null }
/* the same trade (side, stop %, target %) on the same coin from 24 moments spread over the whole test: what luck and drift would have paid.
   Not moments near the pattern: price had to run against the trade to form it, so those would make any reversal entry look clever */
function chance(cs, ms, t, d, en, stop, tgt, life) { const sp = Math.abs(en - stop) / en, tp = Math.abs(tgt - en) / en, a = Math.max(START, cs[0].t), w = END - life - a; let s = 0, n = 0; if (w < 60 * DAY) return null;
  for (let j = 0; j < 24; j++) { const q = a + w * (j + (t / MIN % 97) / 97) / 24, i = at(cs, q); if (i >= cs.length) continue; const e = cs[i].o, o = walk(cs, ms, i, d, e, e * (1 - d * sp), e * (1 + d * tp), q + life); if (o) { s += o.r; n++ } } return n > 11 ? s / n : null }
const rows = [], cnt = {}, skipped = []; let nPat = 0;
function add(v, c, tf, x, ltf, t, en, stop, o, b, flow) { rows.push({ v, coin: c, tf, setup: x.n, grade: x.g, d: x.d, conf: x.t, ltf, t, en, stop, tgt: x.tgt, rr: Math.abs(x.tgt - en) / Math.abs(en - stop), res: o.res, r: o.r, cost: o.c, at: o.at, rnd: b, flow }) }
async function coin(c) {
  const s = c + 'USDT', HT = {}; for (const tf of TFS) HT[tf] = await klines(s, tf, START - 300 * PTC.TF[tf].ms);
  if (HT['4h'].length < 200) { skipped.push(c); return }
  const L = {}, TR = {}; for (const l of LTF) { L[l] = await klines(s, l, START - 5 * DAY); TR[l] = DVC.divScan(L[l], l, END).trig.map(g => Object.assign(g, { ltf: l })).sort((a, b) => a.tt - b.tt) }
  const F = L['5m'], FM = LMS['5m'];
  for (const tf of TFS) for (const x of patterns(HT[tf], tf)) {
    nPat++; const d = x.d, stop = x.stop * (1 - d * BUF), until = x.t + x.life, i0 = at(F, x.t); if (i0 >= F.length) continue;
    /* for comparison: straight in when the pattern confirms */
    const m = walk(F, FM, i0, d, x.en, stop, x.tgt, until); if (m) add('confirm', c, tf, x, '', x.t, x.en, stop, m, chance(F, FM, x.t, d, x.en, stop, x.tgt, x.life), null);
    /* the setup dies at the stop or target, or when the wait is longer than the pattern took to form */
    const wait = Math.min(until, x.t + Math.max(x.width, 20 * PTC.TF[tf].ms)), dead = walk(F, FM, i0, d, x.en, stop, x.tgt, wait), dt = dead ? dead.at : END, why = dead ? dead.res : 'open', side = d > 0 ? 'bull' : 'bear';
    for (const set of [...LTF, 'any']) { const G = (set === 'any' ? LTF.flatMap(l => TR[l]) : TR[set]).filter(g => g.side === side && g.tb >= x.t && g.tt < dt && d * (x.brk - g.pb) > 0 && d * (g.pb - stop) > 0 && d * (g.entry - stop) > 0).sort((a, b) => a.tt - b.tt);
      for (const mr of MINR) { const key = `${set}|${mr}`, ok = g => Math.abs(x.tgt - g.entry) / Math.abs(g.entry - stop) >= mr && d * (x.tgt - g.entry) > 0, g = G.find(ok), q = cnt[key] || (cnt[key] = { taken: 0, missTarget: 0, missStop: 0, missOther: 0 });
        if (!g) { q[why === 'target' ? 'missTarget' : why === 'stop' ? 'missStop' : 'missOther']++; continue } q.taken++;
        const go = (g, div) => walk(F, FM, at(F, g.tt), d, g.entry, stop, x.tgt, until, div ? g.pb : null), K = L[g.ltf]; let n = 0, v = 0; for (let i = g.ia + 1; i <= g.ib; i++) { n += 2 * K[i].tb - K[i].v; v += K[i].v }
        const fl = v > 0 ? d * n / v : null, o = go(g, false); if (o) add(`A|${key}`, c, tf, x, g.ltf, g.tt, g.entry, stop, o, chance(F, FM, g.tt, d, g.entry, stop, x.tgt, until - g.tt), fl);
        /* B: out when the div fails, one re-entry on a new div */
        let h = g; for (let k = 0; k < 2 && h; k++) { const o = go(h, true); if (!o) break; add(`B|${key}`, c, tf, x, h.ltf, h.tt, h.entry, stop, o, null, fl); if (o.res !== 'divfail') break; h = G.find(g => g.tb >= o.at && ok(g)) } } } }
  console.log(c, 'done', rows.length, ((Date.now() - T0) / MIN).toFixed(1) + 'm') }
let qi = 0; await Promise.all([0, 1].map(async () => { while (qi < COINS.length && Date.now() - T0 < BUDGET) { const c = COINS[qi++]; try { await coin(c) } catch (e) { skipped.push(c + ' (' + e.message + ')') } } })); for (; qi < COINS.length; qi++) skipped.push(COINS[qi] + ' (out of time)');

/* averages with a margin that treats each week as one event, because coins move together */
const stat = (R, f) => { const X = R.map(x => [Math.floor(x.t / (7 * DAY)), f(x)]).filter(x => x[1] != null); if (!X.length) return null; const a = X.reduce((s, x) => s + x[1], 0) / X.length, W = new Map(); for (const [w, y] of X) W.set(w, (W.get(w) || 0) + y - a); const G = W.size; return { a, e: G > 1 ? Math.sqrt([...W.values()].reduce((s, y) => s + y * y, 0) * G / (G - 1)) / X.length : NaN } };
const f2 = s => s ? `${s.a >= 0 ? '+' : ''}${s.a.toFixed(2)} ± ${(2 * s.e).toFixed(2)}` : '-', med = a => a.length ? a.slice().sort((p, q) => p - q)[a.length >> 1] : NaN;
const line = (n, R) => `| ${n} | ${R.length} | ${R.length ? Math.round(100 * R.filter(x => x.r > 0).length / R.length) : 0}% | ${R.length ? med(R.map(x => x.rr)).toFixed(1) : '-'} | ${f2(stat(R, x => x.r))} | ${f2(stat(R, x => x.rnd == null ? null : x.r - x.rnd))} | ${f2(stat(R, x => x.r - x.cost))} |`, head = t => `\n## ${t}\n\n| Group | Trades | Won | Reward:risk | Avg R | Better than chance | Avg R, double costs |\n|---|---|---|---|---|---|---|`;
const CORE = x => /Double|Triple|Head/.test(x.setup), V = (v, f = CORE) => rows.filter(x => x.v === v && f(x)), P = 'A|any|4', M = ['# Backtest: pattern target and stop, divergence entry', '', `${COINS.length - skipped.length} coins on Binance spot, ${DAYS} days, ${nPat} confirmed patterns on ${TFS.join(', ')}. Averages are ± 2 standard errors, after costs. A margin that crosses 0 is not proof of anything.`, '', `Skipped: ${skipped.join(', ') || 'none'}. Only coins that still trade are included, which flatters longs. Funding is not included.`];
const late = x => x.t >= SPLIT;
M.push(head('The rule (double and triple tops and bottoms, H&S)'), line('Straight in at confirmation', V('confirm')), line('Div entry, 4R or more: all', V(P)), line('First 60% of the period', V(P, x => CORE(x) && !late(x))), line('**Last 40%**', V(P, x => CORE(x) && late(x))));
{ const R = V(P, x => CORE(x) && late(x)), s = stat(R, x => x.r), by = {}; R.forEach(x => by[x.coin] = (by[x.coin] || 0) + x.r); const best = Object.entries(by).sort((a, b) => b[1] - a[1])[0], sum = f => R.filter(f).reduce((s, x) => s + x.r - x.cost, 0), T = [['100 trades or more', R.length >= 100], ['Average +0.2R or more', !!s && s.a >= .2], ['Profitable with costs doubled', R.length > 0 && sum(() => true) > 0], ['Profitable without the best coin' + (best ? ` (${best[0]})` : ''), R.length > 0 && R.filter(x => x.coin !== best[0]).reduce((s, x) => s + x.r, 0) > 0]]; M.push('\n## Pass mark, on the last 40%\n', ...T.map(t => `- ${t[1] ? 'PASS' : 'FAIL'}: ${t[0]}`), '', T.every(t => t[1]) ? '**Passes.** Next step: paper trading.' : '**Does not pass.** No paper trading on this version.') }
M.push(head('Minimum reward and div timeframe')); for (const l of ['any', ...LTF]) for (const r of MINR) M.push(line(`${l === 'any' ? 'Any div' : l + ' div'}, ${r || 'no'} minimum${r ? ' R' : ''}`, V(`A|${l}|${r}`)));
M.push(head('Leave when the div fails (version B)')); for (const r of MINR) M.push(line(`Any div, ${r || 'no'} minimum${r ? ' R' : ''}`, V(`B|any|${r}`)));
M.push('\n## What waiting for the div costs (all patterns)\n', '| Minimum | Entered | Missed: went to target | Avoided: went to stop | No entry, other |', '|---|---|---|---|---|', ...MINR.map(r => { const q = cnt['any|' + r] || {}; return `| ${r || 'none'} | ${q.taken || 0} | ${q.missTarget || 0} | ${q.missStop || 0} | ${q.missOther || 0} |` }));
M.push(head('By setup (any div, 4R or more)')); for (const n of PTC.TYPES) M.push(line(n, V(P, x => x.setup === n)));
M.push(head('By timeframe and side')); for (const tf of TFS) M.push(line(tf, V(P, x => CORE(x) && x.tf === tf))); M.push(line('Longs', V(P, x => CORE(x) && x.d > 0)), line('Shorts', V(P, x => CORE(x) && x.d < 0)));
M.push(head('Spot flow between the two div points')); M.push(line('With the trade', V(P, x => CORE(x) && x.flow > .03)), line('Flat', V(P, x => CORE(x) && x.flow != null && Math.abs(x.flow) <= .03)), line('Against the trade', V(P, x => CORE(x) && x.flow < -.03)));
fs.mkdirSync(OUT, { recursive: true }); fs.writeFileSync(path.join(OUT, 'RESULTS.md'), M.join('\n') + '\n');
const iso = t => new Date(t).toISOString().slice(0, 16) + 'Z', n4 = v => v == null ? '' : +v.toFixed(3);
fs.writeFileSync(path.join(OUT, 'trades.csv'), 'version,coin,timeframe,setup,grade,direction,confirmed,div_timeframe,entered,entry,stop,target,rr,result,r,cost_r,closed,random_r,spot_flow\n' + rows.filter(x => x.v === 'confirm' || /\|any\|/.test(x.v)).map(x => [x.v, x.coin, x.tf, x.setup, x.grade, x.d > 0 ? 'long' : 'short', iso(x.conf), x.ltf, iso(x.t), x.en, +x.stop.toPrecision(7), x.tgt, n4(x.rr), x.res, n4(x.r), n4(x.cost), iso(x.at), n4(x.rnd), n4(x.flow)].join(',')).join('\n') + '\n');
console.log(M.join('\n'));
