const accountTypes = new Set(['users', 'members', 'member-sessions']);
export function isAccountType(type: string) {
  return accountTypes.has(type);
}

/** Public content only. Account, member and preview reads must never enter this cache. */
export const CONTENT_TAGS: Record<string, string[]> = {
  episode: ['episodes', 'latest', 'shows', 'schedule', 'homepage'],
  schedule: ['schedule'],
  homepage: ['homepage', 'hero'],
  sections: ['homepage'],
  'coloured-sections': ['homepage'],
  posts: ['posts', 'editorial', 'homepage'],
  'editorial-homepage': ['editorial', 'homepage'],
  'editorial-page-config': ['editorial'],
  videos: ['videos', 'homepage'],
  'videos-page-config': ['videos'],
  'video-categories': ['videos', 'categories'],
  'regular-hosts': ['hosts'],
  takeovers: ['takeovers'],
  genres: ['genres'],
  series: ['series'],
  'featured-shows': ['featured-shows'],
  'add-show-form': ['add-show-form'],
  locations: ['locations'],
  categories: ['categories', 'editorial'],
  navigation: ['navigation'],
  'social-links': ['navigation', 'social-links'],
  about: ['about'],
  privacy: ['privacy'],
  terms: ['terms'],
  'contact-information': ['contact-information'],
  membership: ['membership'],
  memberships: ['membership'],
};

export const ALL_CONTENT_TAGS = [
  ...new Set(['public-content', 'content-relationships', ...Object.values(CONTENT_TAGS).flat()]),
];

export function contentTags(type: string, slug?: string): string[] {
  return [
    ...new Set([
      'public-content',
      ...(CONTENT_TAGS[type] || [type]),
      ...(slug ? [`${type}-${slug}`] : []),
    ]),
  ];
}

export type ContentLinkTag = 'hosts' | 'genres' | 'locations' | 'takeovers' | 'categories';

// A slug selects one episode. Its ID still matches after a rename, and its
// requested slug still matches after an empty result becomes a publication.
export function episodeReadTags(
  links: readonly ContentLinkTag[],
  slug?: string,
  objectId?: string
) {
  const tags = ['public-content', 'episodes', ...links];
  if (slug && slug.length <= 150) {
    tags.push(`episode-${slug}`);
    if (objectId) tags.push(`cosmic-id:${objectId}`);
  } else {
    tags.push('latest', 'shows');
  }
  return tags;
}

export function changedContentTags(type: string, slug?: string, id?: string): string[] {
  if (isAccountType(type)) return [];
  const tags = contentTags(type, slug).filter(tag => tag !== 'public-content');
  // Lists can change membership or order on any edit. Only narrow detail
  // invalidation when both the new slug and the stable ID are known.
  if (type === 'episode' && slug && slug.length <= 150 && id && id.length <= 100) {
    return [...tags.filter(tag => tag !== 'episodes'), `cosmic-id:${id}`, 'content-relationships'];
  }
  return [...tags, 'content-relationships'];
}

// A webhook expires published changes immediately. Timers are a fallback for
// missed events. The live player selects the current slot on every request.
export function contentLifetime(type: string, archived = false) {
  if (type === 'schedule') return { stale: 30, revalidate: 900, expire: 3600 };
  if (type === 'episode' && !archived) return { stale: 30, revalidate: 3600, expire: 7200 };
  if (Object.hasOwn(CONTENT_TAGS, type)) {
    return { stale: 60, revalidate: 86400, expire: 172800 };
  }
  return { stale: 60, revalidate: 300, expire: 3600 };
}

// Keep new episodes and missing audio on the short fallback while uploads
// settle. Determine age on a fill without putting the clock into the key.
type EpisodeAgeFields = { broadcast_date?: unknown; player?: unknown };
export function isArchivedEpisode(metadata: EpisodeAgeFields | undefined, now: number) {
  const date = metadata?.broadcast_date;
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const start = Date.parse(date);
  return (
    typeof metadata?.player === 'string' &&
    !!metadata.player.trim() &&
    start <= now - 7 * 86400000 &&
    new Date(start).toISOString().slice(0, 10) === date
  );
}

// A daily list must have its own rolling date key. Related cards carry no
// playback state. Other lists need every row to be old and playable.
export function isDailyEpisodeList(
  dateFilter: { $lte?: unknown } | undefined,
  rows: { metadata?: EpisodeAgeFields }[],
  relatedCards: boolean,
  now: number
) {
  return (
    typeof dateFilter?.$lte === 'string' &&
    rows.length > 0 &&
    (relatedCards || rows.every(row => isArchivedEpisode(row.metadata, now)))
  );
}
