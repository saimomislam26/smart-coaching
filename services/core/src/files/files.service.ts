import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Pool } from 'pg';
import { randomUUID } from 'node:crypto';
import { AppError, JwtClaims, notFound, withTenant } from '../lib';
import { FILE_STORAGE, FileStorage } from './s3';
import { PG_POOL, tenantOf } from '../tenant/tenant.service';

export const PURPOSES = ['logo', 'banner'] as const;                     // the center-profile images (public API: /files/uploads)
export type Purpose = (typeof PURPOSES)[number];
export type PhotoKind = 'student' | 'teacher';                          // person photos (API: /students/:id/photo, /teachers/:id/photo)
type AnyPurpose = Purpose | 'student_photo' | 'teacher_photo';
export const TYPES: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };
export const MAX_BYTES: Record<AnyPurpose, number> = { logo: 2 * 1024 * 1024, banner: 5 * 1024 * 1024, student_photo: 2 * 1024 * 1024, teacher_photo: 2 * 1024 * 1024 };
export const UPLOAD_TTL = 600;     // seconds an upload link works
export const DOWNLOAD_TTL = 900;   // seconds a view link works
/** Where a ready file is attached: the center row (logo, banner) or the person it belongs to (`ref_id`). */
const TARGET: Record<AnyPurpose, { table: string; col: string; byRef: boolean }> = {
  logo: { table: 'tenants', col: 'logo_file_id', byRef: false }, banner: { table: 'tenants', col: 'banner_file_id', byRef: false },
  student_photo: { table: 'students', col: 'photo_file_id', byRef: true }, teacher_photo: { table: 'teachers', col: 'photo_file_id', byRef: true },
};
const PHOTO: Record<PhotoKind, AnyPurpose> = { student: 'student_photo', teacher: 'teacher_photo' };

@Injectable()
export class FilesService {
  private log = new Logger('files');
  private bucketReady = false;
  constructor(@Inject(PG_POOL) private pool: Pool, @Inject(FILE_STORAGE) private storage: FileStorage) {}

  /** Storage is optional at startup: if it is down, callers get a clean 503 instead of a crash or a 500. */
  private async viaStorage<T>(fn: () => Promise<T>): Promise<T> {
    try { return await fn(); }
    catch (e) {
      if (e instanceof AppError) throw e;
      this.log.warn(`file storage unavailable: ${String(e)}`);
      throw new AppError('STORAGE_UNAVAILABLE', 503, 'File storage is not available right now. Try again shortly.');
    }
  }
  /** Creates the bucket on first use (covers storage that started after this service). */
  private async ensureReady() {
    if (this.bucketReady) return;
    await this.viaStorage(() => this.storage.ensureReady());
    this.bucketReady = true;
  }

