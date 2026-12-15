import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Post, Put } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { AppError, CurrentUser, JwtClaims, RequirePermission, withTenant } from '../lib';
import { LOG_POOL } from '../inbox/delivery-log';
import { DEFAULTS, KEYS, LIMITS, SAMPLES, VARIABLES, isKey, renderText, unknownPlaceholders, type Loc, type TemplateKey, type Text } from './templates';

/** A center's saved wording for one template and language (null when it uses the built-in text). Used when a notice is sent. */
export async function loadOverrides(db: PoolClient, tenantId: string, key: TemplateKey): Promise<Partial<Record<Loc, Text>>> {
  await db.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId]);
  const out: Partial<Record<Loc, Text>> = {};
  for (const r of (await db.query('SELECT locale, subject, headline, message FROM templates WHERE key=$1', [key])).rows) out[r.locale as Loc] = { subject: r.subject, headline: r.headline, message: r.message };
  return out;
}

const bad = (field: string, message: string) => new AppError('VALIDATION_ERROR', 422, message, [{ field, message }]);
function parseText(key: TemplateKey, b: any): Text {
  const t = {} as Text;
  for (const f of ['subject', 'headline', 'message'] as const) {
    const v = typeof b?.[f] === 'string' ? b[f].replace(/\r\n/g, '\n').trim() : '';
    if (v.length < 1) throw bad(f, `${f} is required`);
    if (v.length > LIMITS[f]) throw bad(f, `${f} can be at most ${LIMITS[f]} characters`);
    t[f] = v;
  }
  const unknown = unknownPlaceholders(key, t);
  if (unknown.length) throw bad('message', `Unknown placeholder: ${unknown.map((u) => `{${u}}`).join(', ')}. Allowed: ${VARIABLES[key].map((v) => `{${v}}`).join(', ')}`);
  return t;
}
function target(k: string, l: string): { key: TemplateKey; locale: Loc } {
  if (!isKey(k) || (l !== 'en' && l !== 'bn')) throw new AppError('NOT_FOUND', 404, 'Template not found');
  return { key: k, locale: l };
}

/** Per-center wording of the notices. Reading needs `tenant.settings.read`, changing `tenant.settings.update`. */
@Controller('notify/templates')
export class TemplatesController {
  constructor(@Inject(LOG_POOL) private pool: Pool) {}
  private run<T>(c: JwtClaims, fn: (db: PoolClient, t: string) => Promise<T>) {
    if (!c.tenant_id) throw new AppError('TENANT_REQUIRED', 403, 'Templates belong to a center');
    return withTenant(this.pool, c.tenant_id, (db) => fn(db, c.tenant_id!));
  }

  @Get() @RequirePermission('tenant.settings.read')
  list(@CurrentUser() c: JwtClaims) {
    return this.run(c, async (db) => {
      const rows = (await db.query('SELECT key, locale, subject, headline, message, updated_at FROM templates')).rows;
      return {
        samples: SAMPLES,
        data: KEYS.map((key) => ({
          key, variables: VARIABLES[key], defaults: DEFAULTS[key],
          overrides: Object.fromEntries((['en', 'bn'] as const).map((l) => { const r = rows.find((x) => x.key === key && x.locale === l); return [l, r ? { subject: r.subject, headline: r.headline, message: r.message, updated_at: r.updated_at } : null]; })),
        })),
      };
    });
  }

  @Put(':key/:locale') @RequirePermission('tenant.settings.update')
  async save(@CurrentUser() c: JwtClaims, @Param('key') k: string, @Param('locale') l: string, @Body() b: unknown) {
    const { key, locale } = target(k, l); const t = parseText(key, b);
    return this.run(c, async (db, tenant) => {
      const r = (await db.query(
        `INSERT INTO templates (tenant_id, key, locale, subject, headline, message, updated_by) VALUES ($1,$2,$3,$4,$5,$6,$7)
         ON CONFLICT (tenant_id, key, locale) DO UPDATE SET subject=EXCLUDED.subject, headline=EXCLUDED.headline, message=EXCLUDED.message, updated_by=EXCLUDED.updated_by, updated_at=now()
         RETURNING subject, headline, message, updated_at`, [tenant, key, locale, t.subject, t.headline, t.message, c.sub])).rows[0];
      return { key, locale, ...r };
    });
  }

  @Delete(':key/:locale') @HttpCode(204) @RequirePermission('tenant.settings.update')
  async reset(@CurrentUser() c: JwtClaims, @Param('key') k: string, @Param('locale') l: string) {
    const { key, locale } = target(k, l);
    await this.run(c, (db) => db.query('DELETE FROM templates WHERE key=$1 AND locale=$2', [key, locale]));
  }

  /** What a message would look like with sample values: the text in the body if given, else the saved wording, else the starting text. */
  @Post(':key/:locale/preview') @HttpCode(200) @RequirePermission('tenant.settings.read')
  async preview(@CurrentUser() c: JwtClaims, @Param('key') k: string, @Param('locale') l: string, @Body() b: any) {
    const { key, locale } = target(k, l);
    if (b && Object.keys(b).length) return { ...renderText(parseText(key, b), SAMPLES[locale]), source: 'draft' };
    return this.run(c, async (db) => {
      const r = (await db.query('SELECT subject, headline, message FROM templates WHERE key=$1 AND locale=$2', [key, locale])).rows[0];
      return { ...renderText(r ?? DEFAULTS[key][locale], SAMPLES[locale]), source: r ? 'saved' : 'default' };
    });
  }
}
