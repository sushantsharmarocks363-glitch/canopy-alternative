import { user, log } from './_lib.js';
import { runIbkr } from './sync-ibkr.js';
// The Refresh button. A signed-in user pulls a fresh IBKR snapshot on demand;
// documents are left alone because they arrive monthly and are parsed on arrival.
export default async function handler(req, res) {
  const u = await user(req);
  if (!u || u.error) return res.status(401).json({ error: (u && u.error) || 'Sign in required' });
  try {
    const out = await runIbkr();
    const configured = Object.values(out).some(v => v !== 'not configured');
    res.json({ ok: true, ibkr: out, configured, at: new Date().toISOString() });
  } catch (e) { await log('refresh', 'error', e.message); res.status(500).json({ error: e.message }); }
}
