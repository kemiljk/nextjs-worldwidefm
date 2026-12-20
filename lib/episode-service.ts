import { getPublicObject, getPublicObjects } from './cosmic-public';
import { cosmic } from './cosmic-config';
import { EpisodeObject } from './cosmic-types';
import { withRetry } from './cosmic-retry';
import { applySearchToQuery, SEARCH_PAGE_SIZE } from './search-query';

export interface EpisodeParams {
  limit?: number;
  offset?: number;
  random?: boolean;
  searchTerm?: string;
  isNew?: boolean;
  broadcastDate?: string;
  genre?: string | string[];
  host?: string | string[] | '*';
  takeover?: string | string[] | '*';
  location?: string | string[];
  showType?: string | string[];
  upcoming?: boolean;
  sort?: string;
  exclude_ids?: string[];
  listenBackOnly?: boolean;
}

export interface EpisodeResponse {
  episodes: EpisodeObject[];
  total: number;
  hasNext: boolean;
}

const EPISODE_LINKS = ['genres', 'hosts', 'locations', 'takeovers'] as const;

/** Fields episode cards need; much lighter than full episodes. */
export const EPISODE_PROPS =
  'id,slug,title,type,created_at,metadata.image,metadata.external_image_url,metadata.broadcast_date,metadata.broadcast_time,metadata.description,metadata.subtitle,metadata.player,metadata.duration,metadata.genres,metadata.regular_hosts,metadata.locations,metadata.takeovers,metadata.featured_on_homepage';

const EPISODE_DETAIL_PROPS =
  'id,slug,title,type,status,created_at,metadata.image,metadata.external_image_url,metadata.broadcast_date,metadata.broadcast_date_old,metadata.broadcast_time,metadata.description,metadata.subtitle,metadata.body_text,metadata.player,metadata.tracklist,metadata.duration,metadata.genres,metadata.regular_hosts,metadata.locations,metadata.takeovers,metadata.featured_on_homepage';

const RELATED_EPISODE_PROPS =
  'id,slug,title,metadata.broadcast_date,metadata.image,metadata.external_image_url,metadata.genres,metadata.regular_hosts';

/**
 * Get yesterday's date string for filtering episodes (excludes future broadcasts)
 * This is computed fresh each time to ensure date accuracy
 */
function getYesterdayDateString(): string {
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  return yesterday.toISOString().slice(0, 10);
}

function getThirtyDaysAgoDateString(): string {
  const thirtyDaysAgo = new Date();
  thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
  return thirtyDaysAgo.toISOString().slice(0, 10);
}

