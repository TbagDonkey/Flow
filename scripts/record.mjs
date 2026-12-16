/* Records dashboard history so the page has it the moment it opens.
   Run by .github/workflows/record.yml every 15 minutes. Usage: node scripts/record.mjs <data dir>
   Writes two files into the data dir (the `data` branch), read by index.html from raw.githubusercontent.com:
     indexes.json  Indexes tab: one point per run for 30 days, plus the latest full snapshot (1h/24h/7d ago values)
     flow.json     Top 500 universe, Hyperliquid and Bybit price / open interest / funding series,
                   Top 500 signal log, and areas of interest per watchlist coin (24h volume profile, lasting walls, book imbalance samples)
   No keys needed. CG_KEY (a free CoinGecko demo key) is used if the repo has that secret.
   Exchanges that block GitHub's US runners (Binance answers 451) are tried, then skipped or swapped for a mirror. */
import fs from 'node:fs';
import path from 'node:path';

const OUT = process.argv[2] || 'out';
const ROOT = path.dirname(path.dirname(new URL(import.meta.url).pathname));
const T = Date.now(), MIN = 60000, H = 36e5, DAY = 864e5;
const SRC = {};
const sleep = ms => new Promise(r => setTimeout(r, ms));
const r6 = v => v == null || !isFinite(v) ? null : +(+v).toPrecision(6);
const tm = t => Math.round(t / MIN); // minutes since epoch
fs.mkdirSync(OUT, { recursive: true });
const readJ = f => { try { return JSON.parse(fs.readFileSync(path.join(OUT, f), 'utf8')) } catch (e) { return null } };
const writeJ = (f, o) => fs.writeFileSync(path.join(OUT, f), JSON.stringify(o));

async function getJ(url, opt, label, tries = 2) {
  for (let i = 0; ; i++) {
    const c = new AbortController(), to = setTimeout(() => c.abort(), 15000);
    try {
      const r = await fetch(url, Object.assign({ headers: { 'User-Agent': 'flow-history-recorder' } }, opt, { signal: c.signal }));
      if (r.status === 429 && i < tries) { await sleep(8000 * (i + 1)); continue }
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const j = await r.json(); if (label) SRC[label] = 'ok'; return j;
    } catch (e) {
      if (i < tries && e.name === 'AbortError') continue;
      if (label && SRC[label] !== 'ok') SRC[label] = e.name === 'AbortError' ? 'timed out' : String(e.message).slice(0, 60);
      throw e;
    } finally { clearTimeout(to) }
  }
}
const hlInfo = (body, label) => getJ('https://api.hyperliquid.xyz/info', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }, label);
async function pool(items, n, fn) { let i = 0; await Promise.all(Array.from({ length: n }, async () => { while (i < items.length) { const x = items[i++]; try { await fn(x) } catch (e) { } await sleep(100) } })) }

