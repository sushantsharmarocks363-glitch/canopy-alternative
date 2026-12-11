import { upsert, log, cronOk } from './_lib.js';
import { driveToken } from './_google.js';

const FOLDER = process.env.DRIVE_FOLDER_ID || '1KKoqAJT_wBvSAv8qXlFpKMglSqmagzQ9';

async function list(tk, folder) {
  const out = []; let page = '';
  do {
    const q = encodeURIComponent(`'${folder}' in parents and trashed=false`);
    const r = await (await fetch(`https://www.googleapis.com/drive/v3/files?q=${q}&fields=nextPageToken,files(id,name,mimeType,createdTime,modifiedTime)&pageSize=1000&supportsAllDrives=true&includeItemsFromAllDrives=true${page ? `&pageToken=${page}` : ''}`,
      { headers: { Authorization: `Bearer ${tk}` } })).json();
    if (r.error) throw new Error(r.error.message);
    out.push(...(r.files || []));
    page = r.nextPageToken;
  } while (page);
  return out;
}

// Breadth-first, a whole level at a time, so one slow folder does not hold up the rest.
async function walkAll(tk, root) {
  const files = [];
  let level = [{ id: root, path: '' }];
  for (let depth = 0; depth < 8 && level.length; depth++) {
    const next = [];
    for (let i = 0; i < level.length; i += 8) {
      const batch = level.slice(i, i + 8);
      const results = await Promise.all(batch.map(f => list(tk, f.id).catch(() => [])));
      results.forEach((kids, k) => {
        const base = batch[k].path;
        for (const c of kids) {
          if (c.mimeType === 'application/vnd.google-apps.folder') next.push({ id: c.id, path: `${base}/${c.name}` });
          else files.push({ ...c, folder: base });
        }
      });
    }
    level = next;
  }
  return files;
}

const classify = (name, folder) => {
  const s = `${folder}/${name}`.toLowerCase();
  // Some folders hold both funds ("05_IF and MAF_..."), so the file name decides there.
  const both = /if and maf|maf and if/.test(s);
  const pick = str => /maf|multi|growth/.test(str) ? 'growth' : /\bif\b|_if|income/.test(str) ? 'income' : null;
  const fund = both ? pick(name.toLowerCase()) : pick(s);
  let cp = null, type = 'Statement';
  if (/gaif|goldleaf/.test(s)) cp = 'Goldleaf';
  else if (/barwon|bfmf/.test(s)) { cp = 'Barwon'; type = /distribution/.test(s) ? 'Distribution statement' : 'Holdings report'; }
  else if (/feua|fermat|fcm|cat bond/.test(s)) cp = 'Fermat';
  else if (/convex/.test(s)) cp = 'Convex Asia';
  else if (/ibkr|interactive/.test(s)) cp = 'IBKR';
  else if (/maybank/.test(s)) cp = 'Maybank';
  else if (/northern/.test(s)) cp = 'Northern Trust';
  else if (/stonex/.test(s)) cp = 'StoneX';
  else if (/hdfc/.test(s)) cp = 'HDFC Bank';
  else if (/\bcma\b/.test(s)) cp = 'CMA';
  else if (/maples/.test(s)) cp = 'Maples';
  else if (/\bsst\b/.test(s)) cp = 'SST';
  if (/nav tracker|daily nav/.test(s)) type = 'NAV tracker';
  const m = name.match(/(20\d{2})[-_ ]?(\d{2})[-_ ]?(\d{2})?/) || name.match(/(\d{1,2})[ -](jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\w*[ -](20\d{2})/i);
  return { fund_id: fund, counterparty: cp, doc_type: type, period: m ? m[0] : null };
};

export default async function handler(req, res) {
  if (!cronOk(req)) return res.status(401).end();
  try {
    const tk = await driveToken(req, FOLDER);
    const files = await walkAll(tk, FOLDER);
    const rows = files.map(f => ({ drive_file_id: f.id, name: f.name, folder: f.folder,
      received_at: f.createdTime, status: 'received', ...classify(f.name, f.folder) }));
    // Only insert files we have not seen; never reset the status of one already read.
    for (let i = 0; i < rows.length; i += 400) {
      const slice = rows.slice(i, i + 400);
      const r = await fetch(`${process.env.SUPABASE_URL}/rest/v1/documents?on_conflict=drive_file_id`, {
        method: 'POST',
        headers: { apikey: process.env.SUPABASE_SERVICE_KEY, Authorization: `Bearer ${process.env.SUPABASE_SERVICE_KEY}`,
          'Content-Type': 'application/json', Prefer: 'resolution=ignore-duplicates,return=minimal' },
        body: JSON.stringify(slice) });
      if (!r.ok) throw new Error('documents: ' + (await r.text()).slice(0, 200));
    }
    await log('drive', 'ok', `${rows.length} files seen in the Drive`);
    res.json({ status: 'ok', files: rows.length });
  } catch (e) { await log('drive', 'error', e.message); res.status(500).json({ error: e.message }); }
}
