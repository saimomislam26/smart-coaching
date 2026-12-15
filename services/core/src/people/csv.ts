/** Small RFC-4180 CSV reader/writer (quotes, doubled quotes, CRLF, BOM, `,` or `;` as the separator — Excel in some locales saves `;`). */
export function parseCsv(text: string): string[][] {
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  const firstLine = text.split(/\r?\n/, 1)[0] ?? '';
  const sep = (firstLine.match(/;/g)?.length ?? 0) > (firstLine.match(/,/g)?.length ?? 0) ? ';' : ',';
  const rows: string[][] = []; let row: string[] = []; let cell = ''; let q = false; let touched = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch;
    } else if (ch === '"' && cell === '') { q = true; touched = true; }
    else if (ch === sep) { row.push(cell); cell = ''; touched = true; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      if (touched || cell !== '') { row.push(cell); rows.push(row); }
      row = []; cell = ''; touched = false;
    } else { cell += ch; touched = true; }
  }
  if (touched || cell !== '') { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((c) => c.trim() !== ''));      // blank lines are not rows
}

/** A cell that a spreadsheet would run as a formula gets a leading apostrophe (CSV-injection guard). */
const safe = (v: unknown) => {
  let s = v === null || v === undefined ? '' : v instanceof Date ? v.toISOString().slice(0, 10) : String(v);
  if (/^[=+\-@\t\r]/.test(s) && !/^\+?\d[\d\s-]*$/.test(s)) s = `'${s}`;     // phone numbers like +8801… are plain numbers, keep them
  return /[",\r\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
export const toCsv = (header: string[], rows: unknown[][]) => '﻿' + [header, ...rows].map((r) => r.map(safe).join(',')).join('\r\n') + '\r\n';
