const URL_ = process.env.SUPABASE_URL;
const KEY = process.env.SUPABASE_SERVICE_KEY;
export const sb = (path, opt = {}) => {
  const write = opt.method && opt.method !== 'GET';
  return fetch(`${URL_}/rest/v1/${path}`, {
    ...opt,
    headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json',
      // Prefer on a GET suppresses the body, so it is only for writes.
      ...(write ? { Prefer: 'resolution=merge-duplicates,return=minimal' } : {}),
      ...(opt.headers || {}) },
  });
};
export const upsert = async (table, rows, conflict) => {
  if (!rows.length) return;
  for (let i = 0; i < rows.length; i += 500) {
    const r = await sb(`${table}?on_conflict=${conflict}`, { method: 'POST', body: JSON.stringify(rows.slice(i, i + 500)) });
    if (!r.ok) throw new Error(`${table}: ${r.status} ${await r.text()}`);
  }
};
export const log = (source, status, message) =>
  sb('sync_log', { method: 'POST', body: JSON.stringify([{ source, status, message: String(message).slice(0, 500) }]) });
export async function user(req) {
  const t = (req.headers.authorization || '').replace('Bearer ', '');
  if (!t) return { error: 'Sign in required' };
  const r = await fetch(`${URL_}/auth/v1/user`, { headers: { apikey: process.env.SUPABASE_ANON_KEY, Authorization: `Bearer ${t}` } });
  if (!r.ok) return { error: `Session check failed (${r.status}). The site key may not match the project.` };
  const u = await r.json();
  const allow = (process.env.ALLOWED_EMAILS || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
  if (allow.length && !allow.includes((u.email || '').toLowerCase()))
    return { error: `${u.email} is not on the allowed list (${allow.length} entries).` };
  return u;
}
export const cronOk = req => !process.env.CRON_SECRET || req.headers.authorization === `Bearer ${process.env.CRON_SECRET}`;