export async function getEpisodes(params: EpisodeParams = {}): Promise<EpisodeResponse> {
  const baseLimit = params.limit || SEARCH_PAGE_SIZE;
  const offset = params.offset || 0;
  const yesterdayStr = getYesterdayDateString();

  if (params.random) {
    const query: Record<string, unknown> = {
      type: 'episode',
      status: 'published',
    };

    if (params.genre) {
      const genres = Array.isArray(params.genre) ? params.genre : [params.genre];
      const validGenres = genres.filter(Boolean);
      if (validGenres.length > 0) {
        query['metadata.genres'] = { $in: validGenres };
      }
    }

    if (params.location) {
      const locations = Array.isArray(params.location) ? params.location : [params.location];
      query['metadata.locations'] = { $in: locations };
    }

    // Exclude future broadcast dates and episodes from today (1-day delay)
    query['metadata.broadcast_date'] = { $lte: yesterdayStr };

    if (params.listenBackOnly) {
      query['metadata.player'] = { $regex: '\\S' };
    }

    const fetchLimit = Math.min(baseLimit * 5, 200);
    const { objects: episodes } = await getPublicObjects(query, {
      props: EPISODE_PROPS,
      episodeLinks: EPISODE_LINKS,
      limit: fetchLimit,
      depth: 1,
    });

    const shuffled = [...episodes].sort(() => Math.random() - 0.5);
    const randomEpisodes = shuffled.slice(0, baseLimit);

    return {
      episodes: randomEpisodes,
      total: randomEpisodes.length,
      hasNext: false,
    };
  }

  const query: Record<string, unknown> = {
    type: 'episode',
    status: 'published',
  };

  if (params.exclude_ids && params.exclude_ids.length > 0) {
    query.id = { $nin: params.exclude_ids };
  }

  // Opt-in for Latest Shows; filter before pagination to keep its slots filled.
  if (params.listenBackOnly) {
    query['metadata.player'] = { $regex: '\\S' };
  }

  if (params.genre) {
    const genres = Array.isArray(params.genre) ? params.genre : [params.genre];
    const validGenres = genres.filter(Boolean);
    if (validGenres.length > 0) {
      query['metadata.genres'] = { $in: validGenres };
    }
  }

  if (params.location) {
    const locations = Array.isArray(params.location) ? params.location : [params.location];
    query['metadata.locations'] = { $in: locations };
  }

  if (params.host) {
    if (params.host === '*') {
      query['metadata.regular_hosts'] = { $exists: true, $ne: [] };
    } else {
      const hosts = Array.isArray(params.host) ? params.host : [params.host];
      query['metadata.regular_hosts'] = { $in: hosts };
    }
  }

  if (params.takeover) {
    if (params.takeover === '*') {
      query['metadata.takeovers'] = { $exists: true, $ne: [] };
    } else {
      const takeovers = Array.isArray(params.takeover) ? params.takeover : [params.takeover];
      query['metadata.takeovers.id'] = { $in: takeovers };
    }
  }

  if (params.showType) {
    const showTypes = Array.isArray(params.showType) ? params.showType : [params.showType];
    query['metadata.type.id'] = { $in: showTypes };
  }

  if (params.searchTerm) {
    applySearchToQuery(query, String(params.searchTerm));
  }

  if (params.broadcastDate) {
    query['metadata.broadcast_date'] = params.broadcastDate;
  } else if (params.upcoming) {
    const todayStr = new Date().toISOString().slice(0, 10);
    query['metadata.broadcast_date'] = { $gt: todayStr };
  } else if (params.isNew) {
    const thirtyDaysAgoStr = getThirtyDaysAgoDateString();
    query['metadata.broadcast_date'] = {
      $gte: thirtyDaysAgoStr,
      $lte: yesterdayStr,
    };
  } else {
    query['metadata.broadcast_date'] = { $lte: yesterdayStr };
  }

  const sort =
    params.sort ||
    (params.broadcastDate
      ? 'metadata.broadcast_time'
      : params.upcoming
        ? 'metadata.broadcast_date'
        : '-metadata.broadcast_date');

  const { objects: episodes, total: totalCount } = await getPublicObjects(query, {
    props: EPISODE_PROPS,
    episodeLinks: EPISODE_LINKS,
    limit: baseLimit,
    skip: offset,
    sort,
    depth: 1,
  });
  const total = totalCount || episodes.length;
  const hasNext = episodes.length === baseLimit && offset + baseLimit < total;

  return {
    episodes,
    total,
    hasNext,
  };
}

export async function getEpisodesForShows(params: EpisodeParams = {}): Promise<{
  shows: EpisodeObject[];
  total: number;
  hasNext: boolean;
}> {
  const result = await getEpisodes(params);

  return {
    shows: result.episodes,
    total: result.total,
    hasNext: result.hasNext,
  };
}

export async function getRegularHosts(
  params: {
    limit?: number;
    offset?: number;
    genre?: string[];
    location?: string[];
    letter?: string;
  } = {}
): Promise<{
  shows: EpisodeObject[];
  total: number;
  hasNext: boolean;
}> {
  try {
    const { limit = 100, offset = 0, genre, location, letter } = params;

    const query: Record<string, unknown> = {
      type: 'regular-hosts',
      status: 'published',
    };

    if (genre && genre.length > 0) {
      query['metadata.genre.slug'] = { $in: genre };
    }

    if (location && location.length > 0) {
      query['metadata.location.slug'] = { $in: location };
    }

    if (letter) {
      query.title = { $regex: `^${letter}`, $options: 'i' };
    }

    const { objects: shows, total: totalCount } = await getPublicObjects(query, {
      props:
        'id,slug,title,type,content,metadata.image,metadata.external_image_url,metadata.description,metadata.genres,metadata.locations',
      limit,
      skip: offset,
      depth: 1,
    });
    const total = totalCount || shows.length;
    const hasNext = shows.length === limit && offset + limit < total;

    return { shows, total, hasNext };
  } catch (error) {
    console.error('Error fetching regular hosts:', error);
    return { shows: [], total: 0, hasNext: false };
  }
}

