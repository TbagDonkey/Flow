/* Logs the market regime from the Risk-Regime page next to every live pattern, so the two can be compared later. It blocks no trades and sends no alerts.
   Usage: node scripts/regime.mjs <Risk-Regime checkout> <patterns branch checkout> <out dir>. <out dir> is a checkout of the `regime` branch:
     snap/YYYY-MM.csv     one row per run: the page's own scores
     trades/YYYY-MM.csv   one row per live pattern, by the month it confirmed, with the regime at that moment. Never rewritten
     latest.json          the newest snapshot
     SUMMARY.md           finished patterns grouped by regime
   The page is opened in Chrome and read through its window.RR_SNAPSHOT(), so the rules live in Risk-Regime only and `page` says which version scored it.
   The patterns branch is only read. Stocks, dollar and yen checks need the repo secret TD_KEY (Twelve Data); CG_KEY (CoinGecko) is optional. */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import { spawn, execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
export const MIN = 6e4, HR = 36e5, DAY = 864e5, BEFORE = 3 * HR, AFTER = 45 * MIN;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const iso = t => new Date(t).toISOString().slice(0, 16) + 'Z', month = t => new Date(t).toISOString().slice(0, 7);
const cell = v => v == null || (typeof v === 'number' && !isFinite(v)) ? '' : String(typeof v === 'number' ? +v.toPrecision(7) : v).replace(/[,\n]/g, ' ');
export function readCsv(f) { if (!fs.existsSync(f)) return []; const [h, ...L] = fs.readFileSync(f, 'utf8').trim().split('\n'), H = h.split(','); return L.filter(Boolean).map(l => { const v = l.split(','); return Object.fromEntries(H.map((k, i) => [k, v[i] ?? ''])) }) }
/* appends in the order the file already uses, so adding a column later cannot shift old rows */
function append(f, cols, rows) { if (!rows.length) return; fs.mkdirSync(path.dirname(f), { recursive: true }); const old = fs.existsSync(f), H = old ? fs.readFileSync(f, 'utf8').split('\n', 1)[0].split(',') : cols; fs.appendFileSync(f, (old ? '' : H.join(',') + '\n') + rows.map(r => H.map(k => cell(r[k])).join(',')).join('\n') + '\n') }
const csvs = d => fs.existsSync(d) ? fs.readdirSync(d).filter(f => /^\d{4}-\d\d\.csv$/.test(f)).sort() : [];

/* ---- the snapshot ---- */
export const SNAP = ['time', 'page', 'btc', 'perps_ready', 'perps', 'tier4h', 'score4h', 'checks4h_live', 'tier1h', 'score1h', 'checks1h_live', 'spot_ready', 'spot', 'weekly', 'score_weekly', 'daily', 'score_daily', 'alt_gate', 'alt_score', 'rotation', 'rotation_id', 'alts_beating_btc_7d', 'alts_beating_btc_30d', 'breadth4h', 'crowding', 'turn_dir', 'turn_level', 'checks_4h', 'checks_1h', 'checks_daily', 'checks_weekly', 'failed_sources'];
const chk = a => (a || []).map(r => `${r.n}=${r.ok ? r.v : 'x'}`).join('|');
export function flat(s, page) {
  const p = s.perps, q = s.spot, r = s.rot || {}, x = s.rotation || {}, tier = (id, i) => (i ? id % 3 : Math.floor(id / 3)) - 1;
  return { time: iso(s.t), page, btc: s.btc, perps_ready: p.ready ? 1 : 0, perps: p.reg, tier4h: p.st4, score4h: p.s4, checks4h_live: p.l4, tier1h: p.st1, score1h: p.s1, checks1h_live: p.l1, spot_ready: q.ready ? 1 : 0, spot: q.reg, weekly: tier(q.id, 0), score_weekly: q.ws, daily: tier(q.id, 1), score_daily: q.ds, alt_gate: q.alt, alt_score: q.as, rotation: x.stage, rotation_id: x.id, alts_beating_btc_7d: r.share7, alts_beating_btc_30d: r.share30, breadth4h: r.br4h, crowding: p.crowd, turn_dir: p.turn && p.turn.d, turn_level: p.turn && p.turn.lvl, checks_4h: chk(p.H4), checks_1h: chk(p.L1), checks_daily: chk(q.D), checks_weekly: chk(q.W), failed_sources: Object.keys(s.srcs || {}).filter(k => s.srcs[k] === 'fail').join(' ') };
}
async function capture(site) {
  const html = fs.readFileSync(path.join(site, 'index.html')), srv = http.createServer((q, r) => { if (q.url.split('?')[0] !== '/') { r.writeHead(404); return r.end() } r.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); r.end(html) });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'regime-')), bin = process.env.CHROME || 'google-chrome';
  const ch = spawn(bin, ['--headless=new', '--no-sandbox', '--disable-gpu', '--no-first-run', '--remote-debugging-port=0', '--user-data-dir=' + dir, 'about:blank'], { stdio: 'ignore' });
  let dead = null; ch.on('error', e => { dead = e }); ch.on('exit', c => { dead = dead || new Error('Chrome closed, code ' + c) });
  let ws = null;
  try {
    const pf = path.join(dir, 'DevToolsActivePort'); for (let i = 0; !fs.existsSync(pf) || !fs.readFileSync(pf, 'utf8').includes('\n'); i++) { if (dead) throw dead; if (i > 150) throw new Error('Chrome did not start'); await sleep(200) }
    const port = fs.readFileSync(pf, 'utf8').split('\n')[0], tab = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(t => t.type === 'page');
    ws = new WebSocket(tab.webSocketDebuggerUrl); await new Promise((r, x) => { ws.onopen = r; ws.onerror = () => x(new Error('Chrome connection failed')) });
    let id = 0; const wait = new Map(); ws.onmessage = e => { const m = JSON.parse(e.data), w = wait.get(m.id); if (w) { wait.delete(m.id); m.error ? w[1](new Error(m.error.message)) : w[0](m.result) } };
    const cmd = (method, params = {}) => new Promise((r, x) => { const n = ++id; wait.set(n, [r, x]); ws.send(JSON.stringify({ id: n, method, params })); setTimeout(() => { if (wait.delete(n)) x(new Error(method + ' timed out')) }, 30000) });
    const ev = async s => { const r = await cmd('Runtime.evaluate', { expression: s, returnByValue: true }); if (r.exceptionDetails) throw new Error('page error in ' + s.slice(0, 40)); return r.result.value };
    const set = { tdKey: process.env.TD_KEY || '', cgKey: process.env.CG_KEY || '' };
    await cmd('Page.enable'); await cmd('Page.addScriptToEvaluateOnNewDocument', { source: `localStorage.setItem('rr.settings',${JSON.stringify(JSON.stringify(set))})` });
    await cmd('Page.navigate', { url: `http://127.0.0.1:${srv.address().port}/` });
    const until = Date.now() + (+process.env.WAIT_MIN || 5) * MIN; while (!(await ev('window.RR_DONE||0'))) { if (dead) throw dead; if (Date.now() > until) { console.log('page still loading, reading what it has'); break } await sleep(2000) }
    const s = await ev('window.RR_SNAPSHOT?JSON.stringify(window.RR_SNAPSHOT()):null'); if (!s || s === 'null') throw new Error('the page gave no snapshot'); return JSON.parse(s);
  } finally { try { ws && ws.close() } catch (e) { } ch.kill('SIGKILL'); srv.close(); await sleep(300); try { fs.rmSync(dir, { recursive: true, force: true }) } catch (e) { } }
}

