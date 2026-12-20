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

/** Every expanded relationship can change independently of the parent object. */
export function changedContentTags(type: string, slug?: string): string[] {
  // Private account events cannot affect published programmes or their links.
  if (isAccountType(type)) return [];
  return [
    ...contentTags(type, slug).filter(tag => tag !== 'public-content'),
    'content-relationships',
  ];
}

// A webhook expires published changes immediately. Timers are a fallback for
// missed events. The live player selects the current slot on every request.
export function contentLifetime(type: string) {
  if (type === 'schedule') return { stale: 30, revalidate: 900, expire: 3600 };
  if (type === 'episode') return { stale: 30, revalidate: 3600, expire: 7200 };
  if (Object.hasOwn(CONTENT_TAGS, type)) {
    return { stale: 60, revalidate: 86400, expire: 172800 };
  }
  return { stale: 60, revalidate: 300, expire: 3600 };
}
