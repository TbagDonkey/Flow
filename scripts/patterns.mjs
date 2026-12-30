/* Chart pattern scanner for the Patterns tab, run by .github/workflows/patterns.yml every 15 minutes (GitHub often runs it less).
   Usage: node scripts/patterns.mjs <dir>. <dir> is a checkout of the `patterns` branch:
     patterns.json       every coin's live patterns, flow behind the breaks, open trades, statistics and the latest log entries
     log/YYYY-MM.csv     one row per finished pattern, by the month it confirmed. Nothing is ever deleted
     flow/YYYY-MM.csv    one row per finished pattern whose flow was re-read after it confirmed: when each flow colour fired and what came next
     watch.json          the flow colours of open trades, with every reading so far
   It scans the watchlist and the Top 500 coins with $5M+ volume on 2h to 1w. The first time it sees a chart it replays the past 1000
   candles through the same engine, so the log starts with history. Discord gets every watchlist pattern event of the types in PTC.ON (forming, early neckline warning, break,
   confirmed, fakeout, half target, target, stop): posted from here if the repo has a DISCORD_PATTERNS_WEBHOOK (or DISCORD_WEBHOOK) secret, otherwise left in `outbox` in
   patterns.json, which the pattern-scanner repo posts with the webhooks it already has (flow_relay.py there).
   The pattern code is read straight out of index.html (the PTCORE and DVCORE blocks), so page and scanner agree. */
import fs from 'node:fs';
import path from 'node:path';

const OUT = process.argv[2] || 'out', T0 = Date.now(), MIN = 6e4, DAY = 864e5, BUDGET = +(process.env.BUDGET_MIN || 9) * MIN;
const ROOT = path.dirname(path.dirname(new URL(import.meta.url).pathname)), html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const core = k => new Function('return ' + html.match(new RegExp(`/\\*${k}:BEGIN\\*/([\\s\\S]*?)/\\*${k}:END\\*/`))[1])();
const DVC = core('DVCORE'), PTC = core('PTCORE'), words = re => (html.match(re) || [, ''])[1].split(' ').filter(Boolean);
const WATCH = words(/const WATCH='([^']+)'/), WS = new Set(WATCH), SKIP = new Set(words(/const SC_SKIP=new Set\('([^']+)'/));
const SRC = {}, sleep = ms => new Promise(r => setTimeout(r, ms)), LOGD = path.join(OUT, 'log');
fs.mkdirSync(LOGD, { recursive: true });
/* no state file = first run. A damaged one stops the run, so it can never be saved over */
const SF = path.join(OUT, 'patterns.json'), old = fs.existsSync(SF) ? JSON.parse(fs.readFileSync(SF, 'utf8')) : {};

const hostOf = u => { try { return new URL(u).host } catch (e) { return '?' } }, dead = new Map();
async function J(url, opt) {
  const h = hostOf(url); if ((dead.get(h) || 0) >= 6) throw new Error('host failing');
  for (let i = 0; ; i++) {
    const c = new AbortController(), to = setTimeout(() => c.abort(), 15000);
    try {
      const r = await fetch(url, Object.assign({ headers: { 'User-Agent': 'flow-patterns' } }, opt, { signal: c.signal }));
      if (r.status === 429 && i < 2) { await sleep(5000 * (i + 1)); continue }
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const j = await r.json(); SRC[h] = 'ok'; dead.set(h, 0); return j;
    } catch (e) {
      if (i < 1 && e.name === 'AbortError') continue;
      if (SRC[h] !== 'ok') SRC[h] = e.name === 'AbortError' ? 'timed out' : String(e.message).slice(0, 50);
      if (/HTTP 40[13]|HTTP 451/.test(e.message)) dead.set(h, 9); else if (!/HTTP 400/.test(e.message)) dead.set(h, (dead.get(h) || 0) + 1);
      throw e;
    } finally { clearTimeout(to) }
  }
}
async function pool(items, n, fn) { let i = 0; await Promise.all(Array.from({ length: n }, async () => { while (i < items.length && Date.now() - T0 < BUDGET) { const x = items[i++]; try { await fn(x) } catch (e) { } await sleep(40) } })) }
const HO = { bn: 'https://api.binance.com' };
try { await J(HO.bn + '/api/v3/ping') } catch (e) { HO.bn = 'https://data-api.binance.vision' }

