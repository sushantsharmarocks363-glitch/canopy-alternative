import { sb, user } from './_lib.js';
export default async function handler(req, res) {
  const u = await user(req);
  if (!u || u.error) return res.status(401).json({ error: (u && u.error) || 'Sign in required' });
  const get = async p => (await sb(p, { method: 'GET' })).json();
  const [funds, nav, pos, docs, logs, bench, setRows] = await Promise.all([
    get('funds?select=*&order=sort'),
    get('nav_history?select=*&order=date'),
    get('positions?select=*&order=as_of.desc&limit=5000'),
    get('documents?select=*&order=received_at.desc&limit=1000'),
    get('sync_log?select=*&order=started_at.desc&limit=15'),
    get('benchmark_history?select=date,close&order=date&limit=4000'),
    get('app_settings?select=key,value'),
  ]);
  const latest = {};
  for (const p of pos) if (!latest[p.fund_id] || p.as_of > latest[p.fund_id]) latest[p.fund_id] = p.as_of;
  const positions = pos.filter(p => p.as_of === latest[p.fund_id]);
  res.setHeader('Cache-Control', 'no-store');
  const settings = Object.fromEntries((Array.isArray(setRows) ? setRows : []).map(r => [r.key, r.value]));
  if (settings.risk_free != null) settings.risk_free = Number(settings.risk_free);
  res.json({ funds, nav, positions, docs, logs, bench: Array.isArray(bench) ? bench : [], settings, generated: new Date().toISOString() });
}
