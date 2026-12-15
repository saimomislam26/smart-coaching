/**
 * Turns an uploaded sheet into the CSV text the import API takes. `.csv` is passed through; `.xlsx` is read in the browser (first sheet),
 * so the server only ever parses CSV. Excel quirks handled here: dates arrive as real dates (→ 2010-05-01) and a phone typed as a number loses its
 * leading zero (1712345678 → 01712345678).
 */
export class SheetError extends Error {
  constructor(public code: 'SHEET_UNREADABLE' | 'SHEET_EMPTY' | 'SHEET_TYPE') { super(code); }
}

const cell = (v: unknown) => {
  const s = v === null || v === undefined ? '' : v instanceof Date ? v.toISOString().slice(0, 10) : String(v);
  return /[",\r\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const isPhoneColumn = (h: unknown) => /phone|mobile/i.test(String(h ?? ''));

export async function sheetToCsv(file: File): Promise<string> {
  const name = file.name.toLowerCase();
  if (/\.(csv|txt)$/.test(name)) return file.text();
  if (!name.endsWith('.xlsx')) throw new SheetError('SHEET_TYPE');                // .xls (old binary Excel) and anything else
  let rows: unknown[][];
  try {
    const { default: readExcelFile } = await import('read-excel-file/browser');
    const sheets = await readExcelFile(file);
    rows = (sheets[0]?.data ?? []) as unknown[][];
  } catch { throw new SheetError('SHEET_UNREADABLE'); }
  const used = rows.filter((r) => r.some((c) => c !== null && c !== undefined && String(c).trim() !== ''));
  if (used.length === 0) throw new SheetError('SHEET_EMPTY');
  const header = used[0];
  return used.map((r, ri) => header.map((_, ci) => {
    const v = r[ci];
    if (ri > 0 && typeof v === 'number' && isPhoneColumn(header[ci])) {
      const d = String(Math.round(v));
      return cell(/^1\d{9}$/.test(d) ? `0${d}` : d);
    }
    return cell(v);
  }).join(',')).join('\r\n') + '\r\n';
}
