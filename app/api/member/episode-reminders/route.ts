import { NextResponse } from 'next/server';
import { getCurrentMemberData } from '@/cosmic/blocks/user-management/actions';
import { getPublicObjects } from '@/lib/cosmic-public';
import { episodeStartTime, parseEpisodeReminderIds } from '@/lib/episode-reminders';

export async function GET() {
  const data = await getCurrentMemberData();
  if (!data) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const ids = parseEpisodeReminderIds(data.metadata?.episode_reminders);
  if (!ids.length) return NextResponse.json({ userId: data.id, reminders: [] });

  try {
    const response = await getPublicObjects(
      { type: 'episode', id: { $in: ids } },
      {
        props:
          'id,slug,title,metadata.broadcast_date,metadata.broadcast_date_old,metadata.broadcast_time',
        depth: 0,
        limit: 100,
      }
    );
    const reminders = (response.objects || []).flatMap(
      (episode: {
        id: string;
        slug: string;
        title: string;
        metadata?: {
          broadcast_date?: string | null;
          broadcast_date_old?: string | null;
          broadcast_time?: string | null;
        };
      }) => {
        const start = episodeStartTime(episode.metadata || {});
        return start && start.getTime() > Date.now()
          ? [
              {
                id: episode.id,
                slug: episode.slug,
                title: episode.title,
                startsAt: start.toISOString(),
              },
            ]
          : [];
      }
    );
    return NextResponse.json(
      { userId: data.id, reminders },
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
  } catch (error) {
    if ((error as { status?: number })?.status === 404) {
      return NextResponse.json({ userId: data.id, reminders: [] });
    }
    console.error('Unable to load show reminders:', error);
    return NextResponse.json({ error: 'Unable to load reminders' }, { status: 503 });
  }
}