/* ---- shared with index.html (keep in step) ---- */
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const WATCH = (html.match(/const WATCH='([^']+)'/) || [, ''])[1].split(' ').filter(Boolean);
const STK = new Set((html.match(/const STOCKS='([^']+)'/) || [, ''])[1].split(' ').filter(Boolean)); // stocks: Hyperliquid only, busiest dex
const COMMOD = ['CL', 'GOLD', 'SILVER', 'SP500', 'XYZ100'];
const clean = s => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 14);
const nice = v => { if (!(v > 0)) return 1; const p = 10 ** Math.floor(Math.log10(v)), f = v / p; return (f < 1.5 ? 1 : f < 3 ? 2 : f < 7 ? 5 : 10) * p };
const whaleDefault = c => ['BTC', 'ETH'].includes(c) ? 100000 : ['SOL', 'XRP', 'DOGE', 'BNB', 'HYPE'].concat(COMMOD).includes(c) ? 50000 : 10000;
const SC_SKIP = new Set('USDT USDC DAI FDUSD TUSD USDE USDS PYUSD USD1 USDD FRAX USDP GUSD BUSD RLUSD USDX USDG USD0 SUSDE SUSDS EURC EURS USDB USDF USDAI BFUSD USYC USTB BUIDL OUSG USDTB USDO USR DEUSD CRVUSD GHO LUSD SUSD AUSD USDY USDL USDM XSGD EURT WBTC WETH STETH WSTETH WEETH EETH CBBTC RETH METH CMETH WBETH LBTC SOLVBTC CLBTC BTCB WBNB JITOSOL MSOL BNSOL JUPSOL BBSOL SSOL EZETH RSETH PUFETH OSETH SWETH ETHX SAVAX TBTC KBTC FBTC UNIBTC PUMPBTC ENZOBTC SOLVBTCBBN LSETH OETH SFRXETH FRXETH STKAAVE'.split(' '));
const SCPRE = /^(1000000|100000|10000|1000|1M)(?=[A-Z])/;
function vprofile(rows, px) {
  rows = rows.filter(r => r.v > 0 && isFinite(r.h) && isFinite(r.l) && r.h > 0 && r.l > 0); if (rows.length < 4 || !(px > 0)) return null;
  const bs = nice(px * .001), m = new Map(); let tot = 0;
  rows.forEach(r => { const a = Math.floor(Math.min(r.l, r.h) / bs), b = Math.floor(Math.max(r.l, r.h) / bs), n = b - a + 1; if (n > 400) return; for (let k = a; k <= b; k++)m.set(k, (m.get(k) || 0) + r.v / n); tot += r.v });
  if (!m.size) return null; const ks = [...m.keys()], k0 = Math.min(...ks), k1 = Math.max(...ks), arr = []; for (let k = k0; k <= k1; k++)arr.push(m.get(k) || 0);
  const sm = arr.map((v, i) => (v * 2 + (arr[i - 1] || 0) + (arr[i + 1] || 0)) / 4); let pi = 0; sm.forEach((v, i) => { if (v > sm[pi]) pi = i });
  let lo = pi, hi = pi, acc = arr[pi]; while (acc < tot * .7 && (lo > 0 || hi < arr.length - 1)) { const dn = lo > 0 ? arr[lo - 1] : -1, up = hi < arr.length - 1 ? arr[hi + 1] : -1; if (up >= dn) { hi++; acc += arr[hi] } else { lo--; acc += arr[lo] } }
  const P = i => (k0 + i + .5) * bs, band = i => (arr[i - 1] || 0) + arr[i] + (arr[i + 1] || 0), mean = tot / arr.length, pk = [], vl = [];
  const z = i => sm[i] ?? 0;
  for (let i = 0; i < sm.length; i++) {
    const v = sm[i];
    if (v >= z(i - 1) && v >= z(i + 1) && v >= z(i - 2) && v >= z(i + 2) && v > mean * 1.2) pk.push({ i, v });
    if (i > lo && i < hi && v <= z(i - 1) && v <= z(i + 1) && v <= z(i - 2) && v <= z(i + 2) && v < sm[pi] * .35) vl.push({ i, v })
  }
  pk.sort((a, b) => b.v - a.v); const hv = []; for (const q of pk) { if (Math.abs(q.i - pi) <= 3 || hv.some(z => Math.abs(z.i - q.i) <= 3)) continue; hv.push(q); if (hv.length >= 4) break }
  vl.sort((a, b) => a.v - b.v); const lv = []; for (const q of vl) { if (lv.some(z => Math.abs(z.i - q.i) <= 3)) continue; lv.push(q); if (lv.length >= 3) break }
  return { bs, tot: r6(tot), poc: r6(P(pi)), pocV: r6(band(pi)), vah: r6((k0 + hi + 1) * bs), val: r6((k0 + lo) * bs), hvn: hv.map(q => ({ price: r6(P(q.i)), v: r6(band(q.i)) })), lvn: lv.map(q => ({ price: r6(P(q.i)), v: r6(band(q.i)) })) };
}
const IXF = {
  'TOTAL': c => c.T, 'TOTAL2': c => c.T - c.btc, 'TOTAL3': c => c.T - c.btc - c.eth, 'OTHERS': c => c.T - c.top10,
  'BTC.D': c => c.btc / c.T * 100, 'ETH.D': c => c.eth / c.T * 100, 'SOL.D': c => c.sol / c.T * 100, 'OTHERS.D': c => (c.T - c.top10) / c.T * 100,
  'USDT.D': c => c.usdt / c.T * 100, 'USDC.D': c => c.usdc / c.T * 100, 'USDT.D+USDC.D': c => (c.usdt + c.usdc) / c.T * 100,
  'OTHERS/BTC': c => c.bp ? (c.T - c.top10) / c.bp : null, 'ETH/BTC': c => c.bp && c.ep ? c.ep / c.bp : null, 'BTC/GOLD': c => c.bp && c.gp ? c.bp / c.gp : null
};
const IXW = [1, 24, 168];
function ixBuild(G, m, gold, sup) {
  const T0 = G.total_market_cap && G.total_market_cap.usd, tc = G.market_cap_change_percentage_24h_usd; if (!(T0 > 0) || !m.length) throw new Error('empty CoinGecko answer');
  const pc = (x, h) => h === 1 ? x.price_change_percentage_1h_in_currency : h === 24 ? x.price_change_percentage_24h_in_currency : x.price_change_percentage_7d_in_currency;
  const mcAt = (x, h) => { if (!x || !(x.market_cap > 0)) return 0; if (!h) return x.market_cap; if (h === 24 && x.market_cap_change_24h != null) return x.market_cap - x.market_cap_change_24h; const p = pc(x, h); return p == null ? x.market_cap : x.market_cap / (1 + p / 100) };
  const pxAt = (x, h) => { if (!x || !(x.current_price > 0)) return null; if (!h) return x.current_price; const p = pc(x, h); return p == null ? x.current_price : x.current_price / (1 + p / 100) };
  const by = id => m.find(x => x.id === id), B = by('bitcoin'), E = by('ethereum'), S = by('solana'), UT = by('tether'), UC = by('usd-coin');
  const top = m.filter(x => x.market_cap > 0).sort((a, b) => b.market_cap - a.market_cap), top10 = top.slice(0, 10), sum = h => top.reduce((s, x) => s + mcAt(x, h), 0), s0 = sum(0);
  const C = {};
  for (const h of [0, ...IXW]) {
    const Tt = !h ? T0 : h === 24 && tc != null ? T0 / (1 + tc / 100) : T0 * sum(h) / s0;
    C[h] = { T: Tt, btc: mcAt(B, h), eth: mcAt(E, h), sol: mcAt(S, h), usdt: mcAt(UT, h), usdc: mcAt(UC, h), top10: top10.reduce((s, x) => s + mcAt(x, h), 0), bp: pxAt(B, h), ep: pxAt(E, h), gp: pxAt(gold, h) }
  }
  if (sup) { if (sup.usdt && sup.usdt.d7) C[168].usdt = sup.usdt.d7; if (sup.usdc && sup.usdc.d7) C[168].usdc = sup.usdc.d7 }
  const V = {}; for (const h in C) { V[h] = {}; for (const k in IXF) { const v = IXF[k](C[h]); V[h][k] = v != null && isFinite(v) ? r6(v) : null } }
  return { V, top10: top10.map(x => clean(x.symbol)), gold: gold ? gold.symbol.toUpperCase() : null, n: top.length };
}