  /** Step 1: reserve a file and hand the browser a short-lived upload link. */
  async requestUpload(c: JwtClaims, d: { purpose: AnyPurpose; content_type: string; size_bytes: number }, refId: string | null = null) {
    const t = tenantOf(c);
    const ext = TYPES[d.content_type];
    if (!ext) throw new AppError('FILE_TYPE', 422, 'Only PNG, JPEG or WebP images are allowed');
    if (d.size_bytes > MAX_BYTES[d.purpose]) throw new AppError('FILE_TOO_LARGE', 422, `A ${d.purpose} can be at most ${MAX_BYTES[d.purpose] / 1048576} MB`);
    await this.ensureReady();
    const id = randomUUID();
    const key = `${t}/${d.purpose}/${id}.${ext}`;
    await withTenant(this.pool, t, (db) => db.query(
      `INSERT INTO files(id,tenant_id,purpose,storage_key,content_type,size_bytes,uploaded_by,ref_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [id, t, d.purpose, key, d.content_type, d.size_bytes, c.sub ?? null, refId]));
    const target = await this.viaStorage(async () => this.storage.uploadTarget(key, d.content_type, UPLOAD_TTL));
    return { file_id: id, upload: { ...target, expires_in: UPLOAD_TTL } };
  }

  /** Step 2: after the browser uploaded, verify the stored object and attach it to the center profile. */
  async complete(c: JwtClaims, id: string) {
    const t = tenantOf(c);
    const f = await this.row(t, id);
    if (f.status === 'ready') return this.view(f);
    if (f.status === 'deleted') throw new AppError('FILE_GONE', 410, 'This upload was cancelled');
    const head = await this.viaStorage(() => this.storage.head(f.storage_key));
    if (!head) throw new AppError('UPLOAD_MISSING', 409, 'The file has not been uploaded yet');
    const bad = head.size <= 0 || head.size > MAX_BYTES[f.purpose as AnyPurpose] || Number(f.size_bytes) !== head.size ||
      (head.contentType && head.contentType.split(';')[0] !== f.content_type);
    if (bad) {
      await this.discard(t, f);
      throw new AppError('UPLOAD_MISMATCH', 422, 'The uploaded file does not match what was declared (size or type)');
    }
    const tg = TARGET[f.purpose as AnyPurpose]; const key = tg.byRef ? f.ref_id : t;
    const old = await withTenant(this.pool, t, async (db) => {
      const prev = (await db.query(`SELECT ${tg.col} AS id FROM ${tg.table} WHERE id=$1 FOR UPDATE`, [key])).rows[0]?.id as string | null;
      await db.query(`UPDATE files SET status='ready', completed_at=now() WHERE id=$1`, [id]);
      await db.query(`UPDATE ${tg.table} SET ${tg.col}=$2, updated_at=now() WHERE id=$1`, [key, id]);
      if (prev && prev !== id) {
        const o = (await db.query(`UPDATE files SET status='deleted' WHERE id=$1 RETURNING storage_key`, [prev])).rows[0];
        return o?.storage_key as string | undefined;
      }
    });
    if (old) await this.storage.remove(old).catch((e) => this.log.warn(`could not remove replaced file: ${String(e)}`));
    return this.view({ ...f, status: 'ready' });
  }

  async get(c: JwtClaims, id: string) {
    const f = await this.row(tenantOf(c), id);
    if (f.status !== 'ready') throw notFound('File');
    return this.view(f);
  }

  async remove(c: JwtClaims, id: string) {
    const t = tenantOf(c);
    await this.discard(t, await this.row(t, id));
  }

  /** Signed view link for a ready file (null when none). Used by the center profile. */
  async urlFor(t: string, fileId: string | null): Promise<string | null> {
    if (!fileId) return null;
    const r = await withTenant(this.pool, t, (db) => db.query(`SELECT storage_key FROM files WHERE id=$1 AND status='ready'`, [fileId]));
    return r.rows[0] ? this.storage.viewUrl(r.rows[0].storage_key, DOWNLOAD_TTL) : null;
  }

  private async row(t: string, id: string) {
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw notFound('File');
    const f = (await withTenant(this.pool, t, (db) => db.query('SELECT * FROM files WHERE id=$1', [id]))).rows[0];
    if (!f) throw notFound('File');
    return f;
  }

  private view(f: any) {
    return { id: f.id, purpose: f.purpose, content_type: f.content_type, size_bytes: Number(f.size_bytes), status: f.status, url: this.storage.viewUrl(f.storage_key, DOWNLOAD_TTL), url_expires_in: DOWNLOAD_TTL };
  }

  private async discard(t: string, f: any) {
    const tg = TARGET[f.purpose as AnyPurpose]; const key = tg.byRef ? f.ref_id : t;
    await withTenant(this.pool, t, async (db) => {
      await db.query(`UPDATE ${tg.table} SET ${tg.col}=NULL, updated_at=now() WHERE id=$1 AND ${tg.col}=$2`, [key, f.id]);
      await db.query(`UPDATE files SET status='deleted' WHERE id=$1`, [f.id]);
    });
    await this.storage.remove(f.storage_key).catch((e) => this.log.warn(`could not remove file object: ${String(e)}`));
  }

  // ---------------- person photos (student / teacher) ----------------
  /** The person must be a live record of THIS center (RLS-scoped lookup), otherwise 404. */
  private async person(t: string, kind: PhotoKind, id: string) {
    const table = kind === 'student' ? 'students' : 'teachers';
    const ok = /^[0-9a-f-]{36}$/i.test(id) && (await withTenant(this.pool, t, (db) => db.query(`SELECT 1 FROM ${table} WHERE id=$1 AND deleted_at IS NULL`, [id]))).rowCount;
    if (!ok) throw notFound(kind === 'student' ? 'Student' : 'Teacher');
  }
  async requestPhoto(c: JwtClaims, kind: PhotoKind, id: string, d: { content_type: string; size_bytes: number }) {
    await this.person(tenantOf(c), kind, id);
    return this.requestUpload(c, { purpose: PHOTO[kind], ...d }, id);
  }
  async completePhoto(c: JwtClaims, kind: PhotoKind, id: string, fileId: string) {
    const t = tenantOf(c);
    await this.person(t, kind, id);
    const f = await this.row(t, fileId);
    if (f.purpose !== PHOTO[kind] || f.ref_id !== id) throw notFound('File');           // a file reserved for someone else cannot be attached here
    return this.complete(c, fileId);
  }
  async removePhoto(c: JwtClaims, kind: PhotoKind, id: string) {
    const t = tenantOf(c);
    await this.person(t, kind, id);
    const table = kind === 'student' ? 'students' : 'teachers';
    const fid = (await withTenant(this.pool, t, (db) => db.query(`SELECT photo_file_id AS id FROM ${table} WHERE id=$1`, [id]))).rows[0]?.id;
    if (fid) await this.discard(t, await this.row(t, fid));
  }
}