/* ---- live patterns, and the regime when each one confirmed ---- */
const keyOf = x => [x.coin, x.timeframe, x.setup, x.direction, x.confirmed].join('|');
export function livePatterns(dir, now) {
  const M = new Map(), add = x => M.set(keyOf(x), x);
  const j = JSON.parse(fs.readFileSync(path.join(dir, 'patterns.json'), 'utf8'));
  for (const x of j.open || []) if (x.src === 'l') add({ coin: x.c, timeframe: x.tf, setup: x.n, direction: x.d > 0 ? 'long' : 'short', confirmed: iso(x.t), t: x.t });
  /* patterns that opened and finished between two runs */
  for (const m of new Set([month(now), month(now - 4 * DAY)])) for (const r of readCsv(path.join(dir, 'log', m + '.csv'))) if (r.source === 'live') add({ coin: r.coin, timeframe: r.timeframe, setup: r.setup, direction: r.direction, confirmed: r.confirmed, t: Date.parse(r.confirmed) });
  return [...M.values()];
}
/* newest snapshot up to 3h before the confirming close, else the first one up to 45 minutes after it. `minutes_after` shows which */
export function pick(snaps, t) { let b = null, a = null; for (const s of snaps) { const q = Date.parse(s.time); if (q <= t && t - q <= BEFORE && (!b || q > Date.parse(b.time))) b = s; if (q > t && q - t <= AFTER && (!a || q < Date.parse(a.time))) a = s } return b || a }
export const TRADE = ['coin', 'timeframe', 'setup', 'direction', 'confirmed', 'regime_time', 'minutes_after', ...SNAP.slice(1)];
export function tag(pats, snaps, done, now) {
  const out = []; for (const p of pats) { if (done.has(keyOf(p)) || p.t > now) continue; const s = pick(snaps, p.t); if (!s) continue; const { t, ...q } = p, { time, ...r } = s; out.push({ ...r, ...q, regime_time: time, minutes_after: Math.round((Date.parse(time) - p.t) / MIN) }) } return out }

