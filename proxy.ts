import { NextResponse, type NextRequest } from 'next/server';
import { isKnownAppPath, isSafeHttpMethod } from '@/lib/known-app-paths';

/**
 * Next.js 16.5 still JSON.parses Server Action bodies for POSTs that fall
 * through to /_not-found. Scanners hit legacy WordPress URLs (/show/...,
 * /collection/..., bare slugs) with Next-Action + empty/truncated bodies and
 * produce SyntaxError: Unexpected end of JSON input (digest 41810864).
 *
 * Returning 404 here stops that decode path for URLs the app does not serve.
 * Known issue: https://github.com/vercel/next.js/issues/86945
 */
export function proxy(request: NextRequest) {
  if (isSafeHttpMethod(request.method)) {
    return NextResponse.next();
  }

  if (!isKnownAppPath(request.nextUrl.pathname)) {
    return new NextResponse(null, { status: 404 });
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    /*
     * Skip Next internals and any path with a file extension (static assets).
     */
    '/((?!_next/static|_next/image|favicon.ico|.*\\..*).*)',
  ],
};
