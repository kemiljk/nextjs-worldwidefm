import { del, get, put } from '@vercel/blob';

function options() {
  const token = process.env.SOUNDCLOUD_READ_WRITE_TOKEN;
  if (!token) throw new Error('SoundCloud private storage is not configured');
  return { access: 'private' as const, token };
}

export async function readRecord<T>(path: string) {
  const blob = await get(path, { ...options(), useCache: false });
  if (!blob) return null;
  if (blob.statusCode !== 200) throw new Error('Unexpected private storage response');
  return { value: (await new Response(blob.stream).json()) as T, etag: blob.blob.etag };
}

// Without an ETag, create only. Replacing a record always requires its version.
export async function writeRecord(path: string, value: unknown, etag?: string) {
  return put(path, JSON.stringify(value), {
    ...options(),
    addRandomSuffix: false,
    allowOverwrite: Boolean(etag),
    ifMatch: etag,
    contentType: 'application/json',
  });
}

export async function deleteRecord(path: string, etag: string) {
  await del(path, { token: options().token, ifMatch: etag });
}
