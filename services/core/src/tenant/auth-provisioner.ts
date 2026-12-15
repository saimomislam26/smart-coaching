import { InternalClient } from '../lib';

export interface OwnerInput { display_name: string; phone?: string; email?: string; password: string }

/** Port to the Auth service. The real implementation calls Auth's signed internal API; tests use a fake. */
export interface AuthProvisioner {
  provision(i: { tenant_id: string; slug: string; status: 'pending' | 'active'; owner: OwnerInput }): Promise<{ owner_user_id: string }>;
  rollback(tenantId: string): Promise<void>;
  setStatus(tenantId: string, status: 'active' | 'suspended' | 'pending', reason?: 'manual' | 'plan_expired'): Promise<void>;
  /** Creates (or re-sends) the login of a guardian/teacher and links it to the Core record through `profile_ref_id`. */
  inviteUser(i: InviteInput): Promise<{ user_id: string; status: string; resent: boolean }>;
}
export interface InviteInput { tenant_id: string; user_type: 'guardian' | 'teacher' | 'student'; profile_ref_id: string; display_name: string; phone?: string; email?: string; locale?: string }
export const AUTH_PROVISIONER = 'AUTH_PROVISIONER';

export class HttpAuthProvisioner implements AuthProvisioner {
  private c: InternalClient;
  constructor(baseUrl: string, secret: string) { this.c = new InternalClient({ caller: 'core', secret, baseUrl, timeoutMs: 8000 }); }
  provision(i: Parameters<AuthProvisioner['provision']>[0]) { return this.c.post<{ owner_user_id: string }>('/internal/auth/tenants', i); }
  async rollback(tenantId: string) { await this.c.request('DELETE', `/internal/auth/tenants/${tenantId}`); }
  async setStatus(tenantId: string, status: 'active' | 'suspended' | 'pending', reason?: 'manual' | 'plan_expired') { await this.c.post(`/internal/auth/tenants/${tenantId}/status`, { status, ...(reason ? { reason } : {}) }); }
  inviteUser(i: InviteInput) { return this.c.post<{ user_id: string; status: string; resent: boolean }>('/internal/auth/users', i); }
}