/* ---- CoinGecko: indexes + Top 500 universe ---- */
const CGH = process.env.CG_KEY ? { headers: { 'x-cg-demo-api-key': process.env.CG_KEY } } : undefined;
const CG = 'https://api.coingecko.com/api/v3/';
const cg = async (p, label = 'CoinGecko') => { const j = await getJ(CG + p, CGH, label, 3); await sleep(2500); return j };
const oldIx = readJ('indexes.json'), oldFl = readJ('flow.json') || {};
let ixOut = oldIx && oldIx.v === 1 ? oldIx : { v: 1, t: [], k: {}, last: null };
let cgList = oldFl.cg || null;

async function doCoinGecko() {
  let g = null, m1 = null, m2 = null;
  try { g = await cg('global') } catch (e) { }
  try { m1 = await cg('coins/markets?vs_currency=usd&order=market_cap_desc&per_page=250&page=1&price_change_percentage=1h,24h,7d') } catch (e) { }
  try { m2 = await cg('coins/markets?vs_currency=usd&order=market_cap_desc&per_page=250&page=2&price_change_percentage=1h,24h,7d') } catch (e) { }
  if (g && m1) {
    let gold = m1.find(x => x.id === 'pax-gold') || m1.find(x => x.id === 'tether-gold') || (m2 || []).find(x => x.id === 'pax-gold');
    if (!gold) try { gold = (await cg('coins/markets?vs_currency=usd&ids=pax-gold&price_change_percentage=1h,24h,7d'))[0] } catch (e) { }
    const all = m1.concat(gold && !m1.includes(gold) ? [gold] : []);
    /* stablecoin supply 7d, refreshed every 2 hours */
    let sup = ixOut.last && ixOut.last.sup;
    if (!sup || !(T - (sup.t || 0) < 2 * H)) {
      const one = id => cg(`coins/${id}/market_chart?vs_currency=usd&days=8&interval=daily`).then(j => { const a = (j.market_caps || []).filter(p => p[1] > 0); if (a.length < 2) return null; const e = a[a.length - 1], at = ms => a.reduce((b, p) => Math.abs(p[0] - (e[0] - ms)) < Math.abs(b[0] - (e[0] - ms)) ? p : b); return { now: r6(e[1]), d7: r6(at(7 * DAY)[1]), d1: r6(at(DAY)[1]) } }, () => null);
      const usdt = await one('tether'), usdc = await one('usd-coin'); if (usdt || usdc) sup = { t: T, usdt, usdc };
    }
    const c = ixBuild(g.data || {}, all, gold, sup);
    ixOut.last = Object.assign({ t: T, sup }, c);
    ixOut.t.push(T); const n = ixOut.t.length;
    for (const k in IXF) { const a = ixOut.k[k] || (ixOut.k[k] = []); while (a.length < n - 1) a.unshift(null); a.push(c.V[0][k]) }
    /* 30 days */
    let cut = 0; while (cut < ixOut.t.length && ixOut.t[cut] < T - 30 * DAY) cut++;
    if (cut) { ixOut.t = ixOut.t.slice(cut); for (const k in ixOut.k) ixOut.k[k] = ixOut.k[k].slice(cut) }
  }
  if (m1) {
    const a = m1.concat(m2 || []), seen = new Set(), out = [];
    for (const x of a) {
      const s = clean(x.symbol); if (!s || seen.has(s)) continue; seen.add(s);
      if (SC_SKIP.has(s) || /wrapped|staked|bridged|restak|tokeni[sz]ed|xstock/i.test(x.name || '') || (/USD|EUR/.test(s) && x.current_price > .95 && x.current_price < 1.05)) continue;
      out.push({ s, n: String(x.name || '').slice(0, 40), r: x.market_cap_rank, px: r6(x.current_price), mc: r6(x.market_cap), v: r6(x.total_volume), h1: r6(x.price_change_percentage_1h_in_currency), d1: r6(x.price_change_percentage_24h_in_currency), w1: r6(x.price_change_percentage_7d_in_currency) })
    }
    cgList = { t: T, a: out };
  }
}

