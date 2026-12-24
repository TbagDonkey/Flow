/* Divergence scanner for the Scanner tab, run by .github/workflows/scan.yml every 5 minutes (GitHub often runs it less often).
   Usage: node scripts/scan.mjs <dir> [patterns dir]. Reads and writes <dir>/scan.json (the `scan` branch), which index.html loads.
   It scans the watchlist and the indexes on 5m to 1M for RSI divergences, keeps POCs per exchange for the watchlist
   (built once from 2023-09-01, then topped up each day), logs every trigger with its flow reading and result, and posts to
   Discord when a coin has a divergence at a level, if the repo has a DISCORD_WEBHOOK secret.
   The divergence, POC and flow code is read straight out of index.html (the DVCORE block), so page and scanner agree. */
import fs from 'node:fs';
import path from 'node:path';

const OUT = process.argv[2] || 'out', T0 = Date.now(), MIN = 60000, H = 36e5, DAY = 864e5;
const ROOT = path.dirname(path.dirname(new URL(import.meta.url).pathname));
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const DVC = new Function('return ' + html.match(/\/\*DVCORE:BEGIN\*\/([\s\S]*?)\/\*DVCORE:END\*\//)[1])();
const WATCH = (html.match(/const WATCH='([^']+)'/) || [, ''])[1].split(' ').filter(Boolean);
const SRC = {}, sleep = ms => new Promise(r => setTimeout(r, ms));
fs.mkdirSync(OUT, { recursive: true });
let old = {}; try { old = JSON.parse(fs.readFileSync(path.join(OUT, 'scan.json'), 'utf8')) } catch (e) { }

/* fetch with a timeout, one retry on 429 / timeout; failures are noted per host for the page's footer */
const hostOf = u => { try { return new URL(u).host } catch (e) { return '?' } };
const dead = new Map();
async function J(url, opt) {
  const h = hostOf(url); if ((dead.get(h) || 0) >= 4) throw new Error('host failing');
  for (let i = 0; ; i++) {
    const c = new AbortController(), to = setTimeout(() => c.abort(), 15000);
    try {
      const r = await fetch(url, Object.assign({ headers: { 'User-Agent': 'flow-scanner' } }, opt, { signal: c.signal }));
      if (r.status === 429 && i < 2) { await sleep(5000 * (i + 1)); continue }
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const j = await r.json(); SRC[h] = 'ok'; dead.set(h, 0); return j;
    } catch (e) {
      if (i < 1 && e.name === 'AbortError') continue;
      if (SRC[h] !== 'ok') SRC[h] = e.name === 'AbortError' ? 'timed out' : String(e.message).slice(0, 50);
      if (/HTTP 40[13]|HTTP 451/.test(e.message)) dead.set(h, 9); else dead.set(h, (dead.get(h) || 0) + 1);
      throw e;
    } finally { clearTimeout(to) }
  }
}
async function pool(items, n, fn) { let i = 0; await Promise.all(Array.from({ length: n }, async () => { while (i < items.length) { const x = items[i++]; try { await fn(x) } catch (e) { } await sleep(40) } })) }
const HO = { bn: 'https://api.binance.com' };
try { await J(HO.bn + '/api/v3/ping') } catch (e) { HO.bn = 'https://data-api.binance.vision' }

/* venue symbol maps */
const UNI = {};
await Promise.all(['bn', 'bnp', 'hl', 'okx', 'by', 'cb'].map(v => DVC.loadUni(J, HO, v).then(m => { if (m.size) UNI[v] = m }, () => { })));
const prim = c => { for (const v of ['bn', 'bnp', 'hl', 'okx', 'by']) { const x = UNI[v] && UNI[v].get(c); if (x) return { v, s: x.s, m: x.m } } return null };
const syms = c => { const g = v => { const x = UNI[v] && UNI[v].get(c); return x && x.s }; return { bnp: g('bnp'), okx: g('okx'), hl: g('hl') } };

/* CoinGecko: top coins (refreshed every 30 minutes) and global market caps, for the indexes */
const CGH = process.env.CG_KEY ? { headers: { 'x-cg-demo-api-key': process.env.CG_KEY, 'User-Agent': 'flow-scanner' } } : undefined;
const SKIP = new Set('USDT USDC DAI FDUSD TUSD USDE USDS PYUSD USD1 USDD FRAX USDP BUSD RLUSD WBTC WETH STETH WSTETH WEETH CBBTC WBETH BSC-USD'.split(' '));
let cg = old.cg && T0 - old.cg.t < 30 * MIN ? old.cg : null, g = old.g || null;
if (!cg) try {
  const a = await J('https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=60&page=1', CGH);
  cg = { t: T0, a: a.map(x => ({ s: String(x.symbol).toUpperCase(), px: x.current_price, mc: x.market_cap, r: x.market_cap_rank, n: x.name })).filter(x => !SKIP.has(x.s) && !/wrapped|staked|bridged/i.test(x.n) && !(/USD/.test(x.s) && x.px > .95 && x.px < 1.05)).slice(0, 40) };
} catch (e) { cg = old.cg || null }
try { const d = (await J('https://api.coingecko.com/api/v3/global', CGH)).data, t = d.total_market_cap.usd, p = d.market_cap_percentage || {}; g = { total: t, usdt: t * (p.usdt || 0) / 100, usdc: t * (p.usdc || 0) / 100, t: T0 } } catch (e) { }

/* candles: every watchlist coin and the index components, all timeframes, from each coin's main venue */
const CS = new Map(), coins = new Set(WATCH); if (cg) cg.a.slice(0, 30).forEach(x => coins.add(x.s));
const jobs = []; for (const c of coins) { const p = prim(c); if (!p) continue; for (const tf of DVC.TFS) jobs.push([c, tf, p]) }
await pool(jobs, 6, async ([c, tf, p]) => { const cs = await DVC.candles(J, HO, p.v, p.s, tf, null, 300, p.m); if (cs.length > 20) CS.set(c + '|' + tf, { cs, v: p.v, sc: DVC.divScan(cs, tf) }) });
if (cg && g) for (const tf of DVC.TFS) { const O = DVC.idxBuild(cg.a, g, s => { const e = CS.get(s + '|' + tf); return e && e.v === 'bn' ? e.cs : null }); if (O) for (const k of DVC.IDX) if (O[k] && O[k].length >= 30) CS.set(k + '|' + tf, { cs: O[k], v: 'idx', sc: DVC.divScan(O[k], tf) }) }
const isIdx = c => DVC.IDX.includes(c);
console.log(`candles: ${CS.size} coin-timeframes from ${jobs.length} jobs, Binance via ${HO.bn}`);

/* POCs per exchange for the watchlist, kept across runs; the first build is spread over runs (4 minutes of fetching each) */
const LV = old.lv || {};
const lvJobs = []; for (const c of WATCH) for (const v of DVC.VENS) { const x = UNI[v] && UNI[v].get(c); if (!x) continue; const n = DVC.need(LV[c] && LV[c][v]); if (n) lvJobs.push([c, v, x, n]) }
/* coins with a divergence in play first */
const inPlay = c => DVC.TFS.some(tf => { const e = CS.get(c + '|' + tf); return e && (e.sc.sides.bull.setup || e.sc.sides.bear.setup || e.sc.sides.bull.armed || e.sc.sides.bear.armed) });
lvJobs.sort((a, b) => inPlay(b[0]) - inPlay(a[0]));
let lvDone = 0;
await pool(lvJobs, 4, async ([c, v, x, n]) => {
  if (Date.now() - T0 > 4 * MIN) return;
  const [d, h] = await Promise.all([DVC.candles(J, HO, v, x.s, '1d', n.d, null, x.m), DVC.candles(J, HO, v, x.s, '1h', n.h, null, x.m)]);
  if (d.length) { (LV[c] || (LV[c] = {}))[v] = DVC.build(LV[c] && LV[c][v], d, h); lvDone++ }
});
for (const c in LV) if (!WATCH.includes(c)) delete LV[c];
console.log(`levels: ${lvDone} of ${lvJobs.length} venue-coin updates`);

/* levels a coin shows, as the page does with everything switched on */
const pxOf = c => { for (const tf of ['5m', '15m', '1d']) { const e = CS.get(c + '|' + tf); if (e) return e.cs[e.cs.length - 1].c } return null };
const lvOf = (c, prims) => { const d = CS.get(c + '|1d'), w = CS.get(c + '|1w'), m = CS.get(c + '|1M'); return DVC.levels(LV[c], d && d.cs[d.cs.length - 1], pxOf(c), prims === false ? null : { d: d && d.cs, w: w && w.cs, m: m && m.cs }, null) };
const fmt = (c, p) => { if (p == null || !isFinite(p)) return '–'; if (isIdx(c)) return c.endsWith('.D') ? p.toFixed(3) + '%' : p >= 1e12 ? '$' + (p / 1e12).toFixed(3) + 'T' : '$' + (p / 1e9).toFixed(1) + 'B'; const d = p >= 1000 ? 1 : p >= 10 ? 2 : p >= 1 ? 3 : p >= .01 ? 5 : 8; return p.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }) };
const mins = ms => { const m = Math.max(0, Math.round(ms / MIN)); return m < 60 ? m + 'm' : Math.floor(m / 60) + 'h ' + (m % 60) + 'm' };

