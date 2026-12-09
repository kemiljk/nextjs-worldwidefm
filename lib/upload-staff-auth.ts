import { createHash, timingSafeEqual } from 'node:crypto';

export function authorizedUploadStaff(request: Request): boolean {
  const expected = process.env.GOOGLE_DRIVE_STAFF_SECRET || '';
  const received = request.headers.get('authorization')?.replace(/^Bearer /, '') || '';
  // Require a generated high-entropy credential, not a short password.
  if (expected.length < 43 || received.length > 512) return false;
  const digest = (value: string) => createHash('sha256').update(value).digest();
  return timingSafeEqual(digest(received), digest(expected));
}
