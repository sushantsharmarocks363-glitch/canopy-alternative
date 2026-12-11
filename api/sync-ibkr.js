import { upsert, log, cronOk } from './_lib.js';
const BASE = 'https://ndcdyn.interactivebrokers.com/AccountManagement/FlexWebService';
const attrs = s => Object.fromEntries([...s.matchAll(/(\w+)="([^"]*)"/g)].map(m => [m[1], m[2]]));
const tags = (xml, name) => [...xml.matchAll(new RegExp(`<${name}\\s([^>]*?)/?>`, 'g'))].map(m => attrs(m[1]));
const d = s => !s ? null : /^\d{8}$/.test(s) ? `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6)}` : s.slice(0, 10);
const n = v => (v === undefined || v === '' ? null : Number(v));
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function flex(token, query) {
  const a = await (await fetch(`${BASE}/SendRequest?t=${token}&q=${query}&v=3`)).text();
  const ref = (a.match(/<ReferenceCode>(\d+)/) || [])[1];
  if (!ref) throw new Error('IBKR: ' + (a.match(/<ErrorMessage>([^<]*)/) || [])[1]);
  for (let i = 0; i < 8; i++) {
    await sleep(3000);
    const b = await (await fetch(`${BASE}/GetStatement?t=${token}&q=${ref}&v=3`)).text();
    if (b.includes('<FlexQueryResponse')) return b;
    if (!/1019|1018|Warn/.test(b)) throw new Error('IBKR: ' + (b.match(/<ErrorMessage>([^<]*)/) || [])[1]);
  }
  throw new Error('IBKR statement not ready');
}
const cls = c => ({ STK: 'Equity', BOND: 'Bond', OPT: 'Option', FUT: 'Future', FUND: 'Fund', CASH: 'Cash' }[c] || c || 'Other');
export async function runIbkr() {
  const out = {};
  for (const id of ['income', 'growth']) {
    const T = process.env[`IBKR_${id.toUpperCase()}_TOKEN`], Q = process.env[`IBKR_${id.toUpperCase()}_QUERY`];
    if (!T || !Q) { out[id] = 'not configured'; continue; }
    try {
      const xml = await flex(T, Q);
      const nav = tags(xml, 'EquitySummaryByReportDateInBase').map(e => ({ fund_id: id, date: d(e.reportDate), nav: n(e.total), cash: n(e.cash) })).filter(r => r.date);
      const stmt = tags(xml, 'FlexStatement')[0] || {};
      const asOf = d(stmt.toDate) || nav.map(r => r.date).sort().pop();
      const pos = tags(xml, 'OpenPosition').map(e => ({
        fund_id: id, as_of: d(e.reportDate) || asOf, symbol: e.symbol || e.description, description: e.description,
        asset_class: cls(e.assetCategory), currency: e.currency, quantity: n(e.position), price: n(e.markPrice),
        market_value: n(e.positionValue) * (n(e.fxRateToBase) || 1), cost_basis: n(e.costBasisMoney) * (n(e.fxRateToBase) || 1),
        unrealized_pnl: n(e.fifoPnlUnrealized) * (n(e.fxRateToBase) || 1), pct_nav: n(e.percentOfNAV), source: 'ibkr' }));
      const cash = tags(xml, 'CashReportCurrency').find(e => e.currency === 'BASE_SUMMARY');
      if (cash && asOf) pos.push({ fund_id: id, as_of: asOf, symbol: 'CASH', description: 'Cash (base currency)', asset_class: 'Cash',
        currency: 'USD', quantity: null, price: null, market_value: n(cash.endingCash), cost_basis: null, unrealized_pnl: null, pct_nav: null, source: 'ibkr' });
      await upsert('nav_history', nav, 'fund_id,date');
      await upsert('positions', pos, 'fund_id,as_of,symbol,source');
      out[id] = `${pos.length} positions, ${nav.length} NAV days`;
      await log(`ibkr:${id}`, 'ok', out[id]);
    } catch (e) { out[id] = e.message; await log(`ibkr:${id}`, 'error', e.message); }
  }
  return out;
}
export default async function handler(req, res) {
  if (!cronOk(req)) return res.status(401).end();
  res.json(await runIbkr());
}
