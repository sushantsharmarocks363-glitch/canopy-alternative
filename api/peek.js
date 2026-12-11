import { sb, cronOk } from './_lib.js';
import { driveToken } from './_google.js';
import { pdfText } from './_parse.js';
// Lets me see how a statement is actually laid out, so the rules are written
// against the real thing rather than guessed at.
export default async function handler(req, res) {
  if (!cronOk(req)) return res.status(401).end();
  const u = new URL(req.url, `https://${req.headers.host}`);
  const q = u.searchParams.get('name');
  const chars = Math.min(Number(u.searchParams.get('chars') || 2500), 6000);
  const r = await sb(`documents?name=ilike.*${encodeURIComponent(q)}*&limit=1&select=drive_file_id,name`, { method: 'GET' });
  const d = (await r.json())[0];
  if (!d) return res.status(404).json({ error: 'no document matches' });
  const tk = await driveToken(req, process.env.DRIVE_FOLDER_ID || '1KKoqAJT_wBvSAv8qXlFpKMglSqmagzQ9');
  const buf = Buffer.from(await (await fetch(`https://www.googleapis.com/drive/v3/files/${d.drive_file_id}?alt=media&supportsAllDrives=true`, { headers: { Authorization: `Bearer ${tk}` } })).arrayBuffer());
  try {
    const { text, pages } = await pdfText(buf, d.name);
    res.json({ name: d.name, pages, text: text.slice(0, chars) });
  } catch (e) { res.status(500).json({ name: d.name, error: e.message }); }
}
