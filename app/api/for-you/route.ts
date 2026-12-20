import { connection, NextRequest, NextResponse } from 'next/server';
import { getEpisodesForShows } from '@/lib/episode-service';

export async function GET(request: NextRequest) {
  await connection();
  try {
    const searchParams = request.nextUrl.searchParams;
    const limit = Number(searchParams.get('limit') || 12);
    if (!Number.isSafeInteger(limit) || limit < 1) {
      return NextResponse.json({ error: 'Invalid recommendation limit' }, { status: 400 });
    }
    const projection = searchParams.get('view') === 'card' ? 'card' : 'api';
    const genres = searchParams.get('genres')?.split(',').filter(Boolean) ?? [];
    const hosts = searchParams.get('hosts')?.split(',').filter(Boolean) ?? [];

    // The first n distinct rows of either ranked list already outrank its
    // (n+1)th row after union. Five-card sections reuse the dashboard's ten.
    const pageSize = Math.max(limit, 10);
    async function load(filter: { genre: string[] } | { host: string[] }) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const page = await Promise.race([
          getEpisodesForShows({ ...filter, limit: pageSize }, projection),
          new Promise<never>((_, reject) => {
            timer = setTimeout(() => reject(new Error('timeout')), 8000);
          }),
        ]);
        return page.shows;
      } finally {
        clearTimeout(timer);
      }
    }

    const results = await Promise.allSettled([
      genres.length ? load({ genre: genres }) : [],
      hosts.length ? load({ host: hosts }) : [],
    ]);
    const episodes = results.flatMap(result => (result.status === 'fulfilled' ? result.value : []));

    const uniqueMap = new Map<string, (typeof episodes)[number]>();
    for (const ep of episodes) {
      const key = ep.id || ep.slug;
      if (!uniqueMap.has(key)) {
        uniqueMap.set(key, ep);
      }
    }

    const sorted = Array.from(uniqueMap.values())
      .sort((a, b) => {
        const dateA = new Date(a.metadata?.broadcast_date || a.created_at || 0);
        const dateB = new Date(b.metadata?.broadcast_date || b.created_at || 0);
        return dateB.getTime() - dateA.getTime();
      })
      .slice(0, limit);

    return NextResponse.json({ episodes: sorted });
  } catch (error) {
    console.error('Error in /api/for-you:', error);
    return NextResponse.json({ episodes: [], error: 'Failed to fetch' }, { status: 500 });
  }
}
