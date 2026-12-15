/** Downloads a table as an Excel file, or opens it as a clean printable page (the browser's "Save as PDF" makes the PDF — Bangla text stays correct). */
export type Cell = string | number | null;

export async function downloadXlsx(fileName: string, sheet: string, header: string[], rows: Cell[][]) {
  const { default: writeExcelFile } = await import('write-excel-file/browser');
  const data = [header.map((h) => ({ value: h, fontWeight: 'bold' as const })), ...rows.map((r) => r.map((v) => (v === null || v === '' ? null : typeof v === 'number' ? { value: v, type: Number } : { value: String(v), type: String })))];
  await writeExcelFile(data as never, { sheet } as never).toFile(fileName);
}

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/** Opens a print view; returns false if the browser blocked the pop-up. */
export function printTable(title: string, subtitle: string, header: string[], rows: Cell[][]): boolean {
  const w = window.open('', '_blank');
  if (!w) return false;
  w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>
body{font:14px system-ui,'Noto Sans Bengali',sans-serif;margin:24px;color:#111}h1{font-size:20px;margin:0}p{color:#555;margin:4px 0 16px}
table{border-collapse:collapse;width:100%}th,td{border:1px solid #ccc;padding:6px 8px;text-align:left}th{background:#f3f4f6}td.n{text-align:right}
@media print{body{margin:0}}</style></head><body><h1>${esc(title)}</h1><p>${esc(subtitle)}</p><table><thead><tr>${header.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((v) => `<td${typeof v === 'number' ? ' class="n"' : ''}>${esc(v)}</td>`).join('')}</tr>`).join('')}</tbody></table><script>onload=()=>setTimeout(()=>print(),200)</script></body></html>`);
  w.document.close();
  return true;
}
