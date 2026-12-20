import { cacheLife, cacheTag } from 'next/cache';
import { SCHEDULE_PROPS } from './episode-fields';
import { episodeIndex } from './episode-references';
import { getPublicObjects } from '@/lib/cosmic-public';
import { resolveEpisodeImage } from './episode-image';
import { type GenreObject, type HostObject } from './cosmic-config';
import type { EpisodeObject } from './cosmic-types';
import {
  getRollingUkWeek,
  parseDurationToMinutes,
  parseLondonDateTime,
  type UkWeekday,
  UK_WEEK_DAYS,
} from './date-utils';
import type { ScheduleShow, ScheduleDayMap } from './types/schedule';
import {
  DEFAULT_PLACEHOLDER_MINUTES,
  getScheduleEventId,
  mergeScheduleItems,
} from './schedule-days';

const PLACEHOLDER_IMAGE = '/image-placeholder.png';
const RERUN_SCHEDULE_ID = '69217f64b183692bb397e481';
export type { ScheduleShow };

export interface CurrentScheduleShow {
  name: string;
  url: string;
  slug: string | null;
  endsAt?: string;
}

export interface WeeklyScheduleResult {
  scheduleItems: ScheduleShow[];
  dayDates: ScheduleDayMap;
  /** Weekdays in display order, starting today. */
  dayOrder: UkWeekday[];
  isActive: boolean;
  error?: string;
}

export function parseDurationToSeconds(duration: string | null | undefined): number {
  return parseDurationToMinutes(duration) * 60;
}

function isEpisodeObject(value: unknown): value is EpisodeObject {
  return Boolean(
    value &&
    typeof value === 'object' &&
    'type' in value &&
    (value as { type?: string }).type === 'episode' &&
    'metadata' in value
  );
}

type Reference =
  { episode: EpisodeObject } | { id: string; fallback?: string } | { slug: string } | null;

function episodeReference(value: unknown): Reference {
  if (!value) return null;
  if (typeof value === 'string') return { id: value, fallback: value };
  if (isEpisodeObject(value)) return { episode: value };
  if (typeof value !== 'object') return null;
  const entry = value as {
    episode?: unknown;
    metadata?: { episode_link?: unknown };
    episode_link?: unknown;
    id?: string;
    slug?: string;
  };
  const link = entry.episode || entry.metadata?.episode_link || entry.episode_link;
  if (link) return episodeReference(link);
  if (entry.id) return { id: entry.id };
  return entry.slug ? { slug: entry.slug } : null;
}

async function resolveScheduleEntries(entries: { entry: unknown }[]) {
  const refs = entries.map(({ entry }) => episodeReference(entry));
  const ids = await episodeIndex(
    'id',
    refs.flatMap(ref => (ref && 'id' in ref ? [ref.id] : [])),
    2
  );
  const unresolved = refs.map(ref => {
    if (!ref) return null;
    if ('episode' in ref) return ref.episode;
    if ('slug' in ref) return ref.slug;
    return ids.get(ref.id) ?? ref.fallback ?? null;
  });
  const slugs = await episodeIndex(
    'slug',
    unresolved.filter(value => typeof value === 'string'),
    2
  );
  return unresolved.map(value => (typeof value === 'string' ? (slugs.get(value) ?? null) : value));
}

function buildScheduleShow(params: {
  episode: EpisodeObject | null;
  fallbackTitle: string;
  showDay: UkWeekday;
  date: string;
  time: string;
  isManual: boolean;
  isReplay?: boolean;
  isPlaceholder?: boolean;
  overrideDuration?: string;
  urlOverride?: string;
}): ScheduleShow {
  const {
    episode,
    fallbackTitle,
    showDay,
    date,
    time,
    isManual,
    isReplay,
    isPlaceholder,
    overrideDuration,
    urlOverride,
  } = params;

  const title = fallbackTitle || episode?.title || 'Untitled';
  const slug = episode?.slug;
  const imageUrl = resolveEpisodeImage(episode?.metadata) || PLACEHOLDER_IMAGE;

  const url =
    urlOverride ||
    (slug ? `/episode/${slug}` : episode?.metadata?.player || episode?.metadata?.source || '');

  const genres = (episode?.metadata?.genres || []) as GenreObject[];
  const hosts = (episode?.metadata?.regular_hosts || []) as HostObject[];

  const durationSource = overrideDuration || episode?.metadata?.duration || null;

  return {
    show_key: slug || `schedule-${title}-${date}-${time}`,
    event_id: getScheduleEventId(episode?.id, date, time, title),
    show_time: time || '00:00',
    show_day: showDay,
    date,
    name: title,
    url: url || '',
    picture: imageUrl || PLACEHOLDER_IMAGE,
    created_time: episode?.created_at || new Date().toISOString(),
    modified_time: episode?.modified_at,
    tags: genres.map(genre => genre.title).filter(Boolean),
    hosts: hosts.map(host => host.title).filter(Boolean),
    duration:
      parseDurationToMinutes(durationSource) || (isPlaceholder ? DEFAULT_PLACEHOLDER_MINUTES : 0),
    isManual,
    isReplay,
    ...(isPlaceholder ? { isPlaceholder } : {}),
  };
}

