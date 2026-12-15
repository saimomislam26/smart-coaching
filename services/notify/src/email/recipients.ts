import { Logger } from '@nestjs/common';
import { InternalClient } from '../lib';

export interface Recipient { email: string; name: string; locale?: string; user_id?: string | null }
/** Who holds the roles the center owner chose for plan alerts (Auth knows the people and their emails). */
export interface RecipientDirectory { find(tenantId: string, roles: string[]): Promise<Recipient[]> }

export class AuthRecipients implements RecipientDirectory {
  private c: InternalClient;
  constructor(baseUrl: string, secret: string) { this.c = new InternalClient({ caller: 'notify', secret, baseUrl, timeoutMs: 5000 }); }
  async find(tenantId: string, roles: string[]): Promise<Recipient[]> {
    if (!roles.length) return [];
    return (await this.c.post<{ data: Recipient[] }>('/internal/auth/recipients', { tenant_id: tenantId, roles })).data;
  }
}
export function recipientsFromEnv(env = process.env): RecipientDirectory | null {
  return env.AUTH_INTERNAL_SECRET ? new AuthRecipients(env.AUTH_URL ?? 'http://localhost:4101', env.AUTH_INTERNAL_SECRET) : null;
}
export const log = new Logger('recipients');
