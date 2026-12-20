import { NextRequest, NextResponse } from 'next/server';
import { getPublicObjects } from '@/lib/cosmic-public';

export async function POST(request: NextRequest) {
  try {
    const { ids } = await request.json();

    if (!ids || !Array.isArray(ids) || ids.length === 0) {
      return NextResponse.json({ episodes: [] });
    }

    if (!ids.every(id => typeof id === 'string'))
      return NextResponse.json({ error: 'Invalid episode IDs' }, { status: 400 });
    const uniqueIds = [...new Set<string>(ids)];
    const response = await getPublicObjects(
      { type: 'episode', id: { $in: uniqueIds } },
      {
        props: 'id,slug,title,type,metadata,created_at,modified_at',
        depth: 1,
        limit: Math.min(uniqueIds.length, 1000),
      }
    );
    return NextResponse.json({ episodes: response.objects || [] });
  } catch (error) {
    console.error('Error in /api/episodes/by-ids:', error);
    return NextResponse.json({ episodes: [], error: 'Failed to fetch' }, { status: 500 });
  }
}
