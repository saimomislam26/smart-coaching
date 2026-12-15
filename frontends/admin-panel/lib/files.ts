import { ApiError, apiFetch } from './auth-client';

export const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp'];
export const MAX_BYTES = { logo: 2 * 1024 * 1024, banner: 5 * 1024 * 1024 } as const;
export type Purpose = keyof typeof MAX_BYTES;
export interface UploadedFile { id: string; url: string; purpose: Purpose }

/**
 * Logo / banner upload in 3 steps (the file goes straight to storage, never through the API):
 *  1. ask the API for a short-lived signed upload   2. send the bytes to storage (Cloudinary POST or S3 PUT)   3. tell the API we are done.
 * Throws ApiError with code FILE_TYPE / FILE_TOO_LARGE (checked here first, so the user gets instant feedback) or the server's code.
 */
export async function uploadImage(file: File, purpose: Purpose): Promise<UploadedFile> {
  if (!IMAGE_TYPES.includes(file.type)) throw new ApiError('FILE_TYPE', 422, 'Unsupported type');
  if (file.size > MAX_BYTES[purpose]) throw new ApiError('FILE_TOO_LARGE', 422, 'Too large');
  const req = await apiFetch<{ file_id: string; upload: { method: 'PUT' | 'POST'; url: string; headers?: Record<string, string>; fields?: Record<string, string>; file_field?: string } }>('/files/uploads', {
    method: 'POST', body: { purpose, content_type: file.type, size_bytes: file.size },
  });
  await sendToStorage(req.upload, file);
  const done = await apiFetch<{ id: string; url: string }>(`/files/${req.file_id}/complete`, { method: 'POST' });
  return { id: done.id, url: done.url, purpose };
}

async function sendToStorage(u: { method: 'PUT' | 'POST'; url: string; headers?: Record<string, string>; fields?: Record<string, string>; file_field?: string }, file: File): Promise<void> {
  // Storage decides how the bytes are sent: Cloudinary = signed multipart POST (fields first, the file last); S3-style = PUT with headers.
  let put: Response;
  try {
    if (u.method === 'POST') {
      const form = new FormData();
      for (const [k, v] of Object.entries(u.fields ?? {})) form.append(k, v);
      form.append(u.file_field ?? 'file', file);
      put = await fetch(u.url, { method: 'POST', body: form });
    } else {
      put = await fetch(u.url, { method: 'PUT', headers: u.headers, body: file });
    }
  } catch { throw new ApiError('STORAGE_UNREACHABLE', 0, 'Could not reach file storage'); }
  if (!put.ok) throw new ApiError('UPLOAD_FAILED', put.status, 'Upload failed');
}

export const PHOTO_MAX_BYTES = 2 * 1024 * 1024;
/** Student / teacher photo: same 3 steps, through the person's own endpoints. Returns the (short-lived) view link. */
export async function uploadPhoto(file: File, kind: 'students' | 'teachers', id: string): Promise<string> {
  if (!IMAGE_TYPES.includes(file.type)) throw new ApiError('FILE_TYPE', 422, 'Unsupported type');
  if (file.size > PHOTO_MAX_BYTES) throw new ApiError('FILE_TOO_LARGE', 422, 'Too large');
  const req = await apiFetch<{ file_id: string; upload: Parameters<typeof sendToStorage>[0] }>(`/${kind}/${id}/photo`, { method: 'POST', body: { content_type: file.type, size_bytes: file.size } });
  await sendToStorage(req.upload, file);
  return (await apiFetch<{ photo_url: string }>(`/${kind}/${id}/photo/complete`, { method: 'POST', body: { file_id: req.file_id } })).photo_url;
}
