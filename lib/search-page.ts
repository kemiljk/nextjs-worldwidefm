import { z } from 'zod';
import { getPublicObjects } from './cosmic-public';
import { hostDirectory } from './host-directory';
import {
  applySearchToQuery,
  buildSearchRegex,
  SEARCH_INITIAL_SIZE,
  SEARCH_PAGE_SIZE,
} from './search-query';

const filters = z
  .array(z.string().min(1).max(100))
  .max(20)
  .default([])
  .transform(values => [...new Set(values)].sort());
export const searchPageSchema = z.object({
  type: z.enum(['episodes', 'posts', 'videos', 'takeovers', 'hosts-series']).default('episodes'),
  searchTerm: z.string().trim().max(200).default(''),
  genre: filters,
  location: filters,
  host: filters,
  limit: z.coerce.number().int().min(1).max(SEARCH_PAGE_SIZE).default(SEARCH_INITIAL_SIZE),
  after: z
    .string()
    .regex(/^[a-f0-9]{24}$/)
    .optional(),
  offset: z.coerce.number().int().min(0).max(100000).default(0),
});
export type SearchPageParams = z.infer<typeof searchPageSchema>;

// Search cards do not need audio URLs, images, descriptions or full relationships.
export const SEARCH_RESULT_PROPS =
  'id,slug,title,created_at,metadata.broadcast_date,metadata.date,metadata.genres.id,metadata.genres.title,metadata.categories.id,metadata.categories.title,metadata.hosts.id,metadata.hosts.title';

export function buildSearchPageQuery(params: SearchPageParams, yesterday: string) {
  const types = {
    episodes: 'episode',
    posts: 'posts',
    videos: 'videos',
    takeovers: 'takeovers',
    'hosts-series': 'regular-hosts',
  };
  const query: Record<string, unknown> = { type: types[params.type], status: 'published' };
  applySearchToQuery(query, params.searchTerm);
  if (params.type === 'episodes') query['metadata.broadcast_date'] = { $lte: yesterday };
  if (['episodes', 'hosts-series', 'takeovers'].includes(params.type)) {
    // Keep the existing content-type-specific filter fields.
    const genreField = params.type === 'takeovers' ? 'metadata.genre.slug' : 'metadata.genres';
    const locationField =
      params.type === 'takeovers' ? 'metadata.location.slug' : 'metadata.locations';
    if (params.genre.length) query[genreField] = { $in: params.genre };
    if (params.location.length) query[locationField] = { $in: params.location };
    if (params.type !== 'hosts-series' && params.host.length)
      query['metadata.regular_hosts'] = { $in: params.host };
  }
  return query;
}

async function searchHosts(params: SearchPageParams) {
  // Relationship filters stay on Cosmic so unexpanded field values retain
  // the provider's matching semantics.
  if (params.genre.length || params.location.length) return null;
  const hosts = await hostDirectory(SEARCH_RESULT_PROPS, ['categories', 'genres']);
  if (!hosts) return null;
  const condition = buildSearchRegex(params.searchTerm);
  const pattern = condition && new RegExp(condition.$regex, condition.$options);
  const matches = pattern
    ? hosts.filter((host: { title: string }) => pattern.test(host.title))
    : hosts;
  let start = params.offset;
  if (params.after) {
    const cursor = matches.findIndex((host: { id: string }) => host.id === params.after);
    if (cursor < 0) return null;
    start = cursor + 1;
  }
  const results = matches.slice(start, start + params.limit);
  return {
    results,
    nextCursor: results.at(-1)?.id ?? null,
    hasNext: start + results.length < matches.length,
  };
}

export async function getSearchPage(params: SearchPageParams, yesterday: string) {
  if (params.type === 'hosts-series') {
    const page = await searchHosts(params);
    if (page) return page;
  }
  const sort =
    params.type === 'episodes'
      ? '-metadata.broadcast_date'
      : params.type === 'posts'
        ? '-metadata.date'
        : '-created_at';
  const response = await getPublicObjects(buildSearchPageQuery(params, yesterday), {
    props: SEARCH_RESULT_PROPS,
    relationshipTags:
      params.type === 'episodes' ? ['genres', 'categories', 'hosts', 'locations'] : undefined,
    limit: params.limit,
    depth: 1,
    ...(params.after ? { after: params.after } : { skip: params.offset }),
    sort,
  });
  const results = response.objects;
  return {
    results,
    nextCursor: results.at(-1)?.id ?? null,
    hasNext: results.length === params.limit && params.offset + results.length < response.total,
  };
}
