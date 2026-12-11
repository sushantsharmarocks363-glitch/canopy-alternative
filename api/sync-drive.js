import { upsert, log, cronOk } from './_lib.js';
const PN = process.env.GCP_PROJECT_NUMBER || '463144622572';
const SA = process.env.GCP_SA_EMAIL || 'canopy-drive-reader@canopy-alternative.iam.gserviceaccount.com';
const PROV = `//iam.googleapis.com/projects/${PN}/locations/global/workloadIdentityPools/vercel-pool/providers/vercel`;
// Keyless: Vercel OIDC token -> Google STS -> impersonate service account (no secret stored anywhere)
async function token(req) {
  const oidc = req.headers['x-vercel-oidc-token'] || process.env.VERCEL_OIDC_TOKEN;
  if (!oidc) throw new Error('No Vercel OIDC token (enable OIDC in project settings)');
  const sts = await (await fetch('https://sts.googleapis.com/v1/token', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ grantType: 'urn:ietf:params:oauth:grant-type:token-exchange', audience: PROV, scope: 'https://www.googleapis.com/auth/cloud-platform',
      requestedTokenType: 'urn:ietf:params:oauth:token-type:access_token', subjectToken: oidc, subjectTokenType: 'urn:ietf:params:oauth:token-type:jwt' }) })).json();
  if (!sts.access_token) throw new Error('Google STS failed: ' + JSON.stringify(sts).slice(0, 200));
  const r = await (await fetch(`https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/${SA}:generateAccessToken`, { method: 'POST',
    headers: { Authorization: `Bearer ${sts.access_token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ scope: ['https://www.googleapis.com/auth/drive.readonly'] }) })).json();
  if (!r.accessToken) throw new Error('Impersonation failed: ' + JSON.stringify(r).slice(0, 200));
  return r.accessToken;
}
async function walk(tk, folder, path, out) {
  let page = '';
  do {
    const q = encodeURIComponent(`'${folder}' in parents and trashed=false`);
    const r = await (await fetch(`https://www.googleapis.com/drive/v3/files?q=${q}&fields=nextPageToken,files(id,name,mimeType,createdTime)&pageSize=200&supportsAllDrives=true&includeItemsFromAllDrives=true${page ? `&pageToken=${page}` : ''}`, { headers: { Authorization: `Bearer ${tk}` } })).json();
    for (const f of r.files || []) {
      if (f.mimeType === 'application/vnd.google-apps.folder') await walk(tk, f.id, `${path}/${f.name}`, out);
      else out.push({ ...f, folder: path });
    }
    page = r.nextPageToken;
  } while (page);
}
const classify = (name, folder) => {
  const s = `${folder}/${name}`.toLowerCase();
  const fund = /maf|multi|growth/.test(s) ? 'growth' : /_if|income/.test(s) ? 'income' : null;
  let cp = null, type = 'Statement';
  if (/gaif|goldleaf/.test(s)) cp = 'Goldleaf';
  else if (/barwon|bfmf/.test(s)) { cp = 'Barwon'; type = /distribution/.test(s) ? 'Distribution statement' : 'Holdings report'; }
  else if (/feua|fermat|fcm/.test(s)) cp = 'Fermat';
  else if (/convex/.test(s)) cp = 'Convex Asia';
  else if (/ibkr/.test(s)) cp = 'IBKR';
  else if (/maybank/.test(s)) cp = 'Maybank';
  else if (/northern/.test(s)) cp = 'Northern Trust';
  else if (/stonex/.test(s)) cp = 'StoneX';
  else if (/hdfc/.test(s)) cp = 'HDFC Bank';
  const m = name.match(/(20\d{2})[-_ ]?(\d{2})[-_ ]?(\d{2})?/) || name.match(/(\d{1,2})[ -](jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\w*[ -](20\d{2})/i);
  return { fund_id: fund, counterparty: cp, doc_type: type, period: m ? m[0] : null };
};
export default async function handler(req, res) {
  if (!cronOk(req)) return res.status(401).end();
  const FOLDER = process.env.DRIVE_FOLDER_ID || '1KKoqAJT_wBvSAv8qXlFpKMglSqmagzQ9';
  try {
    const tk = await token(req);
    const files = [];
    await walk(tk, FOLDER, '', files);
    const rows = files.map(f => ({ drive_file_id: f.id, name: f.name, folder: f.folder, received_at: f.createdTime, ...classify(f.name, f.folder) }));
    await upsert('documents', rows, 'drive_file_id');
    await log('drive', 'ok', `${rows.length} files scanned`);
    res.json({ status: 'ok', files: rows.length });
  } catch (e) { await log('drive', 'error', e.message); res.status(500).json({ error: e.message }); }
}
