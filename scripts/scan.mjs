/* Divergence scanner for the Scanner tab, run by .github/workflows/scan.yml every 5 minutes (GitHub often runs it less often).
   Usage: node scripts/scan.mjs <dir>. Reads and writes <dir>/scan.json (the `scan` branch), which index.html loads.
   The full stretched and 3 drives logs are in <dir>/logs.json, which the page does not load.
   It scans the watchlist and the indexes on 5m to 1M for RSI divergences, keeps POCs per exchange for the watchlist
   (built once from 2023-09-01, then topped up each day), logs every trigger with its flow reading and result, and posts to
   Discord when a coin has an A setup (a divergence at a level with flow backing it), if the repo has a DISCORD_WEBHOOK secret.
   The divergence, POC and flow code is read straight out of index.html (the DVCORE block), so page and scanner agree. */
import fs from 'node:fs';
import path from 'node:path';

const OUT = process.argv[2] || 'out', T0 = Date.now(), MIN = 60000, H = 36e5, DAY = 864e5;
const ROOT = path.dirname(path.dirname(new URL(import.meta.url).pathname));
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const DVC = new Function('return ' + html.match(/\/\*DVCORE:BEGIN\*\/([\s\S]*?)\/\*DVCORE:END\*\//)[1])();
const PTC = new Function('return ' + html.match(/\/\*PTCORE:BEGIN\*\/([\s\S]*?)\/\*PTCORE:END\*\//)[1])();
const WATCH = (html.match(/const WATCH='([^']+)'/) || [, ''])[1].split(' ').filter(Boolean);
const SRC = {}, sleep = ms => new Promise(r => setTimeout(r, ms));
fs.mkdirSync(OUT, { recursive: true });
let old = {}; try { old = JSON.parse(fs.readFileSync(path.join(OUT, 'scan.json'), 'utf8')) } catch (e) { }
let logs = {}; try { logs = JSON.parse(fs.readFileSync(path.join(OUT, 'logs.json'), 'utf8')) } catch (e) { }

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
const prim = c => { if (c.startsWith('FX:')) { const x = UNI.hl && UNI.hl.get(c.slice(3)); return x ? { v: 'hl', s: x.s, m: x.m } : null } for (const v of ['bn', 'bnp', 'hl', 'okx', 'by']) { const x = UNI[v] && UNI[v].get(c); if (x) return { v, s: x.s, m: x.m } } return null };
const syms = c => { const g = v => { const x = UNI[v] && UNI[v].get(c); return x && x.s }; return { bnp: g('bnp'), okx: g('okx'), hl: g('hl') } };

/* CoinGecko: top coins and global market caps, for the indexes, refreshed every run. The total is the top 125 coins without wrapped, staked or
   tokenised-asset entries, close to TradingView's TOTAL. CoinGecko's own total counts more, and moves when it lists or drops a big one */
const CGH = process.env.CG_KEY ? { headers: { 'x-cg-demo-api-key': process.env.CG_KEY, 'User-Agent': 'flow-scanner' } } : undefined;
const SKIP = new Set('USDT USDC DAI FDUSD TUSD USDE USDS PYUSD USD1 USDD FRAX USDP BUSD RLUSD WBTC WETH STETH WSTETH WEETH CBBTC WBETH BSC-USD'.split(' '));
let cg = old.cg && T0 - old.cg.t < 4 * MIN ? old.cg : null, g = old.g || null;
const DERIV = x => /wrapped|staked|bridged|heloc|institutional digital liquidity/i.test(x.name) || /^(steth|wsteth|weeth|wbeth|cbbtc|wbtc|weth|reth|susde|susds|figr_heloc|buidl)$/i.test(x.symbol);
let nowSup = null, top = null; if (!cg) try {
  const a = await J('https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=250&page=1', CGH);
  const sp = id => { const x = a.find(y => y.id === id); return x && x.circulating_supply > 0 ? x.circulating_supply : null };
  nowSup = [sp('tether'), sp('usd-coin')];
  const tc = a.filter(x => x.market_cap > 0 && !DERIV(x)).slice(0, 125); if (tc.length === 125) top = tc.reduce((s, x) => s + x.market_cap, 0);
  cg = { t: T0, a: a.filter(x => !DERIV(x)).map(x => ({ s: String(x.symbol).toUpperCase(), px: x.current_price, mc: x.market_cap, r: x.market_cap_rank, n: x.name })).filter(x => !SKIP.has(x.s) && !/wrapped|staked|bridged/i.test(x.n) && !(/USD/.test(x.s) && x.px > .95 && x.px < 1.05)).slice(0, 40) };
} catch (e) { console.log('coin list', e.message); cg = old.cg || null }
try { const d = (await J('https://api.coingecko.com/api/v3/global', CGH)).data, t = d.total_market_cap.usd, p = d.market_cap_percentage || {}; const k = top ? top / t : old.g && old.g.k || 1; g = { total: t * k, usdt: t * (p.usdt || 0) / 100, usdc: t * (p.usdc || 0) / 100, k, t: T0 } } catch (e) { }

/* candles: every watchlist coin and the index components, all timeframes, from each coin's main venue */
const CS = new Map(), coins = new Set(WATCH); if (cg) cg.a.slice(0, 30).forEach(x => coins.add(x.s)); coins.add('PAXG'); coins.add('USDC');
/* Hyperliquid limits requests per minute and the end of the queue loses out, so DXY's three pairs go first, on the timeframes that can ping */
const jobs = []; for (const c of DVC.FX) { const p = prim(c); if (p) for (const tf of ['30m', '2h', '4h', '12h', '1d']) jobs.push([c, tf, p]) }
let lost = 0; for (const c of coins) { const p = prim(c); if (!p) continue; for (const tf of DVC.TFS) jobs.push([c, tf, p]) }
await pool(jobs, 6, async ([c, tf, p]) => { let cs; try { cs = await DVC.candles(J, HO, p.v, p.s, tf, null, 300, p.m) } catch (e) { lost++; throw e } if (cs.length > 20) CS.set(c + '|' + tf, { cs, v: p.v, sc: DVC.divScan(cs, tf) }) });
/* USDT and USDC supply over time, for their dominance candles: hourly for 90 days and daily for a year from CoinGecko (once a day), the newest
   from each market cap refresh, and weekly before that from Coin Metrics' public archive (once). p = [time, USDT, USDC], changes only */
let stab = old.stab || null;
if (!stab || T0 - stab.t > DAY) try {
  const pull = async days => { const r = []; for (const id of ['tether', 'usd-coin']) { const j = await J(`https://api.coingecko.com/api/v3/coins/${id}/market_chart?vs_currency=usd&days=${days}`, CGH); r.push(j.market_caps.map((x, i) => [x[0], x[1] / (j.prices[i] ? j.prices[i][1] : 1)]).filter(x => x[1] > 0)); await sleep(1500) } return r };
  const pair = ([u, c]) => { const o = []; let i = 0; for (const [t, v] of u) { while (i < c.length - 1 && c[i + 1][0] <= t) i++; o.push([t, v, c[i][1]]) } return o };
  const h = pair(await pull(90)), d = pair(await pull(365)).filter(x => x[0] < h[0][0]); let w = stab && stab.w;
  if (!w) try {
    const csv = async a => { const r = await fetch(`https://raw.githubusercontent.com/coinmetrics/data/master/csv/${a}.csv`, { signal: AbortSignal.timeout(30000) }); if (!r.ok) throw new Error('HTTP ' + r.status); const L = (await r.text()).trim().split('\n').map(l => l.split(',')), k = L[0].indexOf('SplyCur'); return new Map(L.slice(1).map(l => [Date.parse(l[0]), +l[k]]).filter(x => x[1] > 0)) };
    const [u, c] = await Promise.all([csv('usdt'), csv('usdc')]); w = [...u.keys()].filter(t => t >= Date.UTC(2020, 0, 6) && (t - Date.UTC(2020, 0, 6)) % (7 * DAY) === 0 && c.has(t)).map(t => [t, u.get(t), c.get(t)]);
  } catch (e) { console.log('old supply', e.message) }
  /* the archive counts supply a little differently, so it is scaled to meet CoinGecko where they join */
  const j0 = (d[0] || h[0]), W = (w || []).filter(x => x[0] < j0[0]), wl = W[W.length - 1], all = W.map(x => [x[0], x[1] * j0[1] / wl[1], x[2] * j0[2] / wl[2]]).concat(d, h);
  const p = []; for (const x of all) { const l = p[p.length - 1]; if (!l || Math.abs(x[1] / l[1] - 1) > 2e-4 || Math.abs(x[2] / l[2] - 1) > 2e-4) p.push([x[0], Math.round(x[1]), Math.round(x[2])]) }
  if (p.length > 1) stab = { t: T0, p, w };
} catch (e) { console.log('stablecoin supply', e.message) }
if (stab && nowSup && nowSup[0] && nowSup[1]) { const l = stab.p[stab.p.length - 1]; if (Math.abs(nowSup[0] / l[1] - 1) > 2e-4 || Math.abs(nowSup[1] / l[2] - 1) > 2e-4) stab.p.push([T0, Math.round(nowSup[0]), Math.round(nowSup[1])]) }
if (cg && g) for (const tf of DVC.TFS) { const O = DVC.idxBuild(cg.a, g, s => { const e = CS.get(s + '|' + tf); return e && e.v === 'bn' ? e.cs : null }, stab && stab.p); if (O) for (const k of DVC.IDX) if (O[k] && O[k].length >= 30) CS.set(k + '|' + tf, { cs: O[k], v: 'idx', sc: DVC.divScan(O[k], tf) }) }
/* DXY: the krona, franc and Canadian dollar part comes from daily rates (Federal Reserve, via the datasets repo), read once a day */
let fx = old.fx || null;
if (!fx || T0 - fx.t > DAY) try {
  const r = await fetch('https://raw.githubusercontent.com/datasets/exchange-rates/main/data/daily.csv', { signal: AbortSignal.timeout(30000) }); if (!r.ok) throw new Error('HTTP ' + r.status);
  const q = {}; for (const l of (await r.text()).split('\n')) { const [d, c, v] = l.trim().split(','); if (+v > 0 && ['Canada', 'Sweden', 'Switzerland'].includes(c) && (!q[c] || d >= q[c][0])) q[c] = [d, +v] }
  const v = Math.pow(q.Canada[1], .091) * Math.pow(q.Sweden[1], .042) * Math.pow(q.Switzerland[1], .036); if (!(v > .9 && v < 1.5)) throw new Error('odd rate'); fx = { t: T0, r: +v.toFixed(5), d: q.Canada[0] };
} catch (e) { console.log('fx rates', e.message) }
for (const tf of DVC.TFS) { const cs = DVC.dxyBuild((t, c) => { const e = CS.get(c + '|' + t); return e && e.cs }, tf, fx && fx.r); if (cs && cs.length >= (tf === '1M' ? 1 : 30)) CS.set('DXY|' + tf, { cs, v: 'idx', sc: DVC.divScan(cs, tf) }) }
const isIdx = c => DVC.IDX.includes(c);
console.log(`candles: ${CS.size} coin-timeframes from ${jobs.length} jobs (${lost} failed), Binance via ${HO.bn}`);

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

/* weekly Risk Regime tier, the Risk-Regime page's six weekly inputs read once at the weekly close (Monday 00:00 UTC). Nasdaq is
   Hyperliquid's XYZ100 perp, weekdays only, as QQQ needs a key. Inputs that fail are retried hourly until all six are in */
const WEEK = 7 * DAY, wkEnd = DVC.pStart(T0, '1W');
let wk = old.wk || null;
if (!wk || wk.w !== wkEnd || (wk.n < 6 && T0 - wk.t > H)) {
  const ema = (c, n) => { const a = 2 / (n + 1); let e = null; return c.map(v => e = e === null ? v : v * a + e * (1 - a)) };
  const last = a => a[a.length - 1], pct = (a, b) => (a / b - 1) * 100, n2 = x => x < 1 ? x.toFixed(5) : x.toLocaleString('en-US', { maximumFractionDigits: 0 });
  const wkly = async (s, lim) => (await DVC.candles(J, HO, 'bn', s, '1w', null, lim)).filter(k => k.t + WEEK <= wkEnd).map(k => k.c);
  const r = [], add = (k, v, t) => r.push([k, v, t]);
  try {
    const c = await wkly('BTCUSDT', 120), px = last(c), e20 = ema(c, 20), e50 = last(ema(c, 50)), sl = pct(last(e20), e20[e20.length - 5]), rs = last(DVC.rsi(c));
    if (![px, e50, sl, rs].every(Number.isFinite)) throw new Error('short history');
    add('BTC vs 50-week EMA', px > e50 ? 1 : -1, `${n2(px)} vs ${n2(e50)}`);
    add('20-week EMA slope', sl > .5 ? 1 : sl < -.5 ? -1 : 0, sl.toFixed(1) + '% in 4 weeks');
    add('Weekly RSI', rs >= 55 ? 1 : rs <= 45 ? -1 : 0, rs.toFixed(1));
  } catch (e) { }
  try { const c = await wkly('ETHBTC', 60), e = last(ema(c, 20)); if (e > 0) add('ETH/BTC vs 20-week EMA', last(c) > e ? 1 : -1, `${n2(last(c))} vs ${n2(e)}`) } catch (e) { }
  try {
    const at = (a, t) => { let v = null; for (const p of a) if (p[0] <= t + H) v = p[1]; return v }; let a = 0, b = 0;
    for (const id of ['tether', 'usd-coin']) { const m = (await J(`https://api.coingecko.com/api/v3/coins/${id}/market_chart?vs_currency=usd&days=120&interval=daily`, CGH)).market_caps, x = at(m, wkEnd), y = at(m, wkEnd - 90 * DAY); if (!(x > 0 && y > 0)) throw new Error('no history'); a += x; b += y }
    const ch = pct(a, b); add('Stablecoin supply', ch >= 2 ? 1 : ch < 0 ? -1 : 0, ch.toFixed(1) + '% in 90 days');
  } catch (e) { }
  try {
    const x = UNI.hl.get('XYZ100'), c = (await DVC.candles(J, HO, 'hl', x.s, '1d', T0 - 420 * DAY)).filter(k => k.t + DAY <= wkEnd && new Date(k.t).getUTCDay() % 6).map(k => k.c), e = last(ema(c, 100));
    if (e > 0) add('Nasdaq vs 100-day EMA', last(c) > e ? 1 : -1, `${n2(last(c))} vs ${n2(e)}`);
  } catch (e) { }
  /* keep a fuller reading of the same week over a thinner retry */
  const s = r.reduce((q, x) => q + x[1], 0);
  if (!wk || wk.w !== wkEnd || r.length >= wk.n) wk = { w: wkEnd, t: T0, n: r.length, s, st: s >= 2 ? 1 : s <= -2 ? -1 : 0, r }; else wk.t = T0;
  console.log(`weekly tier: ${DVC.WKN[wk.st]} (${wk.s}), ${wk.n} of 6 inputs: ${wk.r.map(x => x.join(' ')).join(' | ')}`);
}
const against = (c, side) => DVC.wkFit(wk, c, side) === 'against' ? `\n⚠️ Against the weekly Risk Regime tier (${DVC.WKN[wk.st]})` : '';
/* a coin pings only when its A setup is on 30m or up and the target is at least as far as the stop (no target: no ping) */
const worth = (tf, t, tg) => !DVC.FAST.has(tf) && !!tg && DVC.rewardRisk(t.entry, t.pb, tg.p) >= 1;
const rrTxt = (c, t, tg) => { const x = tg && DVC.rewardRisk(t.entry, t.pb, tg.p); return x == null ? '' : ` · Reward/risk ${x.toFixed(1)}` };

/* levels a coin shows, as the page does with everything switched on */
const pxOf = c => { for (const tf of ['5m', '15m', '1d']) { const e = CS.get(c + '|' + tf); if (e) return e.cs[e.cs.length - 1].c } return null };
const lvOf = (c, prims) => { const d = CS.get(c + '|1d'), w = CS.get(c + '|1w'), m = CS.get(c + '|1M'); return DVC.levels(LV[c], d && d.cs[d.cs.length - 1], pxOf(c), prims === false ? null : { d: d && d.cs, w: w && w.cs, m: m && m.cs }, null) };
const fmt = (c, p) => { if (p == null || !isFinite(p)) return '–'; if (isIdx(c)) return c.endsWith('.D') ? p.toFixed(3) + '%' : c === 'DXY' ? p.toFixed(3) : c.includes('/') ? (p / 1e6).toFixed(3) + 'M' : p >= 1e12 ? '$' + (p / 1e12).toFixed(3) + 'T' : '$' + (p / 1e9).toFixed(1) + 'B'; const d = p >= 1000 ? 1 : p >= 10 ? 2 : p >= 1 ? 3 : p >= .01 ? 5 : 8; return p.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }) };
const mins = ms => { const m = Math.max(0, Math.round(ms / MIN)); return m < 60 ? m + 'm' : Math.floor(m / 60) + 'h ' + (m % 60) + 'm' };

/* a coin's other signals when a divergence triggers: its other live divergences, plus patterns past their level from the pattern
   scanner's last save (3 hours old at most). Logged as counts, to see whether stacked setups win more */
let PJ; const DS = new Map();
const pats = async () => { if (PJ === undefined) try { PJ = await J(`https://raw.githubusercontent.com/${process.env.GITHUB_REPOSITORY || 'TbagDonkey/Flow'}/patterns/patterns.json?t=${T0}`); if (!(T0 - PJ.t < 3 * H)) PJ = null } catch (e) { PJ = null } return PJ };
async function stackAt(c, t) {
  const P = await pats(); if (!P) return null; const L = lvOf(c), px = pxOf(c);
  if (!DS.has(c)) { const D = []; for (const tf of DVC.TFS) { const e = CS.get(c + '|' + tf); if (!e) continue; for (const side of ['bull', 'bear']) { const s = e.sc.sides[side].setup; if (!s) continue;
    let fo = null; try { fo = await DVC.flow(J, HO, c, Object.assign({}, s, { tt: s.state === 'trig' ? s.tt : T0 }), e.cs, syms(c)) } catch (er) { }
    D.push({ tf, side, d: side === 'bull' ? 1 : -1, f: DVC.sigFlow(fo && fo.verdict), at: Math.abs(px - s.pb) <= 3 * e.sc.atr && DVC.near(L, s.pb, e.sc.atr, 1).length > 0 }) } } DS.set(c, D) }
  const S = DS.get(c).filter(x => !(x.tf === t.tf && x.side === t.side)), C = P.c[c];
  if (C) for (const tf of PTC.TFS) { const e = C.tf[tf]; if (!e || T0 > e.ce + 3 * PTC.TF[tf].ms) continue; for (const p of e.p) {
    if (!PTC.isOn(p.n)) continue; const d = p.st ? p.d : p.br && p.br.t > e.ce ? p.br.d : 0; if (!d || (p.st && (!PTC.alive(p, px) || !PTC.fresh(p, tf, T0)))) continue;
    const w = P.fw && P.fw[[c, tf, p.n, p.kt].join('|')], f = P.fl && P.fl[c + '|' + p.id]; S.push({ d, pat: 1, f: DVC.sigFlow(f && f.verdict, p.st && w && !w.e && w.s) }) } }
  return DVC.agree(S, t.side === 'bull' ? 1 : -1);
}

/* triggers since the last run, logged with flow; results of open trades */
const keep = x => (x.res === 'run' && x.u || x.tt) > T0 - 90 * DAY;
const LOG = (old.log || []).filter(keep), SEEN = old.seen || {}, SENT = old.sent || {}, msgs = [];
for (const k in SENT) if (SENT[k] < T0 - (k.startsWith('3d|') ? 90 : 7) * DAY) delete SENT[k];
const shown = [...new Set(WATCH.concat(DVC.IDX))];
/* indexes (crypto and the S&P 500 / XYZ100 perps) have no flow, so they cannot be A setups. They ping by their own rule: a divergence
   at a level on 30m and up, once when it forms and once when a close confirms it (in the last 6 hours) */
const INDEX = new Set(DVC.IDX.concat(['SP500', 'XYZ100']));
/* a confirmed divergence that already pinged as forming says so */
const was = (c, tf, t, e) => SENT[c + '|' + tf + '|' + t.side + '|' + e.cs[t.ia].t + '|F'] ? 'Pinged earlier as forming\n' : '';
const idxMsg = (c, tf, side, what, lv, line) => `📊 ${side === 'bull' ? '🟢' : '🔴'} **INDEX ${c} ${tf} ${side === 'bull' ? 'bullish' : 'bearish'} divergence, ${what}** at ${lv.name} **${fmt(c, lv.p)}**\n${line}\nNo flow reading for indexes${DVC.IDXN[c] ? ` · ${c} ${side === 'bull' ? 'up' : 'down'} means ${DVC.IDXN[c][side === 'bull' ? 0 : 1]}` : ''}`;
for (const c of shown) for (const tf of DVC.TFS) {
  const e = CS.get(c + '|' + tf); if (!e) continue; const k = c + '|' + tf, since = SEEN[k] || T0 - Math.max(2 * DVC.TF[tf].ms, 30 * MIN);
  for (const t of e.sc.trig) {
    if (t.tt <= since || t.tt > T0) continue; const id = k + '|' + t.side + '|' + t.tb; if (LOG.some(x => x.id === id)) continue;
    const L = lvOf(c), lv = DVC.near(L, t.pb, t.atr, 1), tg = DVC.target(isIdx(c) ? L : lvOf(c, false), t);
    let fo = null; if (!isIdx(c)) try { fo = await DVC.flow(J, HO, c, t, e.cs, syms(c)) } catch (er) { }
    let sk = null; if (!isIdx(c)) try { sk = await stackAt(c, t) } catch (er) { }
    LOG.push({ id, c, tf, side: t.side, tb: t.tb, tt: t.tt, pb: t.pb, entry: t.entry, atr: t.atr, lvl: lv[0] ? lv[0].name : null, lp: lv[0] ? lv[0].p : null, tg: tg ? tg.p : null, tgn: tg ? tg.name : null, fv: fo ? fo.verdict : 'unknown', fc: fo ? fo.c.map(x => [x.k, x.v]) : [], cvd: fo ? !!fo.cvd : false, wk: DVC.wkFit(wk, c, t.side), sk, res: 'run', src: 'gh' });
    if (INDEX.has(c)) {
      if (!t.rs && T0 - t.tt < 6 * H && lv[0] && !DVC.FAST.has(tf) && !SENT[id + '|T']) {
        SENT[id + '|T'] = T0; const bull = t.side === 'bull';
        msgs.push(idxMsg(c, tf, t.side, 'CONFIRMED', lv[0], `${was(c, tf, t, e)}At ${fmt(c, t.entry)}, closed ${bull ? 'above' : 'below'} ${fmt(c, t.bt)} ${mins(T0 - t.tt)} ago · Fails on a close ${bull ? 'below' : 'above'} ${fmt(c, t.pb)}${tg ? ` · Target ${fmt(c, tg.p)}${rrTxt(c, t, tg)}` : ''}`));
      }
    } else if (!t.rs && DVC.isA(lv[0], fo && fo.verdict) && worth(tf, t, tg) && !SENT[id + '|T']) {
      SENT[id + '|T'] = T0; const bull = t.side === 'bull';
      msgs.push(`${bull ? '🟢' : '🔴'} **${c} ${tf} ${bull ? 'bullish' : 'bearish'} divergence, CONFIRMED** (A setup) at ${fmt(c, t.entry)} (closed ${bull ? 'above' : 'below'} ${fmt(c, t.bt)}, ${mins(T0 - t.tt)} ago)\n${was(c, tf, t, e)}Level: ${lv[0].name} **${fmt(c, lv[0].p)}**${tg ? ` · Target ${fmt(c, tg.p)} (${tg.name})` : ''} · Stop ${bull ? 'below' : 'above'} ${fmt(c, t.pb)}${rrTxt(c, t, tg)}${fo ? `\n${DVC.VERDICT[fo.verdict]}: ${fo.c.filter(x => x.v).map(x => x.t).join('; ') || 'nothing clear'}` : ''}${against(c, t.side)}`);
    }
  }
  const last = e.cs[e.sc.nC - 1]; if (last) SEEN[k] = DVC.tfEnd(last.t, tf);
}
/* forming divergences at a level, logged apart from the confirmed ones: from the div candle's close, or from the price now when seen while its candle is open (o) */
const RLOG = (old.rlog || []).filter(keep), RID = new Set(RLOG.map(x => x.id)), rkey = (c, tf, side, ta) => [c, tf, side, ta].join('|'), RSEEN = old.rseen || T0 - 2 * H;
for (const c of shown) { let L = null; for (const tf of DVC.TFS) {
  const e = CS.get(c + '|' + tf); if (!e) continue; const R = e.sc.reg.filter(t => t.tt > RSEEN && t.tt <= T0);
  for (const side of ['bull', 'bear']) { const s = e.sc.sides[side].setup; if (s && s.state === 'forming') R.push(Object.assign({}, s, { tt: T0, entry: e.cs[e.cs.length - 1].c, atr: e.sc.atr, o: 1 })) }
  for (const t of R) {
    const id = rkey(c, tf, t.side, t.ta) + '|R'; if (RID.has(id)) continue; L = L || lvOf(c); const lv = DVC.near(L, t.pb, t.atr, 1); if (!lv.length) continue; RID.add(id);
    const tg = DVC.target(isIdx(c) ? L : lvOf(c, false), t); let fo = null; if (!isIdx(c)) try { fo = await DVC.flow(J, HO, c, t, e.cs, syms(c)) } catch (er) { }
    RLOG.push({ id, c, tf, side: t.side, reg: 1, o: t.o, tb: t.tb, tt: t.tt, pb: t.pb, entry: t.entry, atr: t.atr, lvl: lv[0].name, lp: lv[0].p, tg: tg ? tg.p : null, tgn: tg ? tg.name : null, fv: fo ? fo.verdict : 'unknown', fc: fo ? fo.c.map(x => [x.k, x.v]) : [], cvd: fo ? !!fo.cvd : false, wk: DVC.wkFit(wk, c, t.side), res: 'run' });
  }
} }
/* entries logged before results were scored by RSI are scored from the start when the scan still finds the same divergence, and dropped when it does not */
const redo = (x, e) => { if (!x.reg && !e.sc.trig.some(t => t.side === x.side && t.tb === x.tb && t.tt === x.tt)) return false; delete x.mfe; delete x.at; x.res = 'run'; return true };
for (const L of [LOG, RLOG]) for (let i = L.length - 1; i >= 0; i--) {
  const x = L[i], e = CS.get(x.c + '|' + x.tf); if (!e) continue;
  if (!DVC.SCORED.has(x.res) && !redo(x, e)) { L.splice(i, 1); continue }
  if (x.res === 'run') Object.assign(x, DVC.score(e.cs, x, x));
}
/* over the size limit the oldest finished ones go, 5m and 15m first, so slower ones stay until they finish */
const trim = (L, n) => { for (const f of [x => DVC.FAST.has(x.tf), () => true]) { let d = L.length - n; L = L.filter(x => !(d > 0 && x.res !== 'run' && f(x) && d--)) } return L };

/* divergences at a level right now: the page's top rows, and a Discord ping the first time each forming one is seen as an A setup worth a ping (indexes: see INDEX) */
const live = [];
for (const c of shown) {
  const L = lvOf(c), px = pxOf(c);
  for (const tf of DVC.TFS) {
    const e = CS.get(c + '|' + tf); if (!e) continue;
    for (const side of ['bull', 'bear']) {
      const s = e.sc.sides[side].setup; if (!s) continue; if (px == null || Math.abs(px - s.pb) > 3 * e.sc.atr) continue; const nr = DVC.near(L, s.pb, e.sc.atr, 1); if (!nr.length) continue;
      live.push({ c, tf, side, state: s.state, pb: s.pb, bt: s.bt, lvl: nr[0].name, lp: nr[0].p, px });
      const key = c + '|' + tf + '|' + side + '|' + s.ta + '|F'; // one forming ping per div; confirmed ones ping above
      if (SENT[key] || !DVC.regFresh(s, px, T0)) continue;
      const bull = side === 'bull', open = s.state === 'forming', cl = mins(s.closeAt - T0), beat = `${bull ? 'above' : 'below'} ${fmt(c, s.bt)}`;
      const stage = open ? `Candle still open, closes in ${cl}: the div can still vanish` : s.state === 'trig_live' ? `Confirms if it holds ${beat} (in ${cl})` : `Waiting for a close ${beat}`;
      if (INDEX.has(c)) {
        if (DVC.FAST.has(tf)) continue; SENT[key] = T0;
        msgs.push(idxMsg(c, tf, side, 'FORMING', nr[0], `Now ${fmt(c, px)} · ${bull ? 'Low' : 'High'} ${fmt(c, s.pb)}\n${stage}`)); continue;
      }
      const t = { side, entry: px, pb: s.pb, atr: e.sc.atr }, tg = DVC.target(lvOf(c, false), t);
      if (!worth(tf, t, tg)) continue;
      let fo = null; try { fo = await DVC.flow(J, HO, c, Object.assign({}, s, { tt: T0 }), e.cs, syms(c)) } catch (er) { }
      if (!DVC.isA(true, fo && fo.verdict)) continue; SENT[key] = T0;
      msgs.push(`${bull ? '🟢' : '🔴'} **${c} ${tf} ${bull ? 'bullish' : 'bearish'} divergence, FORMING** (A setup) at ${nr[0].name} **${fmt(c, nr[0].p)}**\nPrice ${fmt(c, px)} · ${bull ? 'low' : 'high'} ${fmt(c, s.pb)}${tg ? ` · Target ${fmt(c, tg.p)}${rrTxt(c, t, tg)}` : ''}\n${stage}\n${DVC.VERDICT.backs}: ${fo.c.filter(x => x.v).map(x => x.t).join('; ')}${against(c, side)}`);
    }
  }
}

/* 3 drives for the page's 3 drives tab: the watchlist and indexes on every timeframe, then the rest of the Top 500 with $5M+ volume on
   2h and up, each chart again once its candle has closed. The page reads the lower timeframes of those live. rt = when it was read */
const D3 = [], d3of = (c, tf, cs, w) => { for (const s of DVC.drives(cs, tf)) D3.push(Object.assign({ c, px: cs[cs.length - 1].c, rt: Date.now() }, w ? { w: 1 } : {}, s, s.k === 'conf' || s.k === 'third' ? { ln: DVC.driveLine(cs, s) } : {})) };
for (const c of shown) for (const tf of DVC.TFS) { const e = CS.get(c + '|' + tf); if (e) d3of(c, tf, e.cs) }
let wide = old.wide || { t: 0, a: [], at: {} };
if (T0 - wide.t > DAY) try {
  const a = []; for (const p of [1, 2]) { a.push(...await J(`https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=250&page=${p}`, CGH)); await sleep(1500) }
  wide = { t: T0, at: wide.at, a: [...new Set(a.filter(x => x.total_volume >= 5e6 && !DERIV(x) && !/restak|tokeni[sz]ed|xstock/i.test(x.name) && !(/USD|EUR/i.test(x.symbol) && x.current_price > .95 && x.current_price < 1.05)).map(x => String(x.symbol).toUpperCase()))].filter(s => !SKIP.has(s) && !DVC.STK.has(s)) };
} catch (e) { console.log('wide list', e.message) }
const more = wide.a.filter(c => !shown.includes(c) && prim(c)), wj = [], wdone = new Set();
for (const tf of ['2h', '4h', '12h', '1d', '1w', '1M']) for (const c of more) if (!(wide.at[c + '|' + tf] > T0)) wj.push([c, tf]);
/* their charts read this run, for the stretched log below */
const WC = new Map();
await pool(wj, 6, async ([c, tf]) => { if (Date.now() - T0 > 5 * MIN) return; const k = c + '|' + tf, have = CS.get(k), p = prim(c), cs = have ? have.cs : await DVC.candles(J, HO, p.v, p.s, tf, null, 300, p.m); if (!cs.length) return;
  d3of(c, tf, cs, 1); if (!have && cs.length > 20) WC.set(k, { cs, v: p.v, sc: DVC.divScan(cs, tf) }); wdone.add(k); wide.at[k] = DVC.tfEnd(cs[cs.length - 1].t, tf) });
for (const x of old.d3 || []) if (x.w && more.includes(x.c) && !wdone.has(x.c + '|' + x.tf)) D3.push(x);
for (const k in wide.at) if (!more.includes(k.split('|')[0])) delete wide.at[k];
console.log(`3 drives: ${D3.length} on the list, ${more.length} more coins, ${wdone.size} of ${wj.length} of their charts read`);

/* log of divergences on stretched coins with each turning sign at that moment, to learn which signs are worth anything. No pings.
   f = forming (else confirmed), x = the leg's most extreme RSI, s = sign: 1 showing, 0 not; signs without data are left out,
   oi = the biggest open interest drop in %, v = version of the sign rules (older entries are dropped).
   s.near = at a level (lvl, lp), watchlist only, as POCs are kept for the watchlist.
   rs = strength vs BTC (rank r of n, k = 1 strong / -1 weak), s.str = strong and oversold, or weak and overbought.
   Watchlist: every timeframe, stretched as the page reads it. Other coins: 2h and up, when that chart itself is past 80 / 20 */
const TLOG = (logs.tlog || old.tlog || []).filter(x => x.v === 2 && keep(x)), TID = new Set(TLOG.map(x => x.id)), FUND = new Map(), tq = [];
try { const [m, cx] = await J('https://api.hyperliquid.xyz/info', { method: 'POST', headers: { 'Content-Type': 'application/json', 'User-Agent': 'flow-scanner' }, body: JSON.stringify({ type: 'metaAndAssetCtxs' }) }); m.universe.forEach((u, i) => { const f = cx[i] && +cx[i].funding; if (Number.isFinite(f)) FUND.set(u.name, f * 800) }) } catch (e) { }
const fundOf = async y => { if (y.hl && FUND.has(y.hl)) return FUND.get(y.hl); if (!y.okx) return null; try { const r = await J('https://www.okx.com/api/v5/public/funding-rate?instId=' + y.okx), d = r.data[0], hrs = (+d.nextFundingTime - +d.fundingTime) / H; return Number.isFinite(+d.fundingRate) && d.fundingRate !== '' ? +d.fundingRate * 100 * 8 / (hrs > 0 ? hrs : 8) : null } catch (e) { return null } };
const tScan = (c, tf, e, side, w) => {
  const R = e.sc.trig.filter(t => !t.rs).map(t => [t, 0, t.it + 1]).concat(e.sc.reg.map(t => [t, 1, t.ib + 1])).filter(([t]) => t.side === side && t.tt <= T0 && T0 - t.tt < 2 * H), s = e.sc.sides[side].setup, x = e.sc.ext[side];
  if (s && s.state === 'forming') R.push([Object.assign({}, s, { tt: T0, entry: e.cs[e.cs.length - 1].c }), 1, e.sc.nC]);
  if (x) for (const [t, f, n] of R) { const id = [c, tf, side, e.cs[t.ia].t, f ? 'F' : 'C'].join('|'); if (!TID.has(id)) { TID.add(id); tq.push({ id, c, tf, side, e, t, f, n, w, x: x.x }) } }
};
for (const c of WATCH) { if (INDEX.has(c) || DVC.STK.has(c)) continue; for (const side of ['bull', 'bear']) if (DVC.stretchOf(DVC.TFS.map(tf => { const e = CS.get(c + '|' + tf); return [tf, e && e.sc] }), side)) for (const tf of DVC.TFS) { const e = CS.get(c + '|' + tf); if (e) tScan(c, tf, e, side) } }
for (const [k, e] of WC) { const [c, tf] = k.split('|'); for (const side of ['bull', 'bear']) { const x = e.sc.ext[side]; if (x && x.x >= DVC.ST.hot) tScan(c, tf, e, side, 1) } }
/* strength against BTC, ranked within the watchlist; other coins are measured against it */
const RS = DVC.strength(c => { const e = CS.get(c + '|4h') || WC.get(c + '|4h'); return e && e.cs }, WATCH, [...new Set(tq.filter(x => x.w).map(x => x.c))]);
let tDone = 0;
await pool(tq, 4, async ({ id, c, tf, side, e, t, f, n, w, x }) => {
  if (Date.now() - T0 > 6 * MIN) return;
  const y = syms(c), X = await DVC.turnData(J, HO, c, e.cs, n, tf, y), pocs = !w && !!LV[c] && Object.keys(LV[c]).length > 0;
  const L = w ? [] : lvOf(c), at = DVC.atLevel(L, t.pb, t.atr || e.sc.atr, 1, pocs), s = {}; if (at.v != null) s.near = at.v;
  const q = RS.by.get(c), fit = DVC.strFit(q, side), r1 = v => +v.toFixed(1); if (fit != null) s.str = fit;
  let oi; for (const g of DVC.turnSigns(e.cs, n, tf, side, { L, pocs, f8: await fundOf(y), X })) { if (g.v != null) s[g.k] = g.v; if (g.k === 'flush') oi = g.x }
  TLOG.push({ v: 2, id, c, tf, side, oi, lvl: at.l ? at.l.name : undefined, lp: at.l ? at.l.p : undefined, rs: q ? { r: q.r, n: q.n, k: q.k, d1: r1(q.d1), d7: r1(q.d7), d30: r1(q.d30) } : undefined, f: f || undefined, w, tb: t.tb, tt: t.tt, pb: t.pb, entry: t.entry, x: +(side === 'bull' ? 100 - x : x).toFixed(1), s, res: 'run' }); tDone++;
});
for (const x of TLOG) { if (x.res !== 'run') continue; const k = x.c + '|' + x.tf, e = CS.get(k) || WC.get(k); if (e) Object.assign(x, DVC.score(e.cs, x, x)) }
console.log(`stretched log: ${tDone} of ${tq.length} new, ${TLOG.length} in all`);

/* log of 3 drives and how each did, scored like the divergences: from the confirming close, or for forming ones (f) from the price when
   first seen, against a stop past the third peak. Finished ones still on the list are added too, so those that came and went between two
   runs are not missed. n = drives in the run, w = not on the watchlist, tb = the third peak. Lists carried over from an earlier run are left out */
const DLOG = (logs.dlog || []).filter(keep), DID = new Set(DLOG.map(x => x.id)); let dNew = 0;
for (const x of D3) {
  if (x.k === 'two' || x.rt < T0) continue; const f = x.k === 'third', tt = f ? x.rt : x.at, id = [x.c, x.tf, x.side, f ? x.d[1].t : x.t0, f ? 'F' : x.d[2].t + '|C'].join('|');
  if (DID.has(id) || tt < T0 - 90 * DAY) continue; DID.add(id); dNew++;
  DLOG.push({ id, c: x.c, tf: x.tf, side: x.side, f: f ? 1 : undefined, w: x.w, n: x.n, tb: x.d[2].pt, tt, pb: x.stop, entry: f ? x.px : x.entry, res: 'run' });
}
for (const x of DLOG) { if (x.res !== 'run') continue; const k = x.c + '|' + x.tf, e = CS.get(k) || WC.get(k); if (e) Object.assign(x, DVC.score(e.cs, x, x)) }
console.log(`3 drives log: ${dNew} new, ${DLOG.length} in all`);

/* 3 drive pings for the watchlist and indexes on every timeframe: forming while the third peak is new, confirmed on a candle close, once each */
let n3 = 0;
for (const x of D3) {
  const cl = x.k === 'conf'; if (x.w || (!cl && x.k !== 'third')) continue; const ms = DVC.TF[x.tf].ms, bull = x.side === 'bull', rk = ['3d', x.c, x.tf, x.side, x.d[1].t, 'R'].join('|'), key = cl ? '3d|' + x.c + '|' + x.id : rk;
  if (SENT[key] || (cl ? T0 - x.at > 3 * H : T0 - DVC.tfEnd(x.d[2].pt, x.tf) > 3 * ms)) continue; SENT[key] = T0; n3++;
  const far = Math.abs(x.stop / x.px - 1) * 100, rsi = `RSI ${x.d.map(d => Math.round(d.r)).join(', ')}`, w = bull ? 'below' : 'above';
  msgs.push(`${bull ? '🟢' : '🔴'} **${INDEX.has(x.c) ? 'INDEX ' : ''}${x.c} ${x.tf} ${bull ? 'bullish' : 'bearish'} 3 DRIVE, ${cl ? 'CONFIRMED' : 'FORMING'}**\n` + (cl
    ? `${SENT[rk] ? 'Pinged earlier as forming. ' : ''}Third peak confirmed at ${fmt(x.c, x.entry)}, ${mins(T0 - x.at)} ago\nPrice ${fmt(x.c, x.px)} · Stop ${w} ${fmt(x.c, x.stop)} (${far.toFixed(1)}% away) · ${rsi}`
    : `Third ${bull ? 'low' : 'high'} at ${fmt(x.c, x.stop)}, no close yet, so it can still vanish\nPrice ${fmt(x.c, x.px)} · Candle closes in ${mins(x.closeAt - T0)} · ${rsi}`));
}
console.log(`3 drive pings: ${n3}`);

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

fs.writeFileSync(path.join(OUT, 'logs.json'), JSON.stringify({ v: 1, t: T0, tlog: trim(TLOG, 20000), dlog: trim(DLOG, 20000) }));
fs.writeFileSync(path.join(OUT, 'scan.json'), JSON.stringify({ v: 1, t: T0, src: SRC, g, cg, wk, fx, stab, lv: LV, log: trim(LOG, 3000), rlog: trim(RLOG, 2000), rseen: T0, tlog: trim(TLOG, 2000), seen: SEEN, sent: SENT, outbox: OUTBOX, live, d3: D3, wide }));
console.log('sources', JSON.stringify(SRC));
console.log(`scan.json ${(fs.statSync(path.join(OUT, 'scan.json')).size / 1024).toFixed(0)} KB: ${live.length} at a level, ${LOG.length} logged confirmed, ${RLOG.length} logged forming, ${msgs.length} Discord messages, ${((Date.now() - T0) / 1000).toFixed(0)}s`);