export async function getTakeovers(
  params: {
    limit?: number;
    offset?: number;
    genre?: string[];
    location?: string[];
    host?: string[];
    searchTerm?: string;
  } = {}
): Promise<{
  shows: EpisodeObject[];
  total: number;
  hasNext: boolean;
}> {
  try {
    const { limit = 100, offset = 0, genre, location, host, searchTerm } = params;

    const query: Record<string, unknown> = {
      type: 'takeovers',
      status: 'published',
    };

    if (genre && genre.length > 0) {
      query['metadata.genre.slug'] = { $in: genre };
    }

    if (location && location.length > 0) {
      query['metadata.location.slug'] = { $in: location };
    }

    if (host && host.length > 0) {
      query['metadata.regular_hosts'] = { $in: host };
    }

    applySearchToQuery(query, searchTerm);

    const { objects: shows, total: totalCount } = await getPublicObjects(query, {
      props:
        'id,slug,title,type,content,metadata.image,metadata.external_image_url,metadata.description,metadata.regular_hosts',
      limit,
      skip: offset,
      depth: 1,
    });
    const total = totalCount || shows.length;
    const hasNext = shows.length === limit && offset + limit < total;

    return { shows, total, hasNext };
  } catch (error) {
    console.error('Error fetching takeovers:', error);
    return { shows: [], total: 0, hasNext: false };
  }
}

/**
 * Normalize a slug by:
 * 1. Decoding URL encoding (handles both encoded and already-decoded slugs)
 * 2. Normalizing Unicode characters to ASCII (ã → a, é → e, etc.)
 * 3. Removing special characters and normalizing to slug format
 *
 * This handles slugs from search indexes that may be URL-encoded (%C3%A3)
 * as well as slugs that Next.js has already decoded (ã).
 */
function normalizeSlug(slug: string): string {
  try {
    let normalized = slug;

    // Try to decode URL encoding - safe to call even on non-encoded strings
    // This handles cases where the slug is still URL-encoded (%C3%A3 → ã)
    // We try multiple times in case of double encoding
    for (let i = 0; i < 3; i++) {
      if (normalized.includes('%')) {
        try {
          const decoded = decodeURIComponent(normalized);
          if (decoded !== normalized) {
            normalized = decoded;
            continue;
          }
        } catch {
          break;
        }
      } else {
        break;
      }
    }

    // Normalize Unicode characters to ASCII equivalents
    // This converts ã → a, é → e, ñ → n, etc.
    normalized = normalized
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .trim()
      .replace(/[^\w\s-]/g, '')
      .replace(/\s+/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '');

    return normalized;
  } catch (error) {
    console.error('Error normalizing slug:', error);
    return slug;
  }
}

function is404Error(error: unknown): boolean {
  if (!error || typeof error !== 'object') {
    return false;
  }

  if ('status' in error && typeof (error as { status: unknown }).status === 'number') {
    return (error as { status: number }).status === 404;
  }

  if ('message' in error && typeof (error as { message: unknown }).message === 'string') {
    const message = (error as { message: string }).message;
    return message.includes('404') || message.includes('No objects found');
  }

  return false;
}

async function fetchEpisodeBySlugFromCosmic(
  slugToFetch: string,
  options: { includeDrafts?: boolean } = {}
): Promise<EpisodeObject | null> {
  const query: Record<string, unknown> = {
    type: 'episode',
    slug: slugToFetch,
  };

  try {
    const response = await withRetry(async () => {
      let request = cosmic.objects.findOne(query).props(EPISODE_DETAIL_PROPS).depth(1);
      request = options.includeDrafts ? request.status('any') : request.status('published');
      return request;
    }, `episode:${slugToFetch}`);
    return response.object || null;
  } catch (error) {
    if (!is404Error(error)) {
      console.error('Error fetching episode by slug:', error);
    }
    return null;
  }
}

