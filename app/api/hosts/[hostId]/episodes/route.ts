import { toShowCardData } from '@/lib/show-card-data';
import { NextRequest, NextResponse } from 'next/server';
import { getHostArchive, transformShowToViewData } from '@/lib/cosmic-service';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ hostId: string }> }
) {
  try {
    const { hostId } = await params;
    const searchParams = request.nextUrl.searchParams;
    const offset = parseInt(searchParams.get('offset') || '0');
    const limit = parseInt(searchParams.get('limit') || '20');

    const cards = searchParams.get('view') === 'card';
    const response = await getHostArchive(hostId, limit, offset, cards ? 'card' : 'api');
    const transformedShows = cards
      ? response.objects.map(toShowCardData)
      : response.objects.map(transformShowToViewData);

    const hasNext = transformedShows.length === limit && offset + limit < (response.total || 0);

    return NextResponse.json({
      shows: transformedShows,
      hasNext,
      total: response.total || 0,
    });
  } catch (error) {
    console.error('Error fetching host episodes:', error);
    return NextResponse.json({ error: 'Failed to fetch episodes' }, { status: 500 });
  }
}