/* triggers since the last run, logged with flow; results of open trades */
/* every trigger is kept: the newest 3000 in scan.json for the page, older ones still running in div/open.json, finished ones in div/YYYY-MM.csv */
const DIV = path.join(OUT, 'div'), OPENF = path.join(DIV, 'open.json'); fs.mkdirSync(DIV, { recursive: true });
/* a damaged file stops the run, so it can never be saved over */
const older = fs.existsSync(OPENF) ? JSON.parse(fs.readFileSync(OPENF, 'utf8')) : [];
const LOG = [...new Map(older.concat(old.log || []).map(x => [x.id, x])).values()].sort((a, b) => a.tt - b.tt), SEEN = old.seen || {}, SENT = old.sent || {}, msgs = [];
for (const k in SENT) if (SENT[k] < T0 - 7 * DAY) delete SENT[k];
const shown = [...new Set(WATCH.concat(DVC.IDX))];
/* indexes (crypto and the S&P 500 / XYZ100 perps) are reference only: logged and shown, never pinged to Discord */
const NOPING = new Set(DVC.IDX.concat(['SP500', 'XYZ100']));
for (const c of shown) for (const tf of DVC.TFS) {
  const e = CS.get(c + '|' + tf); if (!e) continue; const k = c + '|' + tf, since = SEEN[k] || T0 - Math.max(2 * DVC.TF[tf].ms, 30 * MIN);
  for (const t of e.sc.trig) {
    if (t.tt <= since || t.tt > T0) continue; const id = k + '|' + t.side + '|' + t.tb; if (LOG.some(x => x.id === id)) continue;
    const L = lvOf(c), lv = DVC.near(L, t.pb, t.atr, 1), tg = DVC.target(isIdx(c) ? L : lvOf(c, false), t);
    let fo = null; if (!isIdx(c)) try { fo = await DVC.flow(J, HO, c, t, e.cs, syms(c)) } catch (er) { }
    LOG.push({ id, c, tf, side: t.side, tb: t.tb, tt: t.tt, pb: t.pb, entry: t.entry, atr: t.atr, lvl: lv[0] ? lv[0].name : null, lp: lv[0] ? lv[0].p : null, tg: tg ? tg.p : null, tgn: tg ? tg.name : null, fv: fo ? fo.verdict : 'unknown', fc: fo ? fo.c.map(x => [x.k, x.v]) : [], cvd: fo ? !!fo.cvd : false, res: 'open', src: 'gh' });
    if (lv[0] && !SENT[id + '|T'] && !NOPING.has(c)) {
      SENT[id + '|T'] = T0; const bull = t.side === 'bull';
      msgs.push(`${bull ? '🟢' : '🔴'} **${c} ${tf} ${bull ? 'bullish' : 'bearish'} divergence TRIGGERED** at ${fmt(c, t.entry)} (closed ${bull ? 'above' : 'below'} ${fmt(c, t.bt)}, ${mins(T0 - t.tt)} ago)\nLevel: ${lv[0].name} **${fmt(c, lv[0].p)}**${tg ? ` · Target ${fmt(c, tg.p)} (${tg.name})` : ''} · Stop ${bull ? 'below' : 'above'} ${fmt(c, t.pb)}${fo ? `\n${DVC.VERDICT[fo.verdict]}: ${fo.c.filter(x => x.v).map(x => x.t).join('; ') || 'nothing clear'}` : ''}`);
    }
  }
  const last = e.cs[e.sc.nC - 1]; if (last) SEEN[k] = DVC.tfEnd(last.t, tf);
}
for (const x of LOG) { if (x.res !== 'open') continue; const e = CS.get(x.c + '|' + x.tf); if (!e) continue; Object.assign(x, DVC.outcome(e.cs, x, x.tg)) }