/* venues, coins, prices */
const UNI = {}; await Promise.all(['bn', 'bnp', 'hl', 'okx', 'by'].map(v => DVC.loadUni(J, HO, v).then(m => { if (m.size) UNI[v] = m }, () => { })));
const sym = (v, c) => { const x = UNI[v] && UNI[v].get(c); return x && x.s };
const prim = c => { for (const v of ['bn', 'bnp', 'hl', 'okx', 'by']) { const x = UNI[v] && UNI[v].get(c); if (x) return { v, s: x.s, m: x.m } } return null };
let top = old.top && T0 - old.top.t < 60 * MIN ? old.top : null;
if (!top) try {
  const H = process.env.CG_KEY ? { headers: { 'x-cg-demo-api-key': process.env.CG_KEY, 'User-Agent': 'flow-patterns' } } : undefined, a = [], seen = new Set();
  for (const p of [1, 2]) try { a.push(...await J(`https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=250&page=${p}`, H)) } catch (e) { if (p === 1) throw e }
  const l = []; for (const x of a) { const s = String(x.symbol || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 14); if (!s || seen.has(s)) continue; seen.add(s); if (SKIP.has(s) || /wrapped|staked|bridged|restak|tokeni[sz]ed|xstock/i.test(x.name || '') || (/USD|EUR/.test(s) && x.current_price > .95 && x.current_price < 1.05)) continue; if (x.total_volume >= 5e6) l.push(s) }
  top = { t: T0, l };
} catch (e) { top = old.top || { t: 0, l: [] } }
const coins = [...new Set(WATCH.concat(top.l))].filter(prim);
const PX = new Map();
try { const m = new Map((await J(HO.bn + '/api/v3/ticker/price')).map(x => [x.symbol, +x.price])); for (const c of coins) { const p = prim(c); if (p.v === 'bn' && m.get(p.s)) PX.set(c, m.get(p.s)) } } catch (e) { }
try { const m = await J('https://api.hyperliquid.xyz/info', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"type":"allMids"}' }); for (const c of coins) { const p = prim(c); if (p.v === 'hl' && +m[p.s]) PX.set(c, +m[p.s] / (p.m || 1)) } } catch (e) { }
try { const m = new Map(((await J('https://www.okx.com/api/v5/market/tickers?instType=SWAP')).data || []).map(x => [x.instId, +x.last])); for (const c of coins) { const p = prim(c); if (p.v === 'okx' && m.get(p.s)) PX.set(c, m.get(p.s)) } } catch (e) { }

/* the log: finished rows live in the CSVs, unfinished ones (or ones waiting to see what price does after the target) in patterns.json */
/* new pattern rules: the finished results move to log/rules-N, every chart is replayed under the new rules, and trades still open from the
   old rules are followed to their end but kept out of the statistics */
const RV = old.rv || (old.c ? 1 : PTC.RULES), LOGO = path.join(LOGD, 'rules-' + (PTC.RULES - 1));
if (RV !== PTC.RULES) { fs.mkdirSync(LOGO, { recursive: true }); for (const f of fs.readdirSync(LOGD)) if (/^\d{4}-\d\d\.csv$/.test(f)) fs.renameSync(path.join(LOGD, f), path.join(LOGO, f)); old.hist = {}; old.forms = {}; old.breaks = []; old.open = (old.open || []).filter(x => x.src === 'l').map(x => Object.assign(x, { ov: 1 })) }
const iso = t => new Date(t).toISOString().slice(0, 16) + 'Z', num = v => v === '' || v == null ? null : +v;
const COLS = [['coin', x => x.c], ['timeframe', x => x.tf], ['setup', x => x.n], ['grade', x => x.g], ['direction', x => x.d > 0 ? 'long' : 'short'], ['started', x => iso(x.t0)], ['confirmed', x => iso(x.t)], ['entry', x => x.en], ['break_level', x => x.brk], ['stop', x => x.stop], ['half_target', x => x.half], ['full_target', x => x.tgt], ['rr_offered', x => x.rr],
  ['result', x => x.res], ['result_time', x => iso(x.at)], ['result_r', x => +x.r.toFixed(3)], ['best_r', x => +(x.mfe || 0).toFixed(2)], ['half_hit', x => x.hf ? 1 : 0], ['way_to_target', x => +(x.rch || 0).toFixed(2)], ['after_target', x => ({ rev: 'reversed', run: 'carried on', flat: 'stalled' })[x.rv] || ''], ['random_r', x => x.b], ['spot_flow', x => x.sp], ['volume_x', x => x.vm], ['flow_reading', x => x.fv], ['links', x => x.lk], ['source', x => x.src === 'l' ? 'live' : 'history']];
const HEAD = COLS.map(c => c[0]).join(','), idOf = x => [x.c, x.tf, x.n, x.t].join('|'), monthOf = x => iso(x.t).slice(0, 7);
function parse(line) {
  const v = line.split(','), o = {}; COLS.forEach((c, i) => { o[c[0]] = v[i] });
  return { c: o.coin, tf: o.timeframe, n: o.setup, g: o.grade, d: o.direction === 'long' ? 1 : -1, t0: Date.parse(o.started), t: Date.parse(o.confirmed), en: +o.entry, brk: +o.break_level, stop: +o.stop, half: +o.half_target, tgt: +o.full_target, rr: +o.rr_offered, res: o.result, at: Date.parse(o.result_time), r: +o.result_r, mfe: +o.best_r, hf: o.half_hit === '1', rch: +o.way_to_target, rv: ({ reversed: 'rev', 'carried on': 'run', stalled: 'flat' })[o.after_target] || null, b: num(o.random_r), sp: num(o.spot_flow), vm: num(o.volume_x), fv: o.flow_reading || null, lk: o.links || null, src: o.source === 'live' ? 'l' : 'h' };
}
const DONE = [], ids = new Set(), dirty = new Map();
for (const f of fs.readdirSync(LOGD).filter(f => /^\d{4}-\d\d\.csv$/.test(f)).sort()) for (const l of fs.readFileSync(path.join(LOGD, f), 'utf8').split('\n').slice(1)) if (l) { const x = parse(l); DONE.push(x); ids.add(idOf(x)) }
let OPEN = old.open || []; OPEN.forEach(x => ids.add(idOf(x)));
const settled = x => x.res !== 'open' && (x.res !== 'target' || x.rv);
const put = x => { const id = idOf(x); if (ids.has(id)) { const y = OPEN.find(o => o.ov && idOf(o) === id); if (y) delete y.ov; return false } ids.add(id); OPEN.push(x); return true };

/* charts with a new closed candle */
const C = {}, hist = old.hist || {}, seen = old.seen || {}, FS = old.forms || {}, BR = old.breaks || [], SENT = old.sent || {}, FL = old.fl || {}, msgs = [], fresh = [];
for (const c of coins) if (old.c && old.c[c]) C[c] = old.c[c];
const jobs = []; for (const c of coins) for (const tf of PTC.TFS) { const e = C[c] && C[c].tf[tf]; if (!e || T0 >= e.ce + PTC.TF[tf].ms + 5000 || !hist[c + '|' + tf] || e.p.some(q => q.st && q.x == null)) jobs.push([c, tf]) }
jobs.sort((a, b) => WS.has(b[0]) - WS.has(a[0]));
const form = n => FS[n] || (FS[n] = { seen: 0, conf: 0, gone: 0 }), tfT = t => t === '1d' ? '1D' : t === '1w' ? '1W' : t;
let nCh = 0, nHist = 0;
await pool(jobs, 6, async ([c, tf]) => {
  const p = prim(c), k = c + '|' + tf, first = !hist[k], cs = await DVC.candles(J, HO, p.v, p.s, tf, null, first ? 1000 : 500, p.m); if (!cs.length) return;
  const now = Date.now(), s = PTC.scan(cs.slice(-500), tf, now), E = C[c] || (C[c] = { tf: {} }), o = E.tf[tf]; nCh++;
  for (const q of s.p) {
    const was = o && o.p.find(x => x.id === q.id); if (!was) { if (o && !first && !q.st) { form(q.n).seen++; if (q.nr) say(c, tf, q, 'FORMING', 0) } continue }
    if (!q.st && q.nr && was.nr === 0) say(c, tf, q, 'FORMING', 0); /* it has come within reach of its level */
    if (!q.st && was.pk) q.pk = was.pk;
    if (!was.st && q.st) form(q.n).conf++;
    if (was.br && o.ce !== s.ce) { const b = BR.find(x => x.id === c + '|' + q.id && x.out === 'open'); if (b) b.out = q.st && q.d === was.br.d ? 'conf' : 'fake'; if (!q.st) { q.fk = was.br; say(c, tf, q, 'FAKEOUT', was.br.d) } } else if (was.fk) q.fk = was.fk;
  }
  if (o && !first) for (const q of o.p) if (!q.st && !s.p.some(x => x.id === q.id)) { form(q.n).gone++; const b = BR.find(x => x.id === c + '|' + q.id && x.out === 'open'); if (b) b.out = 'gone' }
  /* results of open trades on this chart, then new entries: history the first time, after that only patterns that confirmed since the last look */
  for (const x of OPEN) if (x.c === c && x.tf === tf) { const n = now; if (x.res === 'open') { const hf = x.hf; Object.assign(x, PTC.outcome(cs, x, tf, n)); if (x.res === 'target') hit(x, 'TARGET HIT'); else if (x.res === 'stop') hit(x, x.hf ? 'STOPPED after half target' : 'STOPPED'); else if (x.res === 'open' && x.hf && !hf) hit(x, 'HALF TARGET') } if (x.res !== 'open' && x.b == null) x.b = PTC.chance(cs, x, tf, n); if (x.res === 'target' && !x.rv) x.rv = PTC.after(cs, x, tf, n) }
  if (first) { for (const x of PTC.history(cs, tf, now)) { x.c = c; x.src = 'h'; if (put(x)) nHist++ } hist[k] = 1 }
  else for (const q of s.p) if (q.e && q.e.t > (seen[k] || 0)) { const x = Object.assign({}, q.e, { c, src: 'l', res: 'open' }); if (now - q.bt > 1.5 * PTC.TF[tf].ms) x.quiet = 1; /* the shape was only complete after the break: on the page and in the log, but too late to alert */ if (put(x)) { fresh.push({ c, tf, q, x }); if (!x.quiet) say(c, tf, q, 'CONFIRMED', q.d) } }
  for (const q of s.p) delete q.e;
  seen[k] = s.ce; E.tf[tf] = s;
});

/* has a lower timeframe closed past a level whose own candle is still open? */
const near = []; for (const c in C) for (const tf of PTC.TFS) { const e = C[c].tf[tf]; if (!e || T0 > e.ce + PTC.TF[tf].ms + 5000) continue; for (const p of e.p) { const s = PTC.stand(p, PX.get(c) || e.px); if (!p.st && s && !s.dead && s.gap <= .001 && !(p.br && p.br.t > e.ce)) near.push([c, tf, e, p]) } }
await pool(near, 5, async ([c, tf, e, p]) => {
  const v = prim(c), cs = await DVC.candles(J, HO, v.v, v.s, PTC.TF[tf].lo, null, 40, v.m), R = PTC.lowState(p, tf, e.ce, cs, Date.now()); if (!R.brk) return;
  p.br = R.brk; BR.push({ id: c + '|' + p.id, c, tf, n: p.n, d: R.brk.d, t: R.brk.t, px: R.brk.c, out: 'open' }); fresh.push({ c, tf, q: p, d: R.brk.d, from: e.ce }); say(c, tf, p, 'BREAK', R.brk.d);
});

/* early warning: the first poke through the neckline of a forming head and shoulders, wicks included. Once per pattern, only for a poke
   since the last run (3 hours at most), and not when the lower timeframe has closed past the level: that is a BREAK */
const pokes = []; for (const c in C) for (const tf of PTC.TFS) { const e = C[c].tf[tf]; if (!e || T0 > e.ce + PTC.TF[tf].ms + 5000) continue; for (const p of e.p) if (!p.st && p.nr && !p.pk && PTC.early(p.n)) pokes.push([c, tf, e, p]) }
await pool(pokes, 5, async ([c, tf, e, p]) => {
  const v = prim(c), cs = await DVC.candles(J, HO, v.v, v.s, '15m', null, 100, v.m), now = Date.now(), k = PTC.poke(p, tf, e.ce, cs, now); if (!k) return;
  p.pk = k; if (k.closed || p.fk || (p.br && p.br.t > e.ce) || k.t < Math.max(old.t || T0, now - 3 * 60 * MIN)) return;
  p.pk.px = cs[cs.length - 1].c; say(c, tf, p, 'EARLY', k.d);
});

/* patterns on a coin's other timeframes that matter to a new one, and the flow behind it (shown types and the watchlist first, 60 a run) */
for (const f of fresh) { const L = PTC.TFS.flatMap(tf => ((C[f.c].tf[tf] || {}).p || []).filter(p => p === f.q || (PTC.isOn(p.n) && (!p.st || PTC.alive(p, PX.get(f.c))))).map(p => ({ tf, p }))), me = L.find(x => x.p === f.q); if (me) { const n = PTC.links(me, L)[0]; if (n && f.x) f.x.lk = n.k } }
fresh.sort((a, b) => PTC.isOn(b.q.n) - PTC.isOn(a.q.n) || WS.has(b.c) - WS.has(a.c));
await pool(fresh.slice(0, 60), 3, async f => {
  const o = await PTC.flow(J, HO, { bn: sym('bn', f.c), bnp: sym('bnp', f.c), okx: sym('okx', f.c), hl: sym('hl', f.c) }, f.tf, f.d || f.q.d, f.from || f.q.bt - PTC.TF[f.tf].ms);
  f.flow = o; FL[f.c + '|' + f.q.id] = { verdict: o.verdict, c: o.c.map(x => ({ k: x.k, v: x.v, t: x.t })), src: o.src, t: o.t }; if (f.x) f.x.fv = o.verdict;
});
const alive = new Set(); for (const c in C) for (const tf in C[c].tf) for (const p of C[c].tf[tf].p) alive.add(c + '|' + p.id);
for (const k in FL) if (!alive.has(k)) delete FL[k];

/* flow colours: re-read spot, perps and open interest on every open trade that confirmed recently enough to follow from its first candle.
   The rules are PTC.flowStep in index.html. Coins without Binance spot have no real taker flow here and are left out */
const WF = path.join(OUT, 'watch.json'), FLD = path.join(OUT, 'flow'), W = fs.existsSync(WF) ? JSON.parse(fs.readFileSync(WF, 'utf8')) : {}, KS = ['g', 'y', 'o', 'r', 'b'], fired = [], TW = Date.now(), WB = 4 * MIN;
fs.mkdirSync(FLD, { recursive: true });
const loOf = x => PTC.LOMS[PTC.TF[x.tf].lo], OKP = { '30m': '30m', '1h': '1H', '2h': '2H', '4h': '4H', '1d': '1Dutc' }, grp = new Map();
for (const x of OPEN) { const id = idOf(x); if (x.src !== 'l' || x.wd || !sym('bn', x.c)) continue; if (!W[id]) { if (T0 - x.t > 90 * loOf(x)) continue; W[id] = { T: x.t, tr: [] } } const w = W[id]; if (!w.end && T0 >= w.T + loOf(x) + 60000) { const k = x.c + '|' + PTC.TF[x.tf].lo; (grp.get(k) || grp.set(k, []).get(k)).push([x, w, id]) } }
const rubik = async (what, s, lo) => ((await J(`https://www.okx.com/api/v5/rubik/stat/${what}?instId=${s}&period=${OKP[lo]}&limit=100${what.startsWith('taker') ? '&unit=2' : ''}`)) || {}).data || [];
let nRead = 0;
await pool([...grp].sort((a, b) => WS.has(b[1][0][0].c) - WS.has(a[1][0][0].c)), 4, async ([k, L]) => {
  if (Date.now() - TW > WB) return; const [c, lo] = k.split('|'), lm = PTC.LOMS[lo], from = Math.min(...L.map(l => l[1].T)), okx = sym('okx', c);
  const cs = await DVC.candles(J, HO, 'bn', sym('bn', c), lo, from, null, 1), P = new Map(), O = [];
  if (okx) { try { for (const q of await rubik('taker-volume-contract', okx, lo)) if (+q[1] > 0 && +q[2] > 0) P.set(+q[0], [+q[2] - +q[1], +q[2] + +q[1]]) /* one side at zero = a gap in OKX's data */ } catch (e) { } try { for (const q of await rubik('contracts/open-interest-history', okx, lo)) if (+q[1] > 0) O.push([+q[0], +q[1]]); O.sort((a, b) => a[0] - b[0]); const md = O.map(z => z[1]).sort((a, b) => a - b)[O.length >> 1]; for (let i = O.length; i--;) if (O[i][1] < md / 5) O.splice(i, 1) } catch (e) { } }
  const newest = P.size ? Math.max(...P.keys()) : 0; nRead++;
  for (const [x, w, id] of L) for (const q of cs) {
    const e = q.t + lm; if (q.t < w.T || e > Date.now() || w.end) continue;
    const pv = P.get(q.t); if (okx && !pv && q.t > newest && Date.now() - e < 4 * lm) break; /* perps not published for this candle yet: next run */
    const oi = O.filter(z => z[0] <= e).pop(), b = { t: q.t, e, h: q.h, l: q.l, c: q.c, sn: q.tb == null ? 0 : 2 * q.tb - q.v, sv: q.tb == null ? 0 : q.v, pn: pv ? pv[0] : 0, pv: pv ? pv[1] : 0, oi: oi && e - oi[0] <= 2 * lm ? oi[1] : null };
    const hit = PTC.flowStep(w, x, b); if (w.end) break; if (hit.length) fired.push({ x, w, id, k: hit[hit.length - 1], b });
    if (w.tr.length < 120) w.tr.push([w.s, b.sv > 0 ? Math.round(100 * x.d * b.sn / b.sv) : '', b.pv > 0 ? Math.round(100 * x.d * b.pn / b.pv) : '', b.oi == null ? '' : +b.oi.toPrecision(5), +PTC.rAt(x, b.c).toFixed(2)].join('/'));
  }
});
/* finished ones go to flow/YYYY-MM.csv */
const FH = 'coin,timeframe,setup,direction,confirmed,result,result_time,result_r,spot_at_break,closes_read,perps,' + KS.map(k => { const n = PTC.FCOL[k][1].toLowerCase().replace(/ /g, '_'); return `${n}_time,${n}_r,${n}_r_after` }).join(',') + ',readings_colour/spot/perps/oi/r';
const clipR = v => Math.max(-1.5, Math.min(8, v)), byId = new Map(OPEN.map(x => [idOf(x), x]));
for (const id in W) {
  const w = W[id], x = byId.get(id); if (!x) { delete W[id]; continue } if (x.res === 'open') continue;
  x.wd = 1; delete W[id]; if (!w.i) continue; const f = path.join(FLD, monthOf(x) + '.csv');
  fs.appendFileSync(f, (fs.existsSync(f) ? '' : FH + '\n') + [x.c, x.tf, x.n, x.d > 0 ? 'long' : 'short', iso(x.t), x.res, iso(x.at), +x.r.toFixed(3), x.sp ?? '', w.i, w.tr.some(z => z.split('/')[2] !== '') ? 1 : 0, ...KS.flatMap(k => w.f[k] ? [iso(w.f[k].t), w.f[k].r, +(clipR(x.r) - clipR(w.f[k].r)).toFixed(3)] : ['', '', '']), w.tr.join(' ')].join(',') + '\n');
}
const flowRows = []; let flowN = 0;
for (const f of fs.readdirSync(FLD).filter(f => /^\d{4}-\d\d\.csv$/.test(f))) for (const l of fs.readFileSync(path.join(FLD, f), 'utf8').split('\n').slice(1)) if (l) { const v = l.split(','); flowN++; if (v[10] === '1') KS.forEach((k, i) => { if (v[11 + 3 * i]) flowRows.push({ k, d: v[3] === 'long' ? 1 : -1, tf: v[1], t: Date.parse(v[4]), fw: +v[13 + 3 * i], ex: null }) }) }
/* Discord only gets a colour that works on past trades (replay.json, same side). The repo
   variable FLOW_ALERTS=all sends every colour anyway, marked testing */
let RP = null; if (process.env.FLOW_ALERTS !== 'all') try { RP = await J(`https://raw.githubusercontent.com/${process.env.GITHUB_REPOSITORY || 'TbagDonkey/Flow'}/replay/replay.json?t=${T0}`) } catch (e) { }
const proven = z => process.env.FLOW_ALERTS === 'all' || !!RP && PTC.flowCall(z.k, RP.rates[`${z.k}|${z.x.d > 0 ? 'long' : 'short'}|all`]).k === 'good';
/* one alert per trade and run, the newest colour, only while it is fresh. Opposite divergences come from the Scanner's last run */
const FW = {}; for (const id in W) if (W[id].s) FW[id] = { s: W[id].s, T: W[id].T, f: W[id].f, e: W[id].end || undefined };
const last = new Map(); for (const z of fired) if (proven(z) && WS.has(z.x.c) && PTC.isOn(z.x.n) && z.x.res === 'open' && !z.w.end && Date.now() - z.b.e < 3 * 60 * MIN) last.set(z.id, z);
let divs = []; if (last.size) try { const j = await J(`https://raw.githubusercontent.com/${process.env.GITHUB_REPOSITORY || 'TbagDonkey/Flow'}/scan/scan.json?t=${T0}`); if (T0 - j.t < 2 * 60 * MIN) divs = (j.live || []).filter(z => /m$/.test(z.tf)) } catch (e) { }
for (const z of last.values()) msgs.push({ c: z.x.c, tf: z.x.tf, k: z.id + '|FLOW|' + z.k, flow: z, div: divs.find(q => q.c === z.x.c && (q.side === 'bull') !== (z.x.d > 0)) });

/* finished trades move to their month's CSV */
const keep = []; for (const x of OPEN) { if (!settled(x)) { if (!coins.includes(x.c) && T0 - x.t > 400 * DAY) continue; keep.push(x); continue } const m = (x.ov ? `rules-${PTC.RULES - 1}/` : '') + monthOf(x); (dirty.get(m) || dirty.set(m, []).get(m)).push(x); if (!x.ov) DONE.push(x) } OPEN = keep;
for (const [m, L] of dirty) { const f = path.join(LOGD, m + '.csv'); L.sort((a, b) => a.t - b.t); fs.appendFileSync(f, (fs.existsSync(f) ? '' : HEAD + '\n') + L.map(x => COLS.map(c => { const v = c[1](x); return v == null ? '' : String(v).replace(/[,\n]/g, ' ') }).join(',') + '\n').join('')) }

/* statistics for the page: watchlist or everything, with history or live only */
const ALL = DONE.concat(OPEN.filter(x => !x.ov)), w = ALL.filter(x => WS.has(x.c)), live = a => a.filter(x => x.src === 'l');
/* every type keeps its own line; the totals and groups only count the types that are shown */
const rates = a => { const r = PTC.rates(a.filter(x => PTC.isOn(x.n))), o = PTC.rates(a.filter(x => !PTC.isOn(x.n))); for (const k in o) if (/^[ST]\|/.test(k)) r[k] = o[k]; return r };
const stats = { watch: { all: rates(w), live: rates(live(w)) }, top: { all: rates(ALL), live: rates(live(ALL)) } };
const slim = x => ({ c: x.c, tf: x.tf, n: x.n, d: x.d, t: x.t, en: x.en, stop: x.stop, half: x.half, tgt: x.tgt, rr: x.rr, hf: x.hf ? 1 : 0, res: x.res, rv: x.rv || undefined, rch: x.rch ? +x.rch.toFixed(2) : undefined, sp: x.sp, fv: x.fv || undefined });
const byT = ALL.filter(x => PTC.isOn(x.n)).sort((a, b) => b.t - a.t), recent = [...new Set(byT.filter(x => WS.has(x.c)).slice(0, 250).concat(byT.slice(0, 250)))].sort((a, b) => b.t - a.t).map(slim);

/* Discord: every watchlist event. Results only when they happened in the last day */
function hit(x, what) { if (!WS.has(x.c) || !PTC.isOn(x.n) || x.quiet || (x.at && T0 - x.at > DAY)) return; msgs.push({ c: x.c, tf: x.tf, x, what, d: x.d, k: idOf(x) + '|' + what }) }
function say(c, tf, p, what, d) { if (!WS.has(c) || !PTC.isOn(p.n)) return; msgs.push({ c, tf, p, what, d, k: c + '|' + p.id + '|' + what + '|' + d }) }
const fmt = p => { if (p == null || !isFinite(p)) return '–'; const d = p >= 1000 ? 1 : p >= 10 ? 2 : p >= 1 ? 3 : p >= .01 ? 5 : 8; return p.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }) };
const HOOK = process.env.DISCORD_PATTERNS_WEBHOOK || process.env.DISCORD_WEBHOOK, texts = [], OUTBOX = HOOK ? [] : (old.outbox || []).filter(x => x.t > T0 - DAY && PTC.isOn(x.k.split('|')[2]) && (process.env.FLOW_ALERTS === 'all' || !x.k.includes('|FLOW|')));
for (const k in SENT) if (SENT[k] < T0 - 60 * DAY) delete SENT[k];
for (const m of msgs) {
  if (SENT[m.k]) continue; SENT[m.k] = T0;
  if (m.flow) {
    const { x, w, k, b } = m.flow, f = w.f[k], lo = tfT(PTC.TF[x.tf].lo), pc = v => v == null ? 'no data' : `${v > 0 ? '+' : ''}${(v * 100).toFixed(0)}%`, side = x.d > 0 ? 'long' : 'short';
    const why = { g: 'Spot and perps both behind it for 2 closes', b: 'Spot and perps are both behind it again after turning', y: f.s3 != null && f.s3 <= PTC.FLAT && x.sp > PTC.FLAT ? 'Spot was behind the break and has gone ' + (f.s3 < -PTC.FLAT ? 'against it' : 'flat') : `Price moved your way but open interest fell ${Math.abs(f.oi).toFixed(1)}%: positions closing, not new ones`, o: 'Spot and perps both against it for 2 closes', r: `Flow has turned and ${lo} closed back ${x.d > 0 ? 'below' : 'above'} the break level` }[k];
    const t = `${PTC.FCOL[k][0]} **${x.c} ${tfT(x.tf)} ${x.n}: flow ${PTC.FCOL[k][1].toUpperCase()}** (${side})${process.env.FLOW_ALERTS === 'all' ? ' · testing' : ''}\n${why}\nLast ${lo}, + is your way: spot ${pc(f.sp)} · perps ${pc(f.pr)}${f.oi == null ? '' : ` · OI ${f.oi > 0 ? '+' : ''}${f.oi.toFixed(1)}%`}\nPrice ${fmt(b.c)} · Break ${fmt(x.brk)} · Stop ${fmt(x.stop)} · now ${f.r > 0 ? '+' : ''}${f.r.toFixed(1)}R${m.div && 'yor'.includes(k) ? `\n⚠️ ${m.div.tf} ${m.div.side === 'bull' ? 'bullish' : 'bearish'} div against it as well` : ''}`;
    texts.push(t); if (!HOOK) OUTBOX.push({ t: T0, k: m.k, ch: 'confirmed', text: t }); continue;
  }
  if (m.x || m.what === 'FORMING') {
    const x = m.x, t = x ? `${m.what === 'TARGET HIT' ? '🎯' : m.what === 'HALF TARGET' ? '✅' : '❌'} **${m.c} ${tfT(m.tf)} ${x.n} ${m.what}** (${m.d > 0 ? 'long' : 'short'})\nBreak ${fmt(x.brk)} · Stop ${fmt(x.stop)} · Half ${fmt(x.half)} · Target ${fmt(x.tgt)}` :
      `⚪ **${m.c} ${tfT(m.tf)} ${m.p.n} FORMING** (grade ${m.p.g})\n${m.p.s.map(s => `${s.d > 0 ? 'Long above' : 'Short below'} **${fmt(s.lv)}** · Stop ${fmt(s.stop)} · Half ${fmt(s.half)} · Target ${fmt(s.tgt)}`).join('\n')}`;
    texts.push(t); if (!HOOK) OUTBOX.push({ t: T0, k: m.k, ch: x ? 'confirmed' : 'forming', text: t }); continue;
  }
  if (m.what === 'EARLY') {
    const s = m.p.s.find(s => s.d === m.d), w = m.d > 0 ? 'above' : 'below', px = m.p.pk.px, thru = m.d * (px - s.lv) > 0;
    const t = `👀 **${m.c} ${tfT(m.tf)} ${m.p.n} EARLY WARNING** (${m.d > 0 ? 'long' : 'short'} if it breaks, grade ${m.p.g})\nPrice poked ${w} the neckline at **${fmt(s.lv)}** <t:${Math.floor(m.p.pk.t / 1000)}:R>. ${thru ? `Still through it at ${fmt(px)}, no ${tfT(PTC.TF[m.tf].lo)} close past it yet` : `Now back inside at ${fmt(px)}`}. Not a break.\nStop ${fmt(s.stop)} · Half ${fmt(s.half)} · Target ${fmt(s.tgt)}`;
    texts.push(t); if (!HOOK) OUTBOX.push({ t: T0, k: m.k, ch: 'forming', text: t }); continue;
  }
  const v = m.p.st ? m.p : m.p.s.find(s => s.d === m.d) || m.p.s[0], f = FL[m.c + '|' + m.p.id], hd = `${m.what === 'FAKEOUT' ? '🟠' : m.d > 0 ? '🟢' : '🔴'} **${m.c} ${tfT(m.tf)} ${m.p.n} ${m.what}** (${m.d > 0 ? 'long' : 'short'}, grade ${m.p.g})`;
  const text = m.what === 'FAKEOUT' ? `${hd}\n${tfT(PTC.TF[m.tf].lo)} closed ${m.d > 0 ? 'above' : 'below'} ${fmt(v.lv)}, but the ${tfT(m.tf)} candle closed back inside` :
    `${hd}\n${m.what === 'BREAK' ? `${tfT(PTC.TF[m.tf].lo)} closed ${m.d > 0 ? 'above' : 'below'} **${fmt(v.lv)}**, waiting for the ${tfT(m.tf)} close` : `${tfT(m.tf)} closed ${m.d > 0 ? 'above' : 'below'} **${fmt(v.brk)}**`}\nStop ${fmt(v.stop)} · Half ${fmt(v.half)} · Target ${fmt(v.tgt)}${f ? `\n${PTC.VERDICT[f.verdict]}: ${f.c.filter(x => x.v).map(x => x.t).join('; ') || 'nothing clear'}` : ''}`;
  texts.push(text); if (!HOOK) OUTBOX.push({ t: T0, k: m.k, ch: 'confirmed', text });
}
if (HOOK && texts.length) {
  const ch = []; let cur = ''; for (const m of texts) { if (cur && (cur + '\n\n' + m).length > 1900) { ch.push(cur); cur = m } else cur = cur ? cur + '\n\n' + m : m } if (cur) ch.push(cur);
  for (const content of ch.slice(0, 8)) { try { const r = await fetch(HOOK, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ content, allowed_mentions: { parse: [] } }) }); SRC.Discord = r.ok ? 'ok' : 'HTTP ' + r.status; if (r.status === 429) await sleep(3000) } catch (e) { SRC.Discord = 'failed' } await sleep(800) }
} else SRC.Discord = HOOK ? 'nothing to send' : 'left for pattern-scanner to post';