/**
 * Get episode by slug
 * Handles URL-encoded slugs and normalizes them to match stored slugs
 */
export async function getEpisodeBySlug(
  slug: string,
  options: { includeDrafts?: boolean } = {}
): Promise<EpisodeObject | null> {
  // Keep preview requests out of both public caching layers.
  if (options.includeDrafts) return fetchEpisodeBySlugFromCosmic(slug, options);
  const read = async (value: string) =>
    (
      await getPublicObject(
        { type: 'episode', slug: value },
        { props: EPISODE_DETAIL_PROPS, depth: 1, episodeLinks: EPISODE_LINKS }
      )
    ).object as EpisodeObject | null;
  const episode = await read(slug);
  if (episode) return episode;
  const normalized = normalizeSlug(slug);
  return normalized === slug ? null : read(normalized);
}

// Share one ranked candidate list across every episode in a group. Removing the
// current ID can cost one slot at most, so fetching one spare preserves the limit.
async function relatedCandidates(
  episodeId: string,
  limit: number,
  today: string,
  filter: Record<string, unknown> = {}
): Promise<EpisodeObject[]> {
  const { objects } = await getPublicObjects(
    { type: 'episode', 'metadata.broadcast_date': { $lte: today }, ...filter },
    {
      props: RELATED_EPISODE_PROPS,
      limit: limit + 1,
      sort: '-metadata.broadcast_date',
      depth: 1,
      episodeLinks: ['hosts', 'genres', 'takeovers'],
    }
  );
  return objects.filter((episode: EpisodeObject) => episode.id !== episodeId).slice(0, limit);
}

/**
 * Get related episodes based on shared genres, hosts, and takeovers
 * Prioritizes episodes with the same takeovers, then same hosts, then by genres, then falls back to recent episodes
 */
export type RelatedMatchType = 'takeover' | 'host' | 'genre' | 'recent';

export interface RelatedEpisodesResult {
  episodes: EpisodeObject[];
  matchType: RelatedMatchType;
  genreId?: string;
}

export async function getRelatedEpisodes(
  episodeId: string,
  limit: number = 5,
  hostIds?: string[],
  genreIds?: string[],
  takeoverIds?: string[]
): Promise<RelatedEpisodesResult> {
  try {
    const todayStr = new Date().toISOString().slice(0, 10);
    // Keep each section internally consistent: a short list of matching shows is
    // more useful than filling it with unrelated episodes under the same heading.
    if (takeoverIds?.length) {
      try {
        const episodes = await relatedCandidates(episodeId, limit, todayStr, {
          'metadata.takeovers.id': { $in: takeoverIds },
        });
        if (episodes.length) return { episodes, matchType: 'takeover' };
      } catch (error) {
        console.warn('Error fetching episodes by takeover:', error);
      }
    }

    if (hostIds?.length) {
      try {
        const episodes = await relatedCandidates(episodeId, limit, todayStr, {
          'metadata.regular_hosts': { $in: hostIds },
        });
        if (episodes.length) return { episodes, matchType: 'host' };
      } catch (error) {
        console.warn('Error fetching episodes by host:', error);
      }
    }

    for (const genreId of new Set(genreIds)) {
      try {
        const episodes = await relatedCandidates(episodeId, limit, todayStr, {
          'metadata.genres': { $in: [genreId] },
        });
        if (episodes.length) return { episodes, matchType: 'genre', genreId };
      } catch (error) {
        console.warn('Error fetching episodes by genre:', error);
      }
    }

    const episodes = await relatedCandidates(episodeId, limit, todayStr);
    return { episodes, matchType: 'recent' };
  } catch (error) {
    console.error('Error in getRelatedEpisodes:', error);
    return { episodes: [], matchType: 'recent' };
  }
}