/* R after fees at the half and full targets, next to the win / fail result above, which it does not touch (planA, planB, stepR in DVCORE).
   Patterns come from the `patterns` branch: the running ones, plus the finished ones when working through older triggers */
const PDIR = process.argv[3], PATS = {}; let patOk = false;
if (PDIR) try {
  const put = p => (PATS[p.c] || (PATS[p.c] = [])).push(p);
  for (const x of JSON.parse(fs.readFileSync(path.join(PDIR, 'patterns.json'), 'utf8')).open || []) put(x);
  patOk = true;
  const first = Math.min(Infinity, ...LOG.filter(x => !x.v).map(x => x.tt)), LD = path.join(PDIR, 'log');
  if (first < Infinity && fs.existsSync(LD)) for (const f of fs.readdirSync(LD).filter(f => /^\d{4}-\d\d\.csv$/.test(f))) {
    const [hd, ...rows] = fs.readFileSync(path.join(LD, f), 'utf8').split('\n'), H = hd.split(','), at = n => H.indexOf(n), I = ['coin', 'timeframe', 'setup', 'direction', 'started', 'confirmed', 'break_level', 'stop', 'half_target', 'full_target', 'result_time'].map(at);
    for (const l of rows) { if (!l) continue; const v = l.split(','), g = i => v[I[i]], end = Date.parse(g(10)); if (end > first) put({ c: g(0), tf: g(1), n: g(2), d: g(3) === 'long' ? 1 : -1, t0: Date.parse(g(4)), t: Date.parse(g(5)), brk: +g(6), stop: +g(7), half: +g(8), tgt: +g(9), at: end }) }
  }
} catch (e) { console.log('patterns not read: ' + e.message) }
const gaps = new Map(), idxC = x => DVC.IDX.includes(x.c);
for (const x of LOG) {
  if (idxC(x)) { x.v = 1; x.rd = 1; continue }
  if (!x.v) { if (!patOk) continue; const a = DVC.planA(x), b = DVC.planB(x, PATS[x.c]); if (a) x.a = a; if (b) x.b = b; x.v = 1; x.lt = x.tt }
  if (x.rd) continue; const k = x.c + '|' + x.tf, e = CS.get(k);
  if (!e || !DVC.stepR(e.cs, x, T0)) { if (!gaps.has(k)) gaps.set(k, []); gaps.get(k).push(x) }
}
/* candles missing since the last look (or older triggers): fetch them, within a time limit; what is left waits for the next run */
let nGap = 0;
await pool([...gaps], 4, async ([k, L]) => {
  if (Date.now() - T0 > 6.5 * MIN) return; const [c, tf] = k.split('|'), p = prim(c); let cs = [];
  if (p) try { cs = await DVC.candles(J, HO, p.v, p.s, tf, Math.min(...L.map(x => x.lt)) - DVC.tfMs(tf), null, p.m) } catch (e) { return }
  nGap++; for (const x of L) if (!DVC.stepR(cs, x, T0)) { x.gt = (x.gt || 0) + 1; if (x.gt >= 5) { x.gap = 1; x.rd = 1 } }
});