/* ---- Hyperliquid: price, open interest, funding for every perp (25h for watchlist coins, 3h for the rest) ---- */
const hlSer = oldFl.hl || {}, hlNow = new Map();
async function doHL() {
  let dexes = [''];
  try { const a = await hlInfo({ type: 'perpDexs' }); dexes = [''].concat(a.filter(Boolean).map(d => d.name)) } catch (e) { }
  const W = new Set(WATCH);
  await Promise.all(dexes.map(dex => hlInfo(dex ? { type: 'metaAndAssetCtxs', dex } : { type: 'metaAndAssetCtxs' }, dex ? null : 'Hyperliquid').then(([meta, ctx]) => {
    meta.universe.forEach((u, i) => {
      const c = ctx[i]; if (!c || u.isDelisted) return; const base = u.name.split(':').pop().replace(/^k(?=[A-Z])/, '');
      if (dex && !W.has(base)) return;
      const px = +c.markPx, oi = +c.openInterest, f = +c.funding; hlNow.set(u.name, { px, oi, f });
      const a = hlSer[u.name] || (hlSer[u.name] = []); a.push([tm(T), r6(px), r6(oi), r6(f)]);
    })
  }).catch(() => { })));
  for (const n in hlSer) {
    const base = n.split(':').pop().replace(/^k(?=[A-Z])/, ''), keep = W.has(base) ? 25 * H : 3 * H;
    hlSer[n] = hlSer[n].filter(p => p[0] >= tm(T - keep)); if (!hlSer[n].length) delete hlSer[n];
  }
}

