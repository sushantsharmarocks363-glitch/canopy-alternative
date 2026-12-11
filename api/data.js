import { sb, user } from './_lib.js';
export default async function handler(req, res) {
  const u = await user(req);
  if (!u || u.error) return res.status(401).json({ error: (u && u.error) || 'Sign in required' });
  const get = async p => (await sb(p, { method: 'GET' })).json();
  const [funds, nav, pos, docs, logs] = await Promise.all([
    get('funds?select=*&order=sort'),
    get('nav_history?select=*&order=date'),
    get('positions?select=*&order=as_of.desc&limit=5000'),
    get('documents?select=*&order=received_at.desc&limit=1000'),
    get('sync_log?select=*&order=started_at.desc&limit=15'),
  ]);
  const latest = {};
  for (const p of pos) if (!latest[p.fund_id] || p.as_of > latest[p.fund_id]) latest[p.fund_id] = p.as_of;
  const positions = pos.filter(p => p.as_of === latest[p.fund_id]);
  res.setHeader('Cache-Control', 'no-store');
  res.json({ funds, nav, positions, docs, logs, generated: new Date().toISOString() });
}