/* ---- results so far: averages with a margin that counts each week as one event, as in the Patterns tab ---- */
export function stat(R, f) { const X = R.map(x => [Math.floor(Date.parse(x.confirmed) / (7 * DAY)), f(x)]).filter(x => x[1] != null && isFinite(x[1])), n = X.length; if (!n) return null; const m = X.reduce((s, x) => s + x[1], 0) / n, W = new Map(); for (const [k, v] of X) W.set(k, (W.get(k) || 0) + v - m); const G = W.size; return { n, w: G, m, e: G > 7 ? 2 * Math.sqrt([...W.values()].reduce((s, y) => s + y * y, 0) * G / (G - 1)) / n : null } }
export function summary(rows, waiting, nSnap) {
  const N = v => v === '' || v == null ? null : +v, side = x => x.direction === 'long' ? 1 : -1, rel = (x, k, ready) => x[ready] !== '1' || N(x[k]) == null ? null : side(x) * N(x[k]);
  const f = s => s ? `${s.m >= 0 ? '+' : ''}${s.m.toFixed(2)}${s.e == null ? '' : ' ± ' + s.e.toFixed(2)}` : '-';
  const line = (n, R) => { const a = stat(R, x => N(x.result_r)), b = stat(R, x => N(x.random_r) == null ? null : N(x.result_r) - N(x.random_r)); return `| ${n} | ${R.length} | ${R.length ? Math.round(100 * R.filter(x => x.result === 'target').length / R.length) + '%' : '-'} | ${f(a)} | ${f(b)} | ${!a || a.n < 100 || a.w < 8 ? 'Too early' : b && b.e != null && Math.abs(b.m) > 1.3 * b.e ? (b.m > 0 ? 'Beats chance' : 'Worse than chance') : 'Not proven'} |` };
  const M = ['# Patterns by market regime', '', `${rows.length} finished live patterns with a regime logged, ${waiting} still open, ${nSnap} regime readings. Logged only: nothing here filters or blocks a trade.`, '', 'Averages are ± 2 standard errors, shown once a group covers 8 weeks. "Too early" until a group has 100 trades over 8 weeks. Quick trades finish first and most of those are stops, so early averages look worse than they are.'];
  const head = t => M.push('', `## ${t}`, '', '| Group | Finished | Hit target | Avg R | Against random entries | Verdict |', '|---|---|---|---|---|---|');
  for (const [t, k, ready] of [['Perps 4H tier', 'tier4h', 'perps_ready'], ['Perps 1H tier', 'tier1h', 'perps_ready'], ['Spot daily tier', 'daily', 'spot_ready'], ['Spot weekly tier', 'weekly', 'spot_ready']]) { head(t); for (const [v, n] of [[1, 'With it'], [0, 'Neutral'], [-1, 'Against it']]) M.push(line(n, rows.filter(x => rel(x, k, ready) === v))); M.push(line('Not scored', rows.filter(x => rel(x, k, ready) == null))) }
  const by = (t, k, R) => { head(t); for (const v of [...new Set(R.map(x => x[k]).filter(Boolean))].sort()) for (const d of ['long', 'short']) M.push(line(`${v}, ${d}s`, R.filter(x => x[k] === v && x.direction === d))) };
  by('Rotation', 'rotation', rows); by('Alt gate (coins other than BTC)', 'alt_gate', rows.filter(x => x.coin !== 'BTC'));
  return M.join('\n') + '\n';
}
export function join(tr, dir) { const res = new Map(); for (const m of new Set(tr.map(x => x.confirmed.slice(0, 7)))) for (const r of readCsv(path.join(dir, 'log', m + '.csv'))) if (r.source === 'live') res.set(keyOf(r), r); return tr.map(x => { const r = res.get(keyOf(x)); return r ? { ...x, result: r.result, result_r: r.result_r, random_r: r.random_r } : null }).filter(Boolean) }

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [SITE, PAT, OUT] = process.argv.slice(2); let failed = null;
  fs.mkdirSync(OUT, { recursive: true });
  try {
    const page = execFileSync('git', ['-C', SITE, 'rev-parse', '--short', 'HEAD']).toString().trim(), s = await capture(SITE), row = flat(s, page);
    console.log(JSON.stringify(row, null, 1));
    /* nothing readable = no row, so an outage is a gap and never a fake neutral */
    if (!s.perps.ready && !s.spot.ready) failed = new Error('neither regime had enough data, nothing saved');
    else { append(path.join(OUT, 'snap', month(s.t) + '.csv'), SNAP, [row]); fs.writeFileSync(path.join(OUT, 'latest.json'), JSON.stringify(row)) }
  } catch (e) { failed = e }
  /* tagging still runs on the saved readings when this one failed */
  const now = Date.now(), rd = d => csvs(path.join(OUT, d)).flatMap(f => readCsv(path.join(OUT, d, f))), snaps = rd('snap'), old = rd('trades');
  const fresh = tag(livePatterns(PAT, now), snaps, new Set(old.map(keyOf)), now), by = new Map(); for (const x of fresh) { const m = x.confirmed.slice(0, 7); (by.get(m) || by.set(m, []).get(m)).push(x) }
  for (const [m, L] of by) append(path.join(OUT, 'trades', m + '.csv'), TRADE, L);
  const all = rd('trades'), fin = join(all, PAT); fs.writeFileSync(path.join(OUT, 'SUMMARY.md'), summary(fin, all.length - fin.length, snaps.length));
  console.log(`${snaps.length} readings, ${fresh.length} patterns tagged now, ${all.length} in all, ${fin.length} finished`);
  if (failed) { console.error('regime not read: ' + failed.message); process.exitCode = 1 }
}