/* ---- Bybit: open interest + funding (often blocked from US runners) ---- */
const bySer = oldFl.by || {}, byNow = new Map();
async function doBybit() {
  try {
    const r = await getJ('https://api.bybit.com/v5/market/tickers?category=linear', null, 'Bybit', 1);
    for (const x of (r.result && r.result.list) || []) {
      if (!x.symbol.endsWith('USDT')) continue; const b = x.symbol.slice(0, -4).replace(SCPRE, ''); if (byNow.has(b)) continue; byNow.set(b, x);
      const a = bySer[b] || (bySer[b] = []); if (+x.openInterest > 0) a.push([tm(T), r6(+x.openInterest)]);
    }
  } catch (e) { }
  for (const b in bySer) { bySer[b] = bySer[b].filter(p => p[0] >= tm(T - 3 * H)); if (!bySer[b].length) delete bySer[b] }
}

/* ---- Binance spot (api.binance.com, else the data-api.binance.vision mirror) and perps ---- */
let BN = null;
async function bnGet(p) {
  const hosts = BN ? [BN] : ['https://api.binance.com', 'https://data-api.binance.vision'];
  let err; for (const h of hosts) { try { const j = await getJ(h + p, null, null, 1); BN = h; SRC['Binance spot'] = 'ok' + (h.includes('vision') ? ' (data-api mirror)' : ''); return j } catch (e) { err = e } }
  if (!SRC['Binance spot']) SRC['Binance spot'] = String(err && err.message).slice(0, 60); throw err;
}
let bn24 = [], bn1h = new Map(), bnPrem = new Map(), bnFInt = {};
async function doBinance() {
  try { bn24 = await bnGet('/api/v3/ticker/24hr?type=MINI') } catch (e) { }
  try { (await getJ('https://fapi.binance.com/fapi/v1/premiumIndex', null, 'Binance perps', 0)).forEach(x => bnPrem.set(x.symbol, { r: +x.lastFundingRate })) } catch (e) { }
  if (bnPrem.size) try { (await getJ('https://fapi.binance.com/fapi/v1/fundingInfo')).forEach(x => bnFInt[x.symbol] = +x.fundingIntervalHours || 8) } catch (e) { }
}

