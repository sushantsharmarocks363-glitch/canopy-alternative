import { createSign } from 'node:crypto';
import { upsert, log, cronOk } from './_lib.js';
const b64 = b => Buffer.from(b).toString('base64url');
async function token(sa) {
  const now = Math.floor(Date.now() / 1000);
  const head = b64(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const body = b64(JSON.stringify({ iss: sa.client_email, scope: 'https://www.googleapis.com/auth/drive.readonly', aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3000 }));
  const sig = createSign('RSA-SHA256').update(`${head}.${body}`).sign(sa.private_key, 'base64url');
  const r = await (await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: `grant_type=urn:ietf:params:oauth:grant-type:jwt-bearer&assertion=${head}.${body}.${sig}` })).json();
  if (!r.access_token) throw new Error('Google auth failed');
  return r.access_token;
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
  if (!process.env.GOOGLE_SA_JSON || !process.env.DRIVE_FOLDER_ID) return res.json({ status: 'not configured' });
  try {
    const tk = await token(JSON.parse(process.env.GOOGLE_SA_JSON));
    const files = [];
    await walk(tk, process.env.DRIVE_FOLDER_ID, '', files);
    const rows = files.map(f => ({ drive_file_id: f.id, name: f.name, folder: f.folder, received_at: f.createdTime, ...classify(f.name, f.folder) }));
    await upsert('documents', rows, 'drive_file_id');
    await log('drive', 'ok', `${rows.length} files scanned`);
    res.json({ status: 'ok', files: rows.length });
  } catch (e) { await log('drive', 'error', e.message); res.status(500).json({ error: e.message }); }
}