async function fetchAllSchedules(): Promise<{ metadata: Record<string, unknown>; id: string }[]> {
  try {
    const schedules: { id: string; metadata: Record<string, unknown> }[] = [];
    const limit = 100;
    for (let skip = 0; ; skip += limit) {
      const response = await getPublicObjects(
        { type: 'schedule' },
        { props: 'id,metadata', depth: 3, limit, skip, sort: 'created_at' }
      );
      schedules.push(...response.objects);
      if (response.objects.length < limit || schedules.length >= response.total) break;
    }
    return schedules;
  } catch (error) {
    console.warn('[Schedule] Failed to fetch schedule metadata', error);
    throw error;
  }
}

async function fetchManualOverrides(dayDates: Partial<ScheduleDayMap>): Promise<ScheduleShow[]> {
  try {
    const schedules = await fetchAllSchedules();
    if (schedules.length === 0) {
      return [];
    }

    const overrides: ScheduleShow[] = [];
    const pendingEntries: Array<{
      entry: Record<string, unknown>;
      day: UkWeekday;
      date: string;
      isReplay: boolean;
    }> = [];

    for (const { metadata, id } of schedules) {
      const isReplay = id === RERUN_SCHEDULE_ID;

      for (const day of UK_WEEK_DAYS) {
        const dayKey = day.toLowerCase();
        const scheduleBlock = metadata[dayKey];
        const showEntries: unknown[] | undefined = Array.isArray(scheduleBlock)
          ? scheduleBlock
          : (scheduleBlock as { show?: unknown[] })?.show;

        if (!Array.isArray(showEntries) || !dayDates[day]) {
          continue;
        }

        for (const entry of showEntries) {
          pendingEntries.push({
            entry: entry as Record<string, unknown>,
            day,
            date: dayDates[day]!,
            isReplay,
          });
        }
      }
    }

    const resolvedEpisodes = await resolveScheduleEntries(pendingEntries);

    for (let index = 0; index < pendingEntries.length; index++) {
      const { entry, day, date, isReplay } = pendingEntries[index]!;
      const episode = resolvedEpisodes[index];
      const typedEntry = entry;
      const overrideTime =
        typedEntry?.broadcast_time_override ||
        typedEntry?.override_broadcast_time ||
        (typedEntry?.metadata as Record<string, unknown>)?.override_broadcast_time ||
        episode?.metadata?.broadcast_time ||
        '00:00';

      const overrideDuration =
        typedEntry?.override_duration ||
        (typedEntry?.metadata as Record<string, unknown>)?.override_duration ||
        undefined;

      // A plain-text title stands in for a show that hasn't been submitted yet.
      // Once an episode is linked, or published for the same slot, it wins.
      const placeholderTitle =
        typeof typedEntry?.placeholder_title === 'string'
          ? typedEntry.placeholder_title.trim()
          : '';
      const isPlaceholder = !episode && placeholderTitle.length > 0;

      overrides.push(
        buildScheduleShow({
          episode,
          fallbackTitle: (typedEntry?.title ||
            typedEntry?.name ||
            episode?.title ||
            placeholderTitle ||
            'Untitled') as string,
          showDay: day,
          date,
          time: overrideTime as string,
          isManual: true,
          isReplay,
          isPlaceholder,
          overrideDuration: overrideDuration as string | undefined,
          urlOverride: typedEntry?.url as string | undefined,
        })
      );
    }

    return overrides;
  } catch (error) {
    console.warn('[Schedule] Failed to fetch manual overrides', error);
    throw error;
  }
}

async function fetchEpisodesForWeek(dates: string[]): Promise<EpisodeObject[]> {
  const episodes: EpisodeObject[] = [];
  const limit = 100;
  for (let skip = 0; ; skip += limit) {
    const response = await getPublicObjects(
      {
        type: 'episode',
        'metadata.broadcast_date': { $in: dates },
      },
      {
        props: SCHEDULE_PROPS,
        relationshipTags: ['genres', 'hosts'],
        depth: 1,
        limit,
        skip,
        sort: 'metadata.broadcast_date,metadata.broadcast_time',
      }
    );
    episodes.push(...response.objects);
    if (response.objects.length < limit || episodes.length >= response.total) break;
  }
  return episodes;
}

