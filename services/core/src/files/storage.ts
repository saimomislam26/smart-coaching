import { CloudinaryStorage } from './cloudinary';
import { S3Storage, type FileStorage, type UploadTarget } from './s3';

/** Used when no storage is configured: the app still starts; file features answer a clean 503. */
export class UnconfiguredStorage implements FileStorage {
  private fail(): never { throw new Error('no file storage configured (set CLOUDINARY_* or S3_ENDPOINT)'); }
  uploadTarget(): UploadTarget { return this.fail(); }
  viewUrl(): string { return this.fail(); }
  async head(): Promise<never> { return this.fail(); }
  async remove(): Promise<never> { return this.fail(); }
  async ensureReady(): Promise<never> { return this.fail(); }
}

/** FILE_STORAGE=cloudinary | s3 forces a choice; otherwise Cloudinary if its keys are set, else S3 if S3_ENDPOINT is set. */
export function storageFromEnv(env = process.env): { storage: FileStorage; kind: 'cloudinary' | 's3' | 'none' } {
  const want = env.FILE_STORAGE;
  if (want !== 's3') { const c = CloudinaryStorage.fromEnv(env); if (c) return { storage: c, kind: 'cloudinary' }; }
  if (want === 's3' || env.S3_ENDPOINT) return { storage: S3Storage.fromEnv(), kind: 's3' };
  return { storage: new UnconfiguredStorage(), kind: 'none' };
}