/* finished trades go to the monthly files once, then the averages are taken over everything */
const COL = ['id', 'coin', 'timeframe', 'side', 'triggered', 'entry', 'div_stop', 'level', 'flow', 'spot_cvd_div', 'result', 'poc_half', 'poc_full', 'poc_r_half', 'poc_r_full', 'pattern', 'pattern_tf', 'pattern_stop', 'pattern_half', 'pattern_full', 'pattern_r_half', 'pattern_r_full', 'poc_hits', 'pattern_hits', 'no_candles'];
const cell = v => v == null ? '' : String(v).replace(/[,\n]/g, ' '), hits = p => p ? (p.hh ? 'h' : '') + (p.fh ? 'f' : '') : '';
const rowOf = x => { const a = x.a || {}, b = x.b || {}; return [x.id, x.c, x.tf, x.side, new Date(x.tt).toISOString().slice(0, 16) + 'Z', x.entry, x.pb, x.lvl, x.fv, x.cvd ? 1 : 0, x.res, a.h, a.f, a.hr, a.fr, b.n, b.tf, b.s, b.h, b.f, b.hr, b.fr, hits(x.a), hits(x.b), x.gap ? 1 : ''].map(cell).join(',') };
const numOr = v => v === '' ? null : +v, DONE = [], files = {};
for (const f of fs.readdirSync(DIV).filter(f => /^\d{4}-\d\d\.csv$/.test(f))) for (const l of (files[f] = fs.readFileSync(path.join(DIV, f), 'utf8').split('\n').filter(Boolean)).slice(1)) {
  const v = l.split(','), P = (s, i, h, q) => numOr(v[i + 1]) == null ? undefined : { s: +s, hr: numOr(v[i]), fr: numOr(v[i + 1]), hh: /h/.test(h) ? 1 : 0, fh: /f/.test(h) ? 1 : 0, tf: q };
  DONE.push({ id: v[0], c: v[1], tf: v[2], side: v[3], entry: +v[5], lvl: v[7] || null, fv: v[8], lt: 1, gap: v[24] ? 1 : 0, a: P(v[6], 13, v[22]), b: P(v[17], 20, v[23], v[16]) });
}
const have = new Set(DONE.map(x => x.id)), fin = x => x.rd && (x.res !== 'open' || x.tt < T0 - 90 * DAY);
for (const x of LOG) if (fin(x) && !have.has(x.id)) { const f = new Date(x.tt).toISOString().slice(0, 7) + '.csv'; (files[f] || (files[f] = [COL.join(',')])).push(rowOf(x)); files[f].ch = true }
for (const f in files) if (files[f].ch) fs.writeFileSync(path.join(DIV, f), files[f].join('\n') + '\n');
const RS = DVC.rStats([...new Map(DONE.concat(LOG).map(x => [x.id, x])).values()]);
RS.wait = LOG.filter(x => !idxC(x) && !x.rd && (!x.v || x.gt || (gaps.has(x.c + '|' + x.tf) && x.lt < T0 - 2 * DVC.tfMs(x.tf)))).length; RS.gap = DONE.filter(x => x.gap && !LOG.some(y => y.id === x.id)).length + LOG.filter(x => x.gap).length;
const LAST = LOG.slice(-3000), keep = new Set(LAST);
fs.writeFileSync(OPENF, JSON.stringify(LOG.filter(x => !keep.has(x) && !fin(x))));
console.log(`R after fees: ${LOG.length} triggers in hand, ${DONE.length} filed before, ${gaps.size} charts needed older candles (${nGap} fetched), ${RS.wait} waiting, ${RS.gap} without candles`);

