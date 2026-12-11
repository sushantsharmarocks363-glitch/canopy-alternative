import { sb, upsert, log, cronOk } from './_lib.js';

// Daily closes for the comparison index. Yahoo's chart endpoint is the primary
// source; Stooq is the fallback. Neither needs an account.
const UA = { 'User-Agent': 'Mozilla/5.0 (compatible; CanopyAlternative/1.0)', Accept: 'application/json,text/plain,*/*' };

async function fromYahoo(symbol) {
  const y = symbol.replace(/^\^spx$/i, '^GSPC');
  const r = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(y)}?range=10y&interval=1d`, { headers: UA });
  if (!r.ok) throw new Error(`Yahoo ${r.status}`);
  const j = await r.json();
  const res = j?.chart?.result?.[0];
  const ts = res?.timestamp, cl = res?.indicators?.adjclose?.[0]?.adjclose || res?.indicators?.quote?.[0]?.close;
  if (!ts || !cl) throw new Error('Yahoo returned no price history for ' + y);
  const out = [];
  for (let i = 0; i < ts.length; i++) {
    const v = cl[i];
    if (v != null && isFinite(v)) out.push({ symbol, date: new Date(ts[i] * 1000).toISOString().slice(0, 10), close: +Number(v).toFixed(4) });
  }
  return out;
}

async function fromStooq(symbol) {
  const r = await fetch(`https://stooq.com/q/d/l/?s=${encodeURIComponent(symbol)}&i=d`, { headers: UA });
  if (!r.ok) throw new Error(`Stooq ${r.status}`);
  const lines = (await r.text()).trim().split('\n');
  if (lines.length < 2 || !/^Date,/i.test(lines[0])) throw new Error('Stooq returned no price history for ' + symbol);
  const out = [];
  for (const line of lines.slice(1)) {
    const c = line.split(',');
    const close = Number(c[4]);
    if (/^\d{4}-\d{2}-\d{2}$/.test(c[0]) && isFinite(close)) out.push({ symbol, date: c[0], close });
  }
  return out;
}

async function closes(symbol) {
  const tried = [];
  for (const src of [fromYahoo, fromStooq]) {
    try { const rows = await src(symbol); if (rows.length) return rows; tried.push(src.name + ': empty'); }
    catch (e) { tried.push(e.message); }
  }
  throw new Error('No price source answered (' + tried.join('; ') + ')');
}

export async function runBenchmark() {
  const r = await sb('app_settings?key=eq.benchmark_symbol&select=value', { method: 'GET' });
  const row = r.ok ? (await r.json())[0] : null;
  const symbol = row?.value || process.env.BENCHMARK_SYMBOL || '^spx';
  const rows = await closes(symbol);
  // Ten years is plenty for any window the terminal offers.
  const cut = new Date(Date.now() - 3700 * 86400000).toISOString().slice(0, 10);
  const keep = rows.filter(x => x.date >= cut);
  for (let i = 0; i < keep.length; i += 500) await upsert('benchmark_history', keep.slice(i, i + 500), 'symbol,date');
  return { symbol, days: keep.length, latest: keep[keep.length - 1]?.date || null };
}

export default async function handler(req, res) {
  if (!cronOk(req)) return res.status(401).end();
  try {
    const out = await runBenchmark();
    await log('benchmark', 'ok', `${out.days} days of ${out.symbol} to ${out.latest}`);
    res.json(out);
  } catch (e) { await log('benchmark', 'error', e.message); res.status(500).json({ error: e.message }); }
}