const bc = k => BR.filter(b => b.out === k && PTC.isOn(b.n)).length;
fs.writeFileSync(path.join(OUT, 'patterns.json'), JSON.stringify({ v: 1, rv: PTC.RULES, t: T0, src: SRC, top, c: C, fl: FL, open: OPEN, hist, seen, forms: FS, breaks: BR.slice(-4000), brk: { conf: bc('conf'), fake: bc('fake'), gone: bc('gone') }, sent: SENT, outbox: OUTBOX, logN: ALL.length, stats, recent, fw: FW, flowLog: { n: flowN, rates: PTC.flowRates(flowRows) } }));
fs.writeFileSync(WF, JSON.stringify(W));
console.log('sources', JSON.stringify(SRC));
console.log(`flow colours: ${Object.keys(W).length} trades followed, ${nRead} of ${grp.size} charts read, fired ${JSON.stringify(fired.reduce((o, z) => (o[z.k] = (o[z.k] || 0) + 1, o), {}))}, ${last.size} for Discord, ${flowN} finished`);
console.log(`${coins.length} coins, ${nCh} of ${jobs.length} charts read, ${nHist} history entries, ${fresh.length} new breaks and confirmations, ${OPEN.length} open, ${DONE.length} finished, ${texts.length} Discord messages, patterns.json ${(fs.statSync(path.join(OUT, 'patterns.json')).size / 1024).toFixed(0)} KB, ${((Date.now() - T0) / 1000).toFixed(0)}s`);
