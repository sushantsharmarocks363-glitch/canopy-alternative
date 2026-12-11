// Turns a statement into numbers. One generic labelled-number reader plus
// per-counterparty rules, so a new format degrades to "needs review" instead of
// writing a wrong figure into the fund's books.
import { extractText, getDocumentProxy } from 'unpdf';
import ExcelJS from 'exceljs';

export const num = s => {
  if (s == null) return null;
  let t = String(s).replace(/[^0-9().,\-]/g, '').trim();
  if (!t) return null;
  const neg = /^\(.*\)$/.test(t) || t.startsWith('-');
  t = t.replace(/[()\-]/g, '');
  if (/,\d{2}$/.test(t) && !/\.\d/.test(t)) t = t.replace(',', '.'); // 1.234,56
  t = t.replace(/,/g, '');
  const v = parseFloat(t);
  if (!isFinite(v)) return null;
  return neg ? -v : v;
};

const MON = 'jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec';
export function findDate(text) {
  const t = text.replace(/\s+/g, ' ');
  let m = t.match(new RegExp(`(\\d{1,2})\\s*(?:st|nd|rd|th)?\\s+(${MON})[a-z]*\\.?\\s+(20\\d{2})`, 'i'));
  if (m) return iso(m[3], MON.split('|').indexOf(m[2].toLowerCase()) + 1, m[1]);
  m = t.match(new RegExp(`(${MON})[a-z]*\\.?\\s+(\\d{1,2}),?\\s+(20\\d{2})`, 'i'));
  if (m) return iso(m[3], MON.split('|').indexOf(m[1].toLowerCase()) + 1, m[2]);
  m = t.match(/(20\d{2})[-/](\d{1,2})[-/](\d{1,2})/);
  if (m) return iso(m[1], m[2], m[3]);
  m = t.match(/(\d{1,2})[-/](\d{1,2})[-/](20\d{2})/);
  if (m) return iso(m[3], m[2], m[1]); // day first: AU/SG statements
  return null;
}
const iso = (y, m, d) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;