/* ---- Top 500 signal log: the same three signals as the scanner (spot bidding and selling over 30m, 1h, 4h, 12h and 1d; squeeze), logged with first and last time seen ---- */
const sigLog = (oldFl.sig || []).filter(e => e.l >= T - 48 * H);
async function doSignals() {
  const cgA = cgList && cgList.a; if (!cgA || !bn24.length) return;
  const U = new Set(cgA.map(x => x.s)), base = b => { if (U.has(b)) return b; const s = b.replace(SCPRE, ''); return U.has(s) ? s : null };
  const bnS = new Map(); for (const x of bn24) { const sy = x.symbol; if (!sy.endsWith('USDT') || !(+x.quoteVolume > 0) || +x.closeTime < T - 72e5) continue; const b = base(sy.slice(0, -4)); if (b && !bnS.has(b)) bnS.set(b, { sym: sy, v24: +x.quoteVolume, px: +x.lastPrice, o: +x.openPrice }) }
  const syms = [...bnS.values()].sort((a, b) => b.v24 - a.v24).map(x => x.sym);
  const tick = async (win, M) => { for (let i = 0; i < syms.length; i += 100) { try { (await bnGet(`/api/v3/ticker?windowSize=${win}&type=MINI&symbolStatus=TRADING&symbols=${encodeURIComponent(JSON.stringify(syms.slice(i, i + 100)))}`)).forEach(x => M.set(x.symbol, { v: +x.quoteVolume, o: +x.openPrice, px: +x.lastPrice })) } catch (e) { } await sleep(1500) } };
  await tick('1h', bn1h);
  const bnP = new Map(); for (const sy of bnPrem.keys()) { if (!sy.endsWith('USDT')) continue; const b = base(sy.slice(0, -4)); if (b && !bnP.has(b)) bnP.set(b, sy) }
  const hlB = new Map(); for (const n of hlNow.keys()) { if (n.includes(':')) continue; hlB.set(n.replace(/^k(?=[A-Z])/, ''), n) }
  const oiH = (s) => { const a = (hlSer[hlB.get(s)] || []).map(p => ({ t: p[0] * MIN, oi: p[2] })), b = (bySer[s] || []).map(p => ({ t: p[0] * MIN, oi: p[1] })); for (const h of [a, b]) { if (h.length < 2) continue; const e = h[h.length - 1], st = h.find(p => p.t >= e.t - H); if (st && e.t - st.t >= 40 * MIN) return (e.oi / st.oi - 1) * 100 } return null };
  const rows = cgA.map(x => {
    const s = x.s, b = bnS.get(s), b1 = b && bn1h.get(b.sym), bp = bnP.get(s), by = byNow.get(s), hn = hlB.get(s), hl = hn && hlNow.get(hn);
    const px = (b1 && b1.px) || (b && b.px) || (by && +by.lastPrice) || (hl && hl.px) || x.px;
    const h1 = b1 && b1.o > 0 ? (b1.px / b1.o - 1) * 100 : by && +by.prevPrice1h > 0 ? (+by.lastPrice / +by.prevPrice1h - 1) * 100 : x.h1;
    const d1 = x.d1 != null ? x.d1 : b && b.o > 0 ? (b.px / b.o - 1) * 100 : null;
    const F = []; const pr = bp && bnPrem.get(bp); if (pr && isFinite(pr.r)) F.push(pr.r * 8 / (bnFInt[bp] || 8) * 100);
    if (by && by.fundingRate !== '' && isFinite(+by.fundingRate)) F.push(+by.fundingRate * 8 / (+by.fundingIntervalHour || 8) * 100);
    if (hl && isFinite(hl.f)) F.push(hl.f * 8 * 100);
    const f8 = F.length ? F.reduce((p, q) => p + q, 0) / F.length : null;
    return { s, x, b, px, h1, d1, f8 };
  });
  const log = (r, k, score, extra, w) => {
    const e = sigLog.find(q => q.s === r.s && q.k === k && (q.w || '1h') === (w || '1h') && T - q.l < 2 * H);
    const snap = Object.assign({ px: r6(r.px), h1: r6(r.h1), d1: r6(r.d1) }, extra);
    if (e) { e.l = T; if (score > e.peak) { e.peak = r6(score); e.at = snap } e.now = snap } else sigLog.push(Object.assign({ s: r.s, k }, w ? { w } : {}, { f: T, l: T, peak: r6(score), at: snap, first: snap, now: snap }));
  };
  /* spot bidding and selling for each window; normal is the 24h average up to 1h, the 7d average beyond (same as the page) */
  const WINS = { '30m': { h: .5, kl: '5m', n: 6 }, '1h': { h: 1, kl: '5m', n: 12 }, '4h': { h: 4, kl: '15m', n: 16 }, '12h': { h: 12, kl: '1h', n: 12 }, '1d': { h: 24, kl: '1h', n: 24 } };
  const b7 = new Map(); await tick('7d', b7);
  for (const [w, W] of Object.entries(WINS)) {
    const M = w === '1h' ? bn1h : new Map(); if (w !== '1h') await tick(w, M);
    const vmin = 150e3 * Math.sqrt(W.h), pk = Math.sqrt(W.h);
    const wr = rows.filter(r => r.b).map(r => { const bw = M.get(r.b.sym), s7 = W.h > 1 && b7.get(r.b.sym), norm = (s7 && s7.v > 0 ? s7.v / 168 : r.b.v24 / 24) * W.h;
      return { r, v: bw ? bw.v : null, surge: bw && norm > 0 ? bw.v / norm : null, wc: bw && bw.o > 0 ? (bw.px / bw.o - 1) * 100 : null } }).filter(q => q.surge >= 1.8 && q.v >= vmin).sort((a, b) => b.surge - a.surge).slice(0, 25);
    await pool(wr, 4, async q => { const k = await bnGet(`/api/v3/klines?symbol=${q.r.b.sym}&interval=${W.kl}&limit=${W.n}`); let qv = 0, tb = 0; k.forEach(z => { qv += +z[7]; tb += +z[10] }); q.buy = qv > 0 ? tb / qv : null });
    for (const q of wr) { if (q.buy == null) continue; const r = q.r, ex = { surge: r6(q.surge), buy: r6(q.buy), v1: r6(q.v), wc: r6(q.wc) };
      let sp = Math.log2(q.surge) * 1.5 + (q.buy - .5) * 20; if (q.wc != null) sp += Math.max(-1.5, Math.min(1.5, q.wc / 2 / pk)); if (r.d1 > 25) sp -= 1.5;
      if (sp >= 2.5 && q.buy >= .55 && !(q.wc < -pk)) log(r, 'sp', sp, ex, w);
      let ss = Math.log2(q.surge) * 1.5 + (.5 - q.buy) * 20; if (r.d1 != null && r.d1 < -25) ss -= 1.5;
      if (ss >= 2.5 && q.buy <= .45) log(r, 'ss', ss, ex, w);
    }
  }
  for (const r of rows) {
    if (r.f8 != null && r.f8 <= -.015 && r.h1 != null && (r.h1 >= .3 || (r.d1 >= 2 && r.h1 > -.3))) {
      const oi = oiH(r.s); const sq = Math.min(5, -r.f8 / .02) + Math.min(3, Math.max(0, r.h1)) + (r.d1 > 0 ? Math.min(1, r.d1 / 10) : 0) + (oi != null && oi > 1 ? .5 : 0);
      if (sq >= 2) log(r, 'sq', sq, { f8: r6(r.f8), oi: r6(oi) });
    }
  }
}