/* divergences at a level right now: the page's top rows, and a Discord ping the first time each one is seen forming */
const live = [];
for (const c of shown) {
  const L = lvOf(c), px = pxOf(c);
  for (const tf of DVC.TFS) {
    const e = CS.get(c + '|' + tf); if (!e) continue;
    for (const side of ['bull', 'bear']) {
      const s = e.sc.sides[side].setup; if (!s) continue; if (px == null || Math.abs(px - s.pb) > 3 * e.sc.atr) continue; const nr = DVC.near(L, s.pb, e.sc.atr, 1); if (!nr.length) continue;
      live.push({ c, tf, side, state: s.state, pb: s.pb, bt: s.bt, lvl: nr[0].name, lp: nr[0].p, px });
      const key = s.state === 'trig' || s.state === 'trig_live' ? c + '|' + tf + '|' + side + '|' + s.tb + '|T' : c + '|' + tf + '|' + side + '|' + s.ta + '|F'; // one forming ping per leg
      if (s.state === 'set' || s.state === 'trig' || SENT[key] || NOPING.has(c)) continue; SENT[key] = T0; const bull = side === 'bull';
      msgs.push(`${bull ? '🟢' : '🔴'} **${c} ${tf} ${bull ? 'bullish' : 'bearish'} divergence ${s.state === 'forming' ? 'forming' : 'about to trigger'}** at ${nr[0].name} **${fmt(c, nr[0].p)}**\nPrice ${fmt(c, px)} · ${bull ? 'low' : 'high'} ${fmt(c, s.pb)} · ${s.state === 'forming' ? 'candle closes in ' + mins(s.closeAt - T0) : `triggers if it closes ${bull ? 'above' : 'below'} ${fmt(c, s.bt)} (in ${mins(s.closeAt - T0)})`}`);
    }
  }
}

