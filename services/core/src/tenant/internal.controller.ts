import { Body, Controller, HttpCode, Inject, Post, UseGuards } from '@nestjs/common';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsUUID } from 'class-validator';
import type { Pool } from 'pg';
import { InternalAuthGuard, Public } from '../lib';
import { withPlatform } from '../db-schema';
import { FilesService } from '../files/files.service';
import { PG_POOL } from './tenant.service';

class CardsDto { @IsArray() @ArrayMinSize(1) @ArrayMaxSize(50) @IsUUID(undefined, { each: true }) tenant_ids!: string[] }

/** Service-to-service only (HMAC-signed). Auth asks for the name and logo of the centers a person belongs to, to show them as cards after sign-in. */
@Public()
@UseGuards(InternalAuthGuard)
@Controller('internal/core')
export class InternalController {
  constructor(@Inject(PG_POOL) private pool: Pool, @Inject(FilesService) private files: FilesService) {}

  @Post('center-cards') @HttpCode(200)
  async cards(@Body() d: CardsDto) {
    const rows = (await withPlatform(this.pool, (db) => db.query('SELECT id, name, logo_file_id FROM tenants WHERE id = ANY($1)', [[...new Set(d.tenant_ids)]]))).rows;
    const data = [];
    for (const r of rows) data.push({ tenant_id: r.id as string, name: r.name as string, logo_url: await this.files.urlFor(r.id, r.logo_file_id).catch(() => null) });
    return { data };
  }
}