// Reads "<label> .... <number>" on the same line or the line after.
export function labelled(text, labels) {
  const lines = text.split(/\r?\n/).map(l => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
  for (let i = 0; i < lines.length; i++) {
    const low = lines[i].toLowerCase();
    for (const lab of labels) {
      if (!low.includes(lab)) continue;
      const after = lines[i].slice(low.indexOf(lab) + lab.length);
      const here = after.match(/\(?-?[\d][\d,. ]*\d\)?|\(?-?\d\)?/);
      if (here) { const v = num(here[0]); if (v !== null) return v; }
      for (let j = 1; j <= 2 && i + j < lines.length; j++) {
        const nxt = lines[i + j].match(/^\(?-?[\d][\d,. ]*\d\)?$/);
        if (nxt) { const v = num(nxt[0]); if (v !== null) return v; }
      }
    }
  }
  return null;
}

const FIELDS = {
  market_value: ['total market value', 'market value', 'net asset value', 'closing balance', 'total value', 'value of holding', 'total portfolio value', 'closing market value'],
  quantity: ['units held', 'closing units', 'number of units', 'units on issue', 'total units', 'closing balance of units'],
  price: ['unit price', 'price per unit', 'nav per unit', 'net asset value per unit', 'closing price'],
  cost_basis: ['cost base', 'cost basis', 'total cost', 'acquisition cost'],
  income: ['distribution', 'income', 'interest earned'],
};

// Castlegate "Statement of Activity", used by Goldleaf. The columns come out of
// the PDF jumbled, so this keys off the labels and then proves units x price
// against the stated closing value before it accepts anything.
export function castlegate(text) {
  const t = text.replace(/\r/g, '');
  const vd = t.match(/Valuation Date\s*:?\s*(\d{2})-(\d{2})-(\d{4})/i);
  if (!vd) return null;
  const as_of = `${vd[3]}-${vd[2]}-${vd[1]}`;
  const cc = t.match(/Currency\s*:?\s*([A-Z]{3})/) || t.match(/:Currency\s*([A-Z]{3})/);
  const nums = [...t.matchAll(/([\d,]+\.\d{2,3})/g)].map(m => num(m[1])).filter(v => v !== null);
  // units carry three decimals, the price two; the pair appears together
  const pair = t.match(/([\d,]+\.\d{3})\s+([\d,]+\.\d{2})\s*\n\s*[\d,]+\.\d{2}\s*\n\s*([\d,]+\.\d{2})/);
  let quantity = null, price = null, market_value = null;
  if (pair) { quantity = num(pair[1]); price = num(pair[2]); market_value = num(pair[3]); }
  if (quantity == null) {
    const cp = t.match(/Closing Price\s*\n\s*(?:[\d,]+\.\d{2}\s*\n\s*)?([\d,]+\.\d{2})/i);
    const sh = t.match(/Closing Balance of Shares|Closing Market Value of Account/i) ? (t.match(/([\d,]+\.\d{3})\s+[\d,]+\.\d{2}\s*$/m) || [])[1] : null;
    price = cp ? num(cp[1]) : null; quantity = sh ? num(sh) : null;
    if (price && quantity) market_value = +(price * quantity).toFixed(2);
  }
  if (!(quantity && price && market_value)) return null;
  const implied = quantity * price;
  if (Math.abs(implied - market_value) / market_value > 0.005) return null; // refuse rather than guess
  if (!nums.includes(market_value)) return null;
  return { as_of, currency: cc ? cc[1] : 'USD', quantity, price, market_value, rule: 'castlegate' };
}

export function readStatement(text, counterparty) {
  const exact = castlegate(text);
  if (exact) return exact;
  const out = { as_of: findDate(text) };
  for (const [k, labels] of Object.entries(FIELDS)) {
    const v = labelled(text, labels);
    if (v !== null) out[k] = v;
  }
  // A unit price above a few hundred is almost always a mis-read total.
  if (out.price && out.quantity && out.market_value == null) out.market_value = +(out.price * out.quantity).toFixed(2);
  if (out.price && out.quantity && out.market_value) {
    const implied = out.price * out.quantity;
    if (implied && Math.abs(implied - out.market_value) / Math.max(implied, out.market_value) > 0.02) out.check = 'price x units does not match the stated value';
  }
  if (counterparty === 'Barwon' && out.market_value == null) out.market_value = labelled(text, ['total']);
  // Nothing here was matched by a rule written for this format, so it is a
  // candidate for a human to confirm, never a figure to post to the book.
  out.rule = null;
  if (out.market_value != null && Math.abs(out.market_value) < 1000) out.market_value = null;
  return out;
}

export const pwFromName = name => (String(name || '').match(/_pw[_-]([A-Za-z0-9]+)/) || [])[1] || null;
export async function pdfText(buf, name) {
  const pw = pwFromName(name);
  const doc = await getDocumentProxy(new Uint8Array(buf), pw ? { password: pw } : undefined);
  const { text, totalPages } = await extractText(doc, { mergePages: true });
  return { text: String(text), pages: totalPages };
}

// NAV tracker workbook: finds a date column and a NAV column on every sheet.
export async function navRows(buf) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf);
  const rows = [];
  wb.eachSheet(sheet => {
    const fund = /maf|multi|growth/i.test(sheet.name) ? 'growth' : /if|income/i.test(sheet.name) ? 'income' : null;
    let dateCol = null, navCol = null, cashCol = null, headerRow = 0;
    sheet.eachRow((row, n) => {
      if (headerRow && n <= headerRow) return;
      const cells = [];
      row.eachCell({ includeEmpty: true }, (c, i) => { cells[i] = c.value; });
      if (!headerRow) {
        cells.forEach((v, i) => {
          const s = String(v ?? '').toLowerCase();
          if (!dateCol && /^date|as at|valuation date/.test(s)) dateCol = i;
          if (!navCol && /\bnav\b|net asset value/.test(s)) navCol = i;
          if (!cashCol && /\bcash\b/.test(s)) cashCol = i;
        });
        if (dateCol && navCol) headerRow = n;
        return;
      }
      const d = cells[dateCol], v = num(cells[navCol]?.result ?? cells[navCol]);
      const date = d instanceof Date ? d.toISOString().slice(0, 10) : findDate(String(d ?? ''));
      if (date && v !== null) rows.push({ fund_id: fund, date, nav: v, cash: cashCol ? num(cells[cashCol]?.result ?? cells[cashCol]) : null });
    });
  });
  return rows.filter(r => r.fund_id);
}
