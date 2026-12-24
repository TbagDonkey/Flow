/* Replays the flow colours (flowStep in the PTCORE block of index.html) over every finished pattern in the results log, using Binance's public
   archive of spot and perp candles with real taker volume (data.binance.vision). Run by .github/workflows/replay.yml.
   Usage: node scripts/replay.mjs <patterns branch checkout> <out dir>
   Writes replay.json (what trades did after each colour) and replay.csv (one row per trade). Open interest history is not in there, so the
   open interest half of FADING is only tested live. */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
const [IN, OUT] = process.argv.slice(2), T0 = Date.now(), MIN = 6e4, HALF = 30 * MIN, BASE = process.env.ARCHIVE || 'https://data.binance.vision/data';
const ROOT = path.dirname(path.dirname(new URL(import.meta.url).pathname)), html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const PTC = new Function('return ' + html.match(/\/\*PTCORE:BEGIN\*\/([\s\S]*?)\/\*PTCORE:END\*\//)[1])(), sleep = ms => new Promise(r => setTimeout(r, ms));
fs.mkdirSync(OUT, { recursive: true });
let files = 0, failed = 0;
const unzip = b => { let e = b.length - 22; while (e >= 0 && b.readUInt32LE(e) !== 0x06054b50) e--; const c = b.readUInt32LE(e + 16), n = b.readUInt32LE(c + 20), o = b.readUInt32LE(c + 42), s = o + 30 + b.readUInt16LE(o + 26) + b.readUInt16LE(o + 28), d = b.subarray(s, s + n); return (b.readUInt16LE(c + 10) ? zlib.inflateRawSync(d) : d).toString() };
async function month(kind, sym, m) {
  for (let i = 0; i < 4; i++) try {
    const r = await fetch(`${BASE}/${kind}/monthly/klines/${sym}/30m/${sym}-30m-${m}.zip`, { signal: AbortSignal.timeout(30000) }); if (r.status === 404) return []; if (!r.ok) throw new Error('HTTP ' + r.status);
    files++; return unzip(Buffer.from(await r.arrayBuffer())).split('\n').filter(l => /^\d/.test(l)).map(l => { const k = l.split(','); return { t: +k[0] > 1e14 ? +k[0] / 1000 : +k[0], h: +k[2], l: +k[3], c: +k[4], v: +k[7], tb: +k[10] } });
  } catch (e) { await sleep(1500 * (i + 1)) } failed++; return [];
}
const mKey = t => new Date(t).toISOString().slice(0, 7), num = v => v === '' || v == null ? null : +v;
/* finished patterns, by coin */
const by = new Map(); let total = 0;
for (const f of fs.readdirSync(path.join(IN, 'log')).filter(f => /^\d{4}-\d\d\.csv$/.test(f)).sort()) {
  const [h, ...L] = fs.readFileSync(path.join(IN, 'log', f), 'utf8').trim().split('\n'), H = h.split(',');
  for (const l of L) { const o = {}; l.split(',').forEach((v, i) => { o[H[i]] = v }); const x = { c: o.coin, tf: o.timeframe, n: o.setup, d: o.direction === 'long' ? 1 : -1, t: Date.parse(o.confirmed), en: +o.entry, brk: +o.break_level, stop: +o.stop, tgt: +o.full_target, res: o.result, at: Date.parse(o.result_time), r: +o.result_r, sp: num(o.spot_flow) }; total++; if (x.sp != null) (by.get(x.c) || by.set(x.c, []).get(x.c)).push(x) }
}
const clip = v => Math.max(-1.5, Math.min(8, v)), T = [], why = { noSpot: 0, noPerp: 0, price: 0, short: 0 }, thisMonth = mKey(T0);
const bars = (S, P, x) => {
  const lm = PTC.LOMS[PTC.TF[x.tf].lo], end = x.at + PTC.TF[x.tf].ms, out = [];
  for (let t = x.t; t < end; t += lm) { let b = null; for (let u = t; u < t + lm; u += HALF) { const s = S.get(u), p = P.get(u); if (!s) { b = null; break } if (!b) b = { t, e: t + lm, h: s.h, l: s.l, c: s.c, sn: 0, sv: 0, pn: 0, pv: 0, oi: null }; b.h = Math.max(b.h, s.h); b.l = Math.min(b.l, s.l); b.c = s.c; b.sn += 2 * s.tb - s.v; b.sv += s.v; if (p) { b.pn += 2 * p.tb - p.v; b.pv += p.v } } if (b) out.push(b) }
  return out;
};
const coins = [...by.keys()]; let ci = 0;
async function coin(c) {
  const X = by.get(c), ms = new Set(); for (const x of X) for (let t = x.t; ; t += 27 * 864e5) { const e = x.at + PTC.TF[x.tf].ms; ms.add(mKey(Math.min(t, e))); if (t >= e) break }
  const S = new Map(), P = new Map(), M = [...ms].filter(m => m < thisMonth).sort(); let pre = null;
  for (let i = 0; i < M.length; i += 4) await Promise.all(M.slice(i, i + 4).map(async m => { (await month('spot', c + 'USDT', m)).forEach(k => S.set(k.t, k)) }));
  if (S.size) for (const q of ['', '1000', '1000000']) { const a = await month('futures/um', q + c + 'USDT', M[M.length - 1]); if (a.length) { pre = q; a.forEach(k => P.set(k.t, k)); break } }
  if (pre != null) for (let i = 0; i < M.length - 1; i += 4) await Promise.all(M.slice(i, Math.min(i + 4, M.length - 1)).map(async m => { (await month('futures/um', pre + c + 'USDT', m)).forEach(k => P.set(k.t, k)) }));
  for (const x of X) {
    const s0 = S.get(x.t); if (!s0) { why.noSpot++; continue } if (!P.get(x.t)) { why.noPerp++; continue }
    if (Math.abs(s0.c / x.en - 1) > .25) { why.price++; continue }
    const w = {}, B = new Map(), fin = clip(x.r); let n = 0;
    for (const b of bars(S, P, x)) { PTC.flowStep(w, x, b); if (w.end) break; const r = clip(PTC.rAt(x, b.c)), i = n++, k = [x.d, x.tf, Math.floor(Math.min(r, 4) / .25), i < 6 ? 0 : i < 24 ? 1 : 2, x.d * (b.c - x.brk) < 0 ? 1 : 0].join('|'), q = B.get(k) || B.set(k, [0, 0]).get(k); q[0] += fin - r; q[1]++; if (w.f) for (const j in w.f) if (w.f[j].t === b.e && !w.f[j].k) w.f[j].k = k }
    if (!n) { why.short++; continue } T.push({ x, f: w.f || {}, B, fin, n });
  }
}
await Promise.all(Array.from({ length: 8 }, async () => { while (ci < coins.length) { const i = ci++; await coin(coins[i]); if (i % 40 === 0) console.log(`${i} of ${coins.length} coins, ${T.length} trades, ${files} files, ${((Date.now() - T0) / 1000).toFixed(0)}s`) } }));
/* what a trade in the same spot usually did next, whatever its flow. Each trade counts once per spot, and is left out of its own comparison */
const base = new Map(); for (const t of T) for (const [k, [s, n]] of t.B) { const b = base.get(k) || base.set(k, [0, 0]).get(k); b[0] += s / n; b[1]++ }
const rows = [], cut = []; for (const t of T) for (const k in t.f) { const f = t.f[k], b = base.get(f.k), own = t.B.get(f.k), fw = t.fin - clip(f.r); f.ex = b && b[1] > 30 ? +(fw - (b[0] - own[0] / own[1]) / (b[1] - 1)).toFixed(3) : null; f.fw = +fw.toFixed(3); rows.push({ k, d: t.x.d, tf: t.x.tf, t: t.x.t, fw, ex: f.ex }) }
/* the same trades managed by a colour: out at that close, otherwise held */
const run = (k, L) => { const a = L.map(t => t.f[k] ? clip(t.f[k].r) : t.fin); return { n: L.length, hold: +(L.reduce((s, t) => s + t.fin, 0) / L.length).toFixed(3), out: +(a.reduce((s, v) => s + v, 0) / L.length).toFixed(3), fired: +(L.filter(t => t.f[k]).length / L.length).toFixed(3) } };
const managed = {}; for (const [s, L] of [['all', T], ['long', T.filter(t => t.x.d > 0)], ['short', T.filter(t => t.x.d < 0)]]) if (L.length) for (const k of ['y', 'o', 'r']) managed[k + '|' + s] = run(k, L);
/* halves: a colour that only works in one half of the history is not to be trusted */
const mid = T.map(t => t.x.t).sort((a, b) => a - b)[T.length >> 1] || 0, half = [PTC.flowRates(rows.filter(r => r.t < mid)), PTC.flowRates(rows.filter(r => r.t >= mid))];
const J = { v: 1, t: T0, total, used: T.length, skipped: why, files, failed, from: Math.min(...T.map(t => t.x.t)), to: Math.max(...T.map(t => t.x.t)), rates: PTC.flowRates(rows), half, mid, managed };
fs.writeFileSync(path.join(OUT, 'replay.json'), JSON.stringify(J));
const iso = t => new Date(t).toISOString().slice(0, 16) + 'Z', K = ['g', 'y', 'o', 'r', 'b'];
fs.writeFileSync(path.join(OUT, 'replay.csv'), ['coin,timeframe,setup,direction,confirmed,result,result_r,spot_at_break,' + K.map(k => { const n = PTC.FCOL[k][1].toLowerCase().replace(/ /g, '_'); return `${n}_time,${n}_r,${n}_r_after,${n}_vs_similar` }).join(',')].concat(T.map(({ x, f }) => [x.c, x.tf, x.n, x.d > 0 ? 'long' : 'short', iso(x.t), x.res, x.r, x.sp, ...K.flatMap(k => f[k] ? [iso(f[k].t), f[k].r, f[k].fw, f[k].ex ?? ''] : ['', '', '', ''])].join(','))).join('\n') + '\n');
console.log(`${total} finished patterns, ${T.length} replayed, skipped ${JSON.stringify(why)}, ${files} files, ${failed} failed, ${((Date.now() - T0) / 1000).toFixed(0)}s`);
for (const s of ['all', 'long', 'short']) for (const k of K) { const r = J.rates[`${k}|${s}|all`]; if (r) console.log(s.padEnd(6), PTC.FCOL[k][1].padEnd(13), JSON.stringify(r), PTC.flowCall(k, r).t, JSON.stringify(managed[`${k}|${s}`] || ''), 'halves', half.map(h => h[`${k}|${s}|all`]?.e).join(' / ')) }
