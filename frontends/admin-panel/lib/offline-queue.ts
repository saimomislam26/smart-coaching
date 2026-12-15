// Attendance marks taken without internet wait here (this browser only) and are sent when the connection is back.
// The server call is an upsert per student, so sending the same marks twice is harmless.
const KEY = 'sc-att-queue';
export interface Mark { student_id: string; status: string; absence_reason?: string }
export interface Draft { sessionId: string; marks: Mark[]; rest?: string; at: string }

const read = (): Draft[] => { try { return JSON.parse(localStorage.getItem(KEY) ?? '[]') as Draft[]; } catch { return []; } };
const write = (d: Draft[]) => { try { if (d.length) localStorage.setItem(KEY, JSON.stringify(d)); else localStorage.removeItem(KEY); } catch { /* storage full or blocked */ } };

export const queued = () => read().length;

/** Keeps one draft per class session; a later mark for the same student replaces the earlier one. */
export function enqueue(sessionId: string, marks: Mark[], rest?: string) {
  const all = read(); const cur = all.find((d) => d.sessionId === sessionId);
  if (cur) { const byId = new Map(cur.marks.map((m) => [m.student_id, m])); marks.forEach((m) => byId.set(m.student_id, m)); cur.marks = [...byId.values()]; cur.rest = rest ?? cur.rest; cur.at = new Date().toISOString(); }
  else all.push({ sessionId, marks, rest, at: new Date().toISOString() });
  write(all);
}

/**
 * Sends every waiting draft. A draft that the server refuses (the class was closed, the person lost access) is dropped and counted as
 * `failed` so it is not retried forever; a network failure keeps it for the next try.
 */
export async function flush(send: (d: Draft) => Promise<void>): Promise<{ sent: number; failed: number; left: number }> {
  let sent = 0; let failed = 0; const keep: Draft[] = [];
  for (const d of read()) {
    try { await send(d); sent++; }
    catch (e) { if ((e as { code?: string }).code === 'NETWORK') keep.push(d); else failed++; }
  }
  write(keep);
  return { sent, failed, left: keep.length };
}
