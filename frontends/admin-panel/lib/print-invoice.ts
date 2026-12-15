/** Opens one invoice as a clean printable page; the browser's "Save as PDF" makes the file (Bangla text stays correct). */
export interface InvoiceDetail {
  invoice_no: string; student_name: string; student_code: string; issue_date: string; due_date: string; status: string; description: string;
  total: string; paid_total: string; balance: string;
  items: { item_type: string; description: string; quantity: string; amount: string }[];
  payments: { payment_no: string; method: string; amount: string; date: string; receipt_no: string | null }[];
}
export interface InvoiceLabels {
  invoice: string; student: string; issued: string; due: string; item: string; amount: string; total: string; paid: string; balance: string; payments: string; method: string; receipt: string; date: string; statusPaid: string;
  methods: Record<string, string>;
}
const esc = (s: unknown) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/** Returns false when the browser blocked the new window. */
export function printInvoice(centerName: string, d: InvoiceDetail, l: InvoiceLabels): boolean {
  const w = window.open('', '_blank');
  if (!w) return false;
  const rows = d.items.map((i) => `<tr><td>${esc(i.description)}</td><td class="n">${Number(i.amount) < 0 ? '−' : ''}৳${esc(Math.abs(Number(i.amount)).toFixed(2))}</td></tr>`).join('');
  const pay = d.payments.map((p) => `<tr><td>${esc(p.date)}</td><td>${esc(l.methods[p.method] ?? p.method)}</td><td>${esc(p.receipt_no ?? p.payment_no)}</td><td class="n">৳${esc(p.amount)}</td></tr>`).join('');
  w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${esc(l.invoice)} ${esc(d.invoice_no)}</title><style>
body{font:14px system-ui,'Noto Sans Bengali',sans-serif;margin:32px;color:#111;max-width:720px}h1{font-size:20px;margin:0}h2{font-size:15px;margin:24px 0 6px}.m{color:#555;margin:2px 0}
table{border-collapse:collapse;width:100%;margin-top:8px}th,td{border-bottom:1px solid #ddd;padding:6px 8px;text-align:left}th{background:#f3f4f6}td.n,th.n{text-align:right}
.t td{border:0;padding:3px 8px}.stamp{display:inline-block;border:2px solid #15803d;color:#15803d;padding:2px 10px;border-radius:6px;font-weight:700;margin-top:8px}@media print{body{margin:0}}</style></head><body>
<h1>${esc(centerName)}</h1><p class="m"><strong>${esc(l.invoice)} ${esc(d.invoice_no)}</strong></p>
<p class="m">${esc(l.student)}: ${esc(d.student_name)} (${esc(d.student_code)})</p><p class="m">${esc(l.issued)}: ${esc(d.issue_date)} · ${esc(l.due)}: ${esc(d.due_date)}</p>
<table><thead><tr><th>${esc(l.item)}</th><th class="n">${esc(l.amount)}</th></tr></thead><tbody>${rows}</tbody></table>
<table class="t"><tr><td class="n">${esc(l.total)}</td><td class="n" style="width:140px"><strong>৳${esc(d.total)}</strong></td></tr><tr><td class="n">${esc(l.paid)}</td><td class="n">৳${esc(d.paid_total)}</td></tr><tr><td class="n">${esc(l.balance)}</td><td class="n"><strong>৳${esc(d.balance)}</strong></td></tr></table>
${d.status === 'paid' ? `<div class="stamp">${esc(l.statusPaid)}</div>` : ''}
${d.payments.length ? `<h2>${esc(l.payments)}</h2><table><thead><tr><th>${esc(l.date)}</th><th>${esc(l.method)}</th><th>${esc(l.receipt)}</th><th class="n">${esc(l.amount)}</th></tr></thead><tbody>${pay}</tbody></table>` : ''}
<script>onload=()=>setTimeout(()=>print(),200)</script></body></html>`);
  w.document.close();
  return true;
}

export interface GroupReceipt {
  student_name: string; student_code: string; method: string; transaction_ref: string | null; total: string; issued_at: string | null;
  parts: { receipt_no: string | null; invoice_no: string; description: string; amount: string; invoice_balance: string }[];
}
export interface GroupReceiptLabels { receipt: string; student: string; method: string; transaction: string; date: string; invoice: string; item: string; amount: string; stillDue: string; total: string; methods: Record<string, string> }

/** One receipt page for a payment that covered several invoices. Returns false when the browser blocked the new window. */
export function printGroupReceipt(centerName: string, g: GroupReceipt, l: GroupReceiptLabels): boolean {
  const w = window.open('', '_blank');
  if (!w) return false;
  const rows = g.parts.map((p) => `<tr><td>${esc(p.receipt_no ?? '')}</td><td>${esc(p.invoice_no)}</td><td>${esc(p.description)}</td><td class="n">৳${esc(p.amount)}</td><td class="n">৳${esc(p.invoice_balance)}</td></tr>`).join('');
  w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${esc(l.receipt)}</title><style>
body{font:14px system-ui,'Noto Sans Bengali',sans-serif;margin:32px;color:#111;max-width:760px}h1{font-size:20px;margin:0}.m{color:#555;margin:2px 0}
table{border-collapse:collapse;width:100%;margin-top:12px}th,td{border-bottom:1px solid #ddd;padding:6px 8px;text-align:left}th{background:#f3f4f6}td.n,th.n{text-align:right}@media print{body{margin:0}}</style></head><body>
<h1>${esc(centerName)}</h1><p class="m"><strong>${esc(l.receipt)}</strong>${g.issued_at ? ` · ${esc(new Date(g.issued_at).toLocaleDateString('en-GB'))}` : ''}</p>
<p class="m">${esc(l.student)}: ${esc(g.student_name)} (${esc(g.student_code)})</p><p class="m">${esc(l.method)}: ${esc(l.methods[g.method] ?? g.method)}${g.transaction_ref ? ` · ${esc(l.transaction)}: ${esc(g.transaction_ref)}` : ''}</p>
<table><thead><tr><th>${esc(l.receipt)}</th><th>${esc(l.invoice)}</th><th>${esc(l.item)}</th><th class="n">${esc(l.amount)}</th><th class="n">${esc(l.stillDue)}</th></tr></thead><tbody>${rows}</tbody></table>
<p style="text-align:right;font-size:16px;margin-top:12px"><strong>${esc(l.total)}: ৳${esc(g.total)}</strong></p>
<script>onload=()=>setTimeout(()=>print(),200)</script></body></html>`);
  w.document.close();
  return true;
}
