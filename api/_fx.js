// Live FX, so an AUD statement can be added into a USD book at the rate on the
// statement date. Frankfurter is the ECB's published daily rate, free and keyless.
import { sb } from './_lib.js';
const mem = new Map();

export async function rate(from, to, date) {
  const f = (from || 'USD').toUpperCase(), t = (to || 'USD').toUpperCase();
  if (f === t) return 1;
  const day = (date || new Date().toISOString().slice(0, 10)).slice(0, 10);
  const key = `${f}:${t}:${day}`;
  if (mem.has(key)) return mem.get(key);
  const cached = await sb(`fx_rates?base=eq.${f}&quote=eq.${t}&date=eq.${day}&select=rate`, { method: 'GET' });
  if (cached.ok) { const r = (await cached.json())[0]; if (r) { mem.set(key, Number(r.rate)); return Number(r.rate); } }
  // ECB has no weekend fixing, so ask for the day and take whatever date it answers with.
  const res = await fetch(`https://api.frankfurter.dev/v1/${day}?base=${f}&symbols=${t}`);
  if (!res.ok) throw new Error(`FX ${f}/${t} on ${day}: ${res.status}`);
  const j = await res.json();
  const v = j?.rates?.[t];
  if (!v) throw new Error(`No ${f}/${t} rate published for ${day}`);
  await sb('fx_rates?on_conflict=base,quote,date', { method: 'POST', body: JSON.stringify([{ base: f, quote: t, date: day, rate: v, fixing_date: j.date || day }]) });
  mem.set(key, v);
  return v;
}

// Picks the currency a statement is written in, when it is not stated outright.
export function guessCurrency(text, counterparty) {
  const t = (text || '').slice(0, 4000);
  const m = t.match(/\b(AUD|USD|SGD|EUR|GBP|HKD|JPY|INR|NZD|CHF)\b/);
  if (m) return m[1];
  if (/australian|a\$/i.test(t)) return 'AUD';
  if (/\bS\$/.test(t)) return 'SGD';
  if (/Goldleaf|Barwon/i.test(counterparty || '')) return 'AUD';
  return 'USD';
}
