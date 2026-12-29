/**
 * Path prefixes that host App Router pages or Route Handlers.
 * Used by proxy.ts to short-circuit mutating requests to unknown URLs
 * before Next tries to decode a Server Action body on /_not-found.
 *
 * Route groups like (auth) are omitted — they are not part of the URL.
 */
const KNOWN_APP_PATH_PREFIXES = [
  '/about',
  '/add-show',
  '/api',
  '/contact',
  '/dashboard',
  '/discoveries',
  '/editorial',
  '/episode',
  '/forgot-password',
  '/genre',
  '/hosts',
  '/login',
  '/membership',
  '/privacy-policy',
  '/reset-password',
  '/schedule',
  '/shows',
  '/signup',
  '/staff',
  '/takeovers',
  '/terms-and-conditions',
  '/update-tracklist',
  '/upload-master',
  '/verify',
  '/videos',
] as const;

/** True when pathname is `/` or under a known app page / API prefix. */
export function isKnownAppPath(pathname: string): boolean {
  if (pathname === '/') return true;

  for (const prefix of KNOWN_APP_PATH_PREFIXES) {
    if (pathname === prefix || pathname.startsWith(`${prefix}/`)) {
      return true;
    }
  }

  return false;
}

/** GET/HEAD/OPTIONS never trigger Server Action body decoding. */
export function isSafeHttpMethod(method: string): boolean {
  return method === 'GET' || method === 'HEAD' || method === 'OPTIONS';
}
