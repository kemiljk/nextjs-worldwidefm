import { NextResponse } from 'next/server';
import { refreshMemberSession } from '@/cosmic/blocks/user-management/actions';

/**
 * Fixed path for client session bootstrap / renewal.
 *
 * AuthProvider runs on every page, including 404s. Calling refreshMemberSession
 * as a Server Action POSTs to the current URL; on unknown or soft-404 paths
 * Next 16.5 decodes that body on /_not-found and throws
 * SyntaxError: Unexpected end of JSON input. Hitting this route keeps the
 * request on a real Route Handler regardless of the page URL.
 */
export async function GET() {
  try {
    const user = await refreshMemberSession();
    return NextResponse.json({ user }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    console.error('Error refreshing member session:', error);
    return NextResponse.json(
      { user: null, error: 'Failed to refresh session' },
      { status: 500, headers: { 'Cache-Control': 'private, no-store' } }
    );
  }
}