/* Discord */
const HOOK = process.env.DISCORD_WEBHOOK;
/* no webhook here: leave the pings for the pattern-scanner repo to post with the ones it has (flow_relay.py there) */
const OUTBOX = HOOK ? [] : (old.outbox || []).filter(x => x.t > T0 - 864e5).concat(msgs.map((text, i) => ({ t: T0, k: 'div' + i, ch: 'momentum', text })));
if (HOOK && msgs.length) {
  const chunks = []; let cur = '';
  for (const m of msgs) { if (cur && (cur + '\n\n' + m).length > 1900) { chunks.push(cur); cur = m } else cur = cur ? cur + '\n\n' + m : m }
  if (cur) chunks.push(cur);
  for (const content of chunks.slice(0, 8)) {
    try { const r = await fetch(HOOK, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ content, allowed_mentions: { parse: [] } }) }); SRC.Discord = r.ok ? 'ok' : 'HTTP ' + r.status; if (r.status === 429) await sleep(3000) } catch (e) { SRC.Discord = 'failed' }
    await sleep(800);
  }
} else SRC.Discord = HOOK ? 'nothing to send' : 'left for pattern-scanner to post';

fs.writeFileSync(path.join(OUT, 'scan.json'), JSON.stringify({ v: 1, t: T0, src: SRC, g, cg, lv: LV, log: LAST, rs: RS, seen: SEEN, sent: SENT, outbox: OUTBOX, live }));
console.log('sources', JSON.stringify(SRC));
console.log(`scan.json ${(fs.statSync(path.join(OUT, 'scan.json')).size / 1024).toFixed(0)} KB: ${live.length} at a level, ${LOG.length} logged triggers, ${msgs.length} Discord messages, ${((Date.now() - T0) / 1000).toFixed(0)}s`);
