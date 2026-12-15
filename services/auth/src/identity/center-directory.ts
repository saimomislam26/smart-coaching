import { Logger } from '@nestjs/common';
import { InternalClient } from '../lib';

export interface CenterInfo { name: string; logo_url: string | null }
/** Where the name and logo of a center come from (Core owns them). Failing soft: a missing answer only means the card shows the center code. */
export interface CenterDirectory { cards(tenantIds: string[]): Promise<Map<string, CenterInfo>> }
export const CENTER_DIRECTORY = 'CENTER_DIRECTORY';

export class CoreCenterDirectory implements CenterDirectory {
  private log = new Logger('center-directory');
  private c: InternalClient;
  constructor(baseUrl: string, secret: string) { this.c = new InternalClient({ caller: 'auth', secret, baseUrl, timeoutMs: 4000 }); }
  async cards(ids: string[]): Promise<Map<string, CenterInfo>> {
    const out = new Map<string, CenterInfo>();
    if (!ids.length) return out;
    try {
      const r = await this.c.post<{ data: { tenant_id: string; name: string; logo_url: string | null }[] }>('/internal/core/center-cards', { tenant_ids: ids });
      for (const x of r.data) out.set(x.tenant_id, { name: x.name, logo_url: x.logo_url });
    } catch (e) { this.log.warn(`could not load center cards: ${String(e)}`); }
    return out;
  }
}

export function centerDirectoryFromEnv(env = process.env): CenterDirectory {
  if (env.CORE_INTERNAL_SECRET) return new CoreCenterDirectory(env.CORE_URL ?? 'http://localhost:4102', env.CORE_INTERNAL_SECRET);
  return { async cards() { return new Map(); } };
}
