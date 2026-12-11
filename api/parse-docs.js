import { sb, upsert, log, cronOk } from './_lib.js';
import { driveToken } from './_google.js';
import { pdfText, navRows, readStatement } from './_parse.js';
import { rate, guessCurrency } from './_fx.js';

const MAX = 60; // per run, so a cold start never times out
const LANES = 4; // files read at the same time

async function download(tk, id) {
  const r = await fetch(`https://www.googleapis.com/drive/v3/files/${id}?alt=media&supportsAllDrives=true`, { headers: { Authorization: `Bearer ${tk}` } });
  if (!r.ok) throw new Error(`download ${r.status}`);
  return Buffer.from(await r.arrayBuffer());
}

export default async function handler(req, res) {
  if (!cronOk(req)) return res.status(401).end();
  const started = Date.now();
  let done = 0, failed = 0, review = 0;
  try {
    // Newest first, and the NAV tracker ahead of everything else.
    const only = new URL(req.url, `https://${req.headers.host}`).searchParams.get('name');
    const filter = only ? `&name=ilike.*${encodeURIComponent(only)}*` : '';
    const r0 = await sb(`documents?status=eq.received${filter}&order=doc_type.desc,received_at.desc&limit=${MAX}`, { method: 'GET' });
    const todo = r0.ok ? await r0.json() : [];
    if (!r0.ok) throw new Error('documents query: ' + (await r0.text()).slice(0, 200));
    if (!todo.length) { await log('parse', 'ok', 'nothing waiting'); return res.json({ processed: 0, review: 0, failed: 0 }); }
    const tk = await driveToken(req, process.env.DRIVE_FOLDER_ID || '1KKoqAJT_wBvSAv8qXlFpKMglSqmagzQ9');
    const queue = [...todo];
    const worker = async () => {
     for (;;) {
      const d = queue.shift();
      if (!d || Date.now() - started > 42000) return;
      try {
        const buf = await download(tk, d.drive_file_id);
        const name = (d.name || '').toLowerCase();
        let extracted = null, status = 'processed', error = null;

        if (/\.(xlsx|xlsm)$/.test(name)) {
          const rows = await navRows(buf);
          if (rows.length) {
            await upsert('nav_history', rows, 'fund_id,date');
            extracted = { nav_rows: rows.length, first: rows[0]?.date, last: rows[rows.length - 1]?.date };
          } else { status = 'review'; error = 'No date and NAV columns found in the workbook'; }
        } else if (/factsheet|fact sheet|commentary|presentation|newsletter|prospectus|kiid|pds\b/.test(name)) {
          status = 'review'; error = 'Marketing or fund literature, not a holding statement';
        } else if (/\.pdf$/.test(name)) {
          const { text, pages } = await pdfText(buf, d.name);
          if (text.replace(/\s/g, '').length < 40) { status = 'review'; error = 'Scanned or image-only PDF, no text to read'; }
          else {
            extracted = readStatement(text, d.counterparty);
            const ccy = guessCurrency(text, d.counterparty);
            let fx = 1;
            if (ccy !== 'USD' && extracted.market_value != null) {
              try { fx = await rate(ccy, 'USD', extracted.as_of || d.period); }
              catch (e) { status = 'review'; error = 'Could not get the ' + ccy + '/USD rate: ' + e.message; }
            }
            extracted = { ...extracted, currency: ccy, fx_to_usd: fx, native_value: extracted.market_value };
            const v = extracted.market_value == null ? null : +(extracted.market_value * fx).toFixed(2);
            if (!extracted.rule) { status = 'review'; error = v == null ? 'Layout not recognised, nothing read' : 'Layout not recognised, found a possible value but will not post it'; }
            if (v == null && !error) { status = 'review'; error = 'No value found on the statement'; }
            else if (extracted.rule) {
              const as_of = extracted.as_of || d.period || new Date().toISOString().slice(0, 10);
              if (d.fund_id) await upsert('positions', [{
                fund_id: d.fund_id, as_of, symbol: (d.counterparty || 'DOC').toUpperCase(),
                description: d.name, asset_class: null, currency: ccy,
                quantity: extracted.quantity ?? null, price: extracted.price ?? null,
                market_value: v, cost_basis: extracted.cost_basis ?? null, source: d.counterparty || 'Document',
              }], 'fund_id,as_of,symbol,source');
              else { status = 'review'; error = 'Could not tell which fund this belongs to'; }
              if (extracted.check && status !== 'review') { status = 'review'; error = extracted.check; }
            }
            extracted = { ...extracted, pages };
          }
        } else if (/\.zip$/.test(name)) { status = 'review'; error = 'Zipped bundle, needs unpacking before it can be read'; }
        else if (/\.csv$/.test(name)) { status = 'review'; error = 'CSV export, column layout not mapped yet'; }
        else { status = 'review'; error = 'Not a statement format the reader handles (' + (name.split('.').pop() || '?') + ')'; }

        await sb(`documents?drive_file_id=eq.${d.drive_file_id}`, { method: 'PATCH', body: JSON.stringify({ status, error, extracted, processed_at: new Date().toISOString() }) });
        status === 'review' ? review++ : done++;
      } catch (e) {
        failed++;
        await sb(`documents?drive_file_id=eq.${d.drive_file_id}`, { method: 'PATCH', body: JSON.stringify({ status: 'failed', error: String(e.message).slice(0, 300) }) });
      }
     }
    };
    await Promise.all(Array.from({ length: LANES }, worker));
    await log('parse', failed ? 'error' : 'ok', `${done} read, ${review} need review, ${failed} failed`);
    res.json({ processed: done, review, failed });
  } catch (e) { await log('parse', 'error', e.message); res.status(500).json({ error: e.message }); }
}