/* ---- areas of interest for watchlist coins: 24h volume profile and the biggest wall each side, carried across runs ---- */
const lvOld = oldFl.lv || {}, lvOut = {};
async function doLevels() {
  const spot = new Set(bn24.map(x => x.symbol)), hlNames = [...hlNow.keys()];
  await pool(WATCH, 4, async c => {
    const stk = STK.has(c), ntl = n => { const x = hlNow.get(n); return x ? (x.oi || 0) * (x.px || 0) : 0 };
    const sy = !stk && spot.has(c + 'USDT') ? c + 'USDT' : null, hn = stk ? hlNames.filter(n => n.endsWith(':' + c)).sort((a, b) => ntl(b) - ntl(a))[0] : [c, 'k' + c].concat(hlNames.filter(n => n.endsWith(':' + c))).find(n => hlNow.has(n));
    const o = { t: T }, prev = lvOld[c];
    /* volume profile from 24h of 15m candles: Binance spot, else Hyperliquid */
    try {
      if (sy) { const r = await bnGet(`/api/v3/klines?symbol=${sy}&interval=15m&limit=96`); if (r.length) { o.vp = vprofile(r.map(x => ({ h: +x[2], l: +x[3], v: +x[7] })), +r[r.length - 1][4]); o.vpSrc = 'Binance spot' } }
    } catch (e) { }
    if (!o.vp && hn) try { const r = await hlInfo({ type: 'candleSnapshot', req: { coin: hn, interval: '15m', startTime: T - DAY, endTime: T } }); if (r.length) { o.vp = vprofile(r.map(x => ({ h: +x.h, l: +x.l, v: +x.v * +x.c })), +r[r.length - 1].c); o.vpSrc = 'Hyperliquid' } } catch (e) { }
    /* walls: Binance spot book (500 levels) plus Hyperliquid's book, biggest 0.1% bucket within 2% of price */
    const res = [], pair = j => ({ b: j.bids, a: j.asks });
    if (sy) try { res.push(pair(await bnGet(`/api/v3/depth?symbol=${sy}&limit=500`))) } catch (e) { }
    if (hn) try { const j = await hlInfo({ type: 'l2Book', coin: hn }); res.push({ b: j.levels[0].map(x => [x.px, x.sz]), a: j.levels[1].map(x => [x.px, x.sz]) }) } catch (e) { }
    const ok = res.filter(j => j.b && j.b.length && j.a && j.a.length);
    if (ok.length) {
      const mid = (+ok[0].b[0][0] + +ok[0].a[0][0]) / 2, bs = nice(mid * .001), lv = new Map();
      ok.forEach(j => {
        j.b.forEach(([p, q]) => { p = +p; if (p < mid * .98) return; const k = Math.floor(p / bs), a = lv.get(k) || [0, 0]; a[0] += p * +q; lv.set(k, a) });
        j.a.forEach(([p, q]) => { p = +p; if (p > mid * 1.02) return; const k = Math.floor(p / bs), a = lv.get(k) || [0, 0]; a[1] += p * +q; lv.set(k, a) })
      });
      const vals = [...lv.values()].map(a => Math.max(a[0], a[1])).filter(v => v > 0).sort((a, b) => a - b), med = vals[vals.length >> 1] || 0, thr = Math.max(med * 5, whaleDefault(c) * 3);
      const d = { t: T, mid: r6(mid), src: [sy && 'Binance spot', hn && 'Hyperliquid'].filter(Boolean).join(' + '), gone: {} }, pd = prev && prev.dep;
      ['bid', 'ask'].forEach(sd => {
        let b = null;
        for (const [k, a] of lv) { const isS = sd === 'bid' ? (k + 1) * bs <= mid : k * bs >= mid; if (!isS) continue; const u = sd === 'bid' ? a[0] : a[1]; if (u >= thr && (!b || u > b.usd)) b = { price: r6((k + .5) * bs), usd: Math.round(u), dist: r6(((k + .5) * bs / mid - 1) * 100), x: med ? r6(u / med) : null, since: T } }
        const pw = pd && pd[sd];
        if (b && pw && Math.abs(b.price - pw.price) <= bs * 1.5) b.since = pw.since;
        else if (pw && (!b || Math.abs(b.price - pw.price) > bs * 1.5)) { const hit = sd === 'bid' ? mid <= pw.price * 1.0005 : mid >= pw.price * .9995; d.gone[sd] = { price: pw.price, usd: pw.usd, t: T, status: hit ? 'filled' : 'pulled' } }
        d[sd] = b
      });
      o.dep = d;
      /* book imbalance within 0.5% of price (bids minus asks over both), kept 25h so the page's book card has samples from while it was closed */
      let bu = 0, au = 0; ok.forEach(j => { j.b.forEach(([p, q]) => { p = +p; if (p >= mid * .995) bu += p * +q }); j.a.forEach(([p, q]) => { p = +p; if (p <= mid * 1.005) au += p * +q }) });
      if (bu + au > 0) o.bk = ((prev && prev.bk) || []).filter(x => x[0] >= tm(T - 25 * H)).concat([[tm(T), r6((bu - au) / (bu + au))]]);
    } else if (prev && prev.dep && T - prev.dep.t < 2 * H) o.dep = prev.dep;
    if (!o.vp && prev && prev.vp && T - prev.t < 2 * H) { o.vp = prev.vp; o.vpSrc = prev.vpSrc }
    if (!o.bk && prev && prev.bk) o.bk = prev.bk.filter(x => x[0] >= tm(T - 25 * H));
    if (o.vp || o.dep) lvOut[c] = o;
  });
}

await doCoinGecko();
await Promise.all([doHL(), doBybit(), doBinance()]);
await doSignals();
await doLevels();
writeJ('indexes.json', ixOut);
writeJ('flow.json', { v: 1, t: T, src: SRC, cg: cgList, hl: hlSer, by: bySer, sig: sigLog, lv: lvOut });
const sz = f => (fs.statSync(path.join(OUT, f)).size / 1024).toFixed(0) + ' KB';
console.log('sources', JSON.stringify(SRC));
console.log(`indexes.json ${sz('indexes.json')} (${ixOut.t.length} points), flow.json ${sz('flow.json')}: ${Object.keys(hlSer).length} HL series, ${Object.keys(bySer).length} Bybit, ${sigLog.length} signals, ${Object.keys(lvOut).length} watchlist coins with levels`);
if (!ixOut.t.length || ixOut.t[ixOut.t.length - 1] !== T) console.log('::warning::No index point this run (CoinGecko did not answer)');