async function fetchAutomaticEpisodes(
  dayDates: ScheduleDayMap,
  targetDates: string[]
): Promise<ScheduleShow[]> {
  try {
    const weekdays = new Map(UK_WEEK_DAYS.map(day => [dayDates[day], day]));
    const allEpisodes = await fetchEpisodesForWeek(targetDates);

    if (allEpisodes.length === 0) {
      return [];
    }

    return allEpisodes
      .map(episode => {
        const broadcastDate = episode.metadata?.broadcast_date;
        if (!broadcastDate) {
          return null;
        }

        const showDay = weekdays.get(broadcastDate);
        if (!showDay) return null;

        return buildScheduleShow({
          episode,
          fallbackTitle: episode.title,
          showDay,
          date: broadcastDate,
          time: episode.metadata?.broadcast_time || '00:00',
          isManual: false,
        });
      })
      .filter((item): item is ScheduleShow => Boolean(item));
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : String(error);
    console.error('[Schedule] Failed to fetch automatic episodes', {
      error: errorMessage,
      targetDates,
    });
    throw error;
  }
}

export function sortScheduleItems(items: ScheduleShow[]): ScheduleShow[] {
  // Order by calendar date, not weekday: the window starts today and wraps the week.
  return [...items].sort((a, b) => {
    if (a.date !== b.date) return a.date < b.date ? -1 : 1;

    const [aHours, aMinutes] = a.show_time.split(':').map(Number);
    const [bHours, bMinutes] = b.show_time.split(':').map(Number);

    return aHours * 60 + aMinutes - (bHours * 60 + bMinutes);
  });
}

type Week = ReturnType<typeof getRollingUkWeek>;

async function readSchedule({ startOfWeek, dayDates, orderedDays }: Week, live: boolean) {
  // startOfWeek is London wall midnight represented as UTC. The final
  // weekday is also yesterday's weekday, so reuse its weekly template.
  const yesterday = new Date(startOfWeek.getTime() - 86400000).toISOString().slice(0, 10);
  const dates = [yesterday, ...Object.values(dayDates)];
  const window = live ? { ...dayDates, [orderedDays[6]]: yesterday } : dayDates;
  // Both windows request the same eight dates so they share each Cosmic page.
  const [manual, automatic] = await Promise.all([
    fetchManualOverrides(window),
    fetchAutomaticEpisodes(window, dates),
  ]);
  return sortScheduleItems(mergeScheduleItems(manual, automatic));
}

export async function getWeeklySchedule(): Promise<WeeklyScheduleResult> {
  const week = getRollingUkWeek();
  const { dayDates, orderedDays } = week;
  try {
    const scheduleItems = await readSchedule(week, false);

    return {
      scheduleItems,
      dayDates,
      dayOrder: orderedDays,
      isActive: scheduleItems.length > 0,
    };
  } catch (error) {
    console.error('[Schedule] Unexpected error generating schedule', error);
    return {
      scheduleItems: [],
      dayDates,
      dayOrder: orderedDays,
      isActive: false,
      error: error instanceof Error ? error.message : 'Failed to generate schedule.',
    };
  }
}

function extractEpisodeSlugFromUrl(url: string): string | null {
  if (!url.startsWith('/episode/')) {
    return null;
  }
  const slug = url.slice('/episode/'.length).split('?')[0]?.split('#')[0];
  return slug || null;
}

// Only cache the timetable. A listener arriving at the exact end of a show
// must see its successor even when every source row is still warm.
async function liveSlots(week: Week) {
  'use cache';
  cacheLife({ stale: 30, revalidate: 60, expire: 120 });
  cacheTag('public-content', 'content-relationships', 'schedule', 'episodes', 'hosts', 'genres');
  const items = await readSchedule(week, true);
  const today = week.dayDates[week.orderedDays[0]];
  return compileScheduleSlots(items.filter(item => item.date <= today));
}

export function compileScheduleSlots(items: ScheduleShow[]) {
  return items.flatMap(({ date, show_time, duration, name, url }) => {
    const start = parseLondonDateTime(date, show_time);
    if (!start || !(duration > 0)) return [];
    const startMs = start.getTime();
    return [{ startMs, endMs: startMs + duration * 60000, name, url }];
  });
}

export async function getCurrentScheduleShow(): Promise<CurrentScheduleShow | null> {
  const slots = await liveSlots(getRollingUkWeek());
  return selectCurrentScheduleShow(slots, Date.now());
}

export function selectCurrentScheduleShow(
  slots: ReturnType<typeof compileScheduleSlots>,
  now: number
): CurrentScheduleShow | null {
  const slot = slots.find(({ startMs, endMs }) => now >= startMs && now < endMs);
  if (!slot) return null;
  return {
    name: slot.name,
    url: slot.url || '/schedule',
    slug: extractEpisodeSlugFromUrl(slot.url),
    endsAt: new Date(slot.endMs).toISOString(),
  };
}
