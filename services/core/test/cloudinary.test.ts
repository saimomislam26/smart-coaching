import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { CloudinaryStorage, cloudinarySignature } from '../src/files/cloudinary';
import { storageFromEnv, UnconfiguredStorage } from '../src/files/storage';
import { FakeCloudinary } from './fake-cloudinary';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
let fake: FakeCloudinary; let st: CloudinaryStorage;
beforeAll(async () => {
  fake = new FakeCloudinary('democloud', 'KEY123', 'SECRET456'); await fake.start();
  st = new CloudinaryStorage({ cloudName: 'democloud', apiKey: 'KEY123', apiSecret: 'SECRET456', folder: 'sc', apiBase: fake.base, deliveryBase: 'https://res.example.test' }, () => 1700000000);
});
afterAll(() => fake.stop());

/** The way a browser does it: multipart POST with the signed fields, then the file last. */
async function browserUpload(key: string, bytes: Buffer, type: string, tamper?: (f: Record<string, string>) => void) {
  const t = st.uploadTarget(key);
  const fields = { ...t.fields! }; tamper?.(fields);
  const fd = new FormData(); for (const [k, v] of Object.entries(fields)) fd.append(k, v);
  fd.append(t.file_field!, new Blob([bytes], { type }), 'x');
  return fetch(t.url, { method: t.method, body: fd });
}

describe('Cloudinary signature', () => {
  it("matches the worked example in Cloudinary's 'Signing requests' docs, and ignores empty values / key order", () => {
    // eager=w_400,h_300,c_pad|w_260,h_200,c_crop & public_id=sample_image & timestamp=1315060510, secret "abcd"
    expect(cloudinarySignature({ timestamp: 1315060510, public_id: 'sample_image', eager: 'w_400,h_300,c_pad|w_260,h_200,c_crop' }, 'abcd'))
      .toBe('bfd09f95f331f558cbd1320e67aa8d488770583e');
    expect(cloudinarySignature({ b: '2', a: '1', skip: '' }, 's')).toBe(cloudinarySignature({ a: '1', b: '2' }, 's'));
  });
});

describe('CloudinaryStorage against a fake Cloudinary', () => {
  it('ensureReady accepts good credentials and refuses bad ones', async () => {
    await expect(st.ensureReady()).resolves.toBeUndefined();
    const bad = new CloudinaryStorage({ cloudName: 'democloud', apiKey: 'KEY123', apiSecret: 'WRONG', apiBase: fake.base });
    await expect(bad.ensureReady()).rejects.toThrow();
  });

  it('upload target is a signed multipart POST under our folder; view URL is the public delivery URL', async () => {
    const key = 'tenant-1/logo/file-1.png';
    const t = st.uploadTarget(key);
    expect(t.method).toBe('POST'); expect(t.url).toBe(`${fake.base}/v1_1/democloud/image/upload`);
    expect(t.fields).toMatchObject({ public_id: 'sc/tenant-1/logo/file-1', allowed_formats: 'jpg,png,webp', api_key: 'KEY123', timestamp: '1700000000' });
    expect(t.fields!.signature).toMatch(/^[0-9a-f]{40}$/); expect(JSON.stringify(t)).not.toContain('SECRET456');
    expect(st.viewUrl(key)).toBe('https://res.example.test/democloud/image/upload/sc/tenant-1/logo/file-1.png');
  });

  it('full cycle: browser upload → head shows the real size/type → remove', async () => {
    const key = 'tenant-1/logo/file-2.png';
    expect(await st.head(key)).toBeNull();
    const up = await browserUpload(key, PNG, 'image/png');
    expect(up.status).toBe(200);
    expect(await st.head(key)).toEqual({ size: PNG.length, contentType: 'image/png' });
    await st.remove(key);
    expect(await st.head(key)).toBeNull();
  });

  it('a tampered or foreign signature is refused by Cloudinary (so nobody can upload to someone else\'s path)', async () => {
    const key = 'tenant-1/logo/file-3.png';
    expect((await browserUpload(key, PNG, 'image/png', (f) => { f.public_id = 'sc/tenant-2/logo/steal'; })).status).toBe(401);
    expect((await browserUpload(key, PNG, 'image/png', (f) => { f.signature = 'f'.repeat(40); })).status).toBe(401);
    expect((await browserUpload(key, PNG, 'image/png', (f) => { f.allowed_formats = 'pdf,exe'; })).status).toBe(401);
    expect(await st.head(key)).toBeNull();
  });

  it('the upload URL handed to the browser can differ from the one the server uses', () => {
    const split = new CloudinaryStorage({ cloudName: 'democloud', apiKey: 'K', apiSecret: 'S', apiBase: 'http://internal:9000', browserApiBase: 'https://public.example.test' });
    expect(split.uploadTarget('t/logo/a.png').url).toBe('https://public.example.test/v1_1/democloud/image/upload');
  });

  it('only png/jpg/webp are accepted', async () => {
    expect((await browserUpload('t/logo/x.png', Buffer.from('MZ'), 'application/octet-stream')).status).toBe(400);
  });
});

describe('storage selection from the environment', () => {
  it('Cloudinary when its keys are set; S3 when only S3 is; otherwise an "unconfigured" storage that fails cleanly', async () => {
    expect(storageFromEnv({ CLOUDINARY_CLOUD_NAME: 'c', CLOUDINARY_API_KEY: 'k', CLOUDINARY_API_SECRET: 's' } as any).kind).toBe('cloudinary');
    expect(storageFromEnv({ S3_ENDPOINT: 'http://x' } as any).kind).toBe('s3');
    expect(storageFromEnv({ CLOUDINARY_CLOUD_NAME: 'c', CLOUDINARY_API_KEY: 'k', CLOUDINARY_API_SECRET: 's', FILE_STORAGE: 's3', S3_ENDPOINT: 'http://x' } as any).kind).toBe('s3');
    const none = storageFromEnv({} as any);
    expect(none.kind).toBe('none'); expect(none.storage).toBeInstanceOf(UnconfiguredStorage);
    await expect(none.storage.ensureReady()).rejects.toThrow(/no file storage configured/);
  });
});
