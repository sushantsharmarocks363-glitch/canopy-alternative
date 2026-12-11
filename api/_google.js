import { sb } from './_lib.js';

const PN = process.env.GCP_PROJECT_NUMBER || '463144622572';
const SA = process.env.GCP_SA_EMAIL || 'canopy-drive-reader@canopy-alternative.iam.gserviceaccount.com';
const PROV = `//iam.googleapis.com/projects/${PN}/locations/global/workloadIdentityPools/vercel-pool/providers/vercel`;
const SCOPE = 'https://www.googleapis.com/auth/drive.readonly';

// Route 1: Vercel's own OIDC identity, exchanged for the read-only robot account.
// No key is stored anywhere. Needs the Drive folder shared with the robot account.
export async function saToken(req) {
  const oidc = req?.headers?.['x-vercel-oidc-token'] || process.env.VERCEL_OIDC_TOKEN;
  if (!oidc) throw new Error('No Vercel OIDC token');
  const sts = await (await fetch('https://sts.googleapis.com/v1/token', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ grantType: 'urn:ietf:params:oauth:grant-type:token-exchange', audience: PROV, scope: 'https://www.googleapis.com/auth/cloud-platform',
      requestedTokenType: 'urn:ietf:params:oauth:token-type:access_token', subjectToken: oidc, subjectTokenType: 'urn:ietf:params:oauth:token-type:jwt' }) })).json();
  if (!sts.access_token) throw new Error('STS: ' + JSON.stringify(sts).slice(0, 160));
  const r = await (await fetch(`https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/${SA}:generateAccessToken`, { method: 'POST',
    headers: { Authorization: `Bearer ${sts.access_token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ scope: [SCOPE] }) })).json();
  if (!r.accessToken) throw new Error('Impersonation: ' + JSON.stringify(r).slice(0, 160));
  return r.accessToken;
}

// Route 2 (fallback): a one-off consent by a person who can already see the
// folder. The refresh token lives in Supabase, never in chat or in a file.
export async function readSecret(key) {
  const r = await sb(`app_secrets?key=eq.${key}&select=value`, { method: 'GET' });
  const rows = r.ok ? await r.json() : [];
  return rows[0]?.value || null;
}
export async function oauthToken() {
  const rt = await readSecret('google_refresh_token');
  if (!rt) return null;
  const r = await (await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: process.env.GOOGLE_CLIENT_ID, client_secret: process.env.GOOGLE_CLIENT_SECRET, refresh_token: rt, grant_type: 'refresh_token' }) })).json();
  return r.access_token || null;
}

export const canSee = async (tk, folder) => {
  const r = await fetch(`https://www.googleapis.com/drive/v3/files/${folder}?fields=id&supportsAllDrives=true`, { headers: { Authorization: `Bearer ${tk}` } });
  return r.ok;
};

// Picks whichever route can actually see the folder, and says which one it used.
export async function driveToken(req, folder) {
  const notes = [];
  try {
    const t = await saToken(req);
    if (!folder || await canSee(t, folder)) return t;
    notes.push('robot account cannot see the folder yet');
  } catch (e) { notes.push('robot account: ' + e.message); }
  const t2 = await oauthToken();
  if (t2 && (!folder || await canSee(t2, folder))) return t2;
  throw new Error(notes.join('; ') + (t2 ? '; signed-in account cannot see the folder' : '; no signed-in fallback set up'));
}
