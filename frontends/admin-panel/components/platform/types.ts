export interface CenterRow {
  id: string; name: string; slug: string; tenant_type: string; status: string; plan_code: string;
  plan_expires_at: string | null; suspended_reason?: 'manual' | 'plan_expired' | null; phone: string | null; email: string | null; created_at: string;
}
export interface Paged<T> { data: T[]; meta: { page: number; limit: number; total: number } }
export interface CenterDetailData extends CenterRow { usage: { branches: number; feature_flags: Record<string, boolean> } }
export const PLANS = ['trial', 'basic', 'standard', 'premium'] as const;
export const date = (iso: string | null, locale?: string) => (iso ? new Date(iso).toLocaleDateString(locale ?? 'en-GB', { year: 'numeric', month: 'short', day: 'numeric' }) : '—');
export const dateTime = (iso: string | null) => (iso ? new Date(iso).toLocaleString('en-GB', { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—');
/** ISO → value for <input type="datetime-local"> in the viewer's local time */
export const toLocalInput = (iso: string | null) => { if (!iso) return ''; const d = new Date(iso); const z = (n: number) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}T${z(d.getHours())}:${z(d.getMinutes())}`; };
export const daysLeft = (iso: string | null) => (iso ? Math.ceil((new Date(iso).getTime() - Date.now()) / 86_400_000) : null);
