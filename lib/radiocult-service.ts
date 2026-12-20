import { cacheLife, cacheTag } from 'next/cache';
import { isCurrentRadioEvent } from './radio-event-time';
import { getPublicObjects } from './cosmic-public';

export interface RadioCultArtist {
  id: string;
  name: string;
  description?: string;
  slug: string;
  imageUrl?: string;
  socialLinks?: {
    instagram?: string;
    twitter?: string;
    facebook?: string;
    website?: string;
    mixcloud?: string;
    soundcloud?: string;
  };
  createdAt: string;
  updatedAt: string;
}

export interface RadioCultEvent {
  id: string;
  showId: string;
  showName: string;
  description?: string;
  slug: string;
  imageUrl?: string;
  startTime: string;
  endTime: string;
  duration: number; // in minutes
  artists: RadioCultArtist[];
  tags: string[];
  createdAt: string;
  updatedAt: string;
}

export interface RadioCultScheduleItem {
  id?: string;
  originalId?: string;
  title?: string;
  name?: string;
  slug?: string;
  showId?: string;
  description?: string;
  imageUrl?: string;
  image?: { url: string };
  startTime?: string;
  endTime?: string;
  start?: string;
  end?: string;
  duration?: number;
  artists?: RadioCultArtist[];
  tags?: string[];
  createdAt?: string;
  updatedAt?: string;
  created?: string;
  modified?: string;
  startDateUtc?: string;
  endDateUtc?: string;
}

function toEvent(item: RadioCultScheduleItem): RadioCultEvent {
  return {
    id: item.id || item.originalId || item.slug || '',
    showId: item.showId || item.originalId || '',
    showName: item.title || item.name || '',
    description: item.description || '',
    slug: item.slug || '',
    imageUrl: item.imageUrl || item.image?.url || '',
    startTime: item.startTime || item.start || item.startDateUtc || '',
    endTime: item.endTime || item.end || item.endDateUtc || '',
    duration: item.duration || 0,
    artists: item.artists || [],
    tags: item.tags || [],
    createdAt: item.createdAt || item.created || '',
    updatedAt: item.updatedAt || item.modified || '',
  };
}

async function getLiveScheduleEvents(station: string, day: number): Promise<RadioCultEvent[]> {
  'use cache: remote';
  cacheLife({ stale: 5, revalidate: 15, expire: 120 });
  cacheTag('radiocult', 'schedule');
  const key = process.env.NEXT_PUBLIC_RADIOCULT_PUBLISHABLE_KEY;
  if (!station || !key) return [];

  // Include yesterday's overnight programmes and the coming week.
  const query = new URLSearchParams({
    startDate: new Date((day - 1) * 86400000).toISOString(),
    endDate: new Date((day + 8) * 86400000).toISOString(),
    limit: '200',
  });
  const response = await fetch(
    `https://api.radiocult.fm/api/station/${station}/schedule?${query}`,
    {
      headers: { 'x-api-key': key },
      signal: AbortSignal.timeout(6000),
      cache: 'no-store',
    }
  );
  if (!response.ok) throw new Error(`RadioCult schedule failed (${response.status})`);
  const data: {
    success?: boolean;
    events?: RadioCultEvent[];
    schedules?: RadioCultScheduleItem[];
    schedule?: RadioCultScheduleItem[];
  } = await response.json();
  if (data.success === false) throw new Error('RadioCult schedule unavailable');
  let events: RadioCultEvent[];
  if (Array.isArray(data.schedules)) events = data.schedules.map(toEvent);
  else if (Array.isArray(data.events)) events = data.events;
  else if (Array.isArray(data.schedule)) events = data.schedule.map(toEvent);
  else throw new Error('Invalid RadioCult schedule response');
  return events.sort((a, b) => Date.parse(a.startTime) - Date.parse(b.startTime));
}

export async function getScheduleData() {
  const events = await getLiveScheduleEvents(
    process.env.NEXT_PUBLIC_RADIOCULT_STATION_ID || '',
    Math.floor(Date.now() / 86400000)
  );
  // Select with the request clock after the fetch, including at a handover.
  const now = Date.now();
  const currentEvent = events.find(event => isCurrentRadioEvent(event, now)) ?? null;
  const [upcomingEvent = null, ...upcomingEvents] = events.filter(
    event => Date.parse(event.startTime) > now && (!currentEvent || event.id !== currentEvent.id)
  );
  return { currentEvent, upcomingEvent, upcomingEvents };
}

function normalizeTitle(title: string) {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

// The tagged episode list owns freshness, including previously missing links.
export async function findMatchingShow(event: { showName?: string }) {
  const title = normalizeTitle(event.showName || '');
  if (!title) return null;
  try {
    const { objects } = await getPublicObjects(
      { type: 'episode' },
      { props: 'id,slug,title', depth: 0, sort: '-metadata.broadcast_date', limit: 50 }
    );
    let partial: { slug: string; title: string } | null = null;
    for (const show of objects) {
      const candidate = normalizeTitle(show.title || '');
      if (!candidate) continue;
      if (candidate === title) return show;
      if (!partial && (candidate.includes(title) || title.includes(candidate))) partial = show;
    }
    return partial;
  } catch (error) {
    console.error('Error finding matching show:', error);
    return null;
  }
}
