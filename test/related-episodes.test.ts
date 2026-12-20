import * as fc from 'fast-check';
import { beforeEach, expect, mock, test } from 'bun:test';

let queries: Record<string, unknown>[] = [];
let responses: Record<string, { id: string }[]> = {};
mock.module('../lib/cosmic-public', () => ({
  getPublicObject: async () => ({ object: null }),
  getPublicObjects: async (query: Record<string, unknown>, options: { limit: number }) => {
    queries.push(query);
    const key = (query['metadata.genres'] as { $in?: string[] } | undefined)?.$in?.[0] || 'recent';
    return { objects: (responses[key] || []).slice(0, options.limit) };
  },
}));

const { getRelatedEpisodes } = await import('../lib/episode-service');
// Fixtures are partial episodes, so results are compared without the EpisodeObject type.
beforeEach(() => {
  queries = [];
  responses = {};
});

test('uses only matching episodes and reports the genre that matched', async () => {
  responses.jazz = [{ id: 'jazz-show' }];
  responses.recent = [{ id: 'unrelated' }];
  const result = await getRelatedEpisodes('current', 3, [], ['soul', 'jazz'], []);
  expect(result as unknown).toEqual({
    episodes: [{ id: 'jazz-show' }],
    matchType: 'genre',
    genreId: 'jazz',
  });
  expect(
    queries.map(query => (query['metadata.genres'] as { $in?: string[] } | undefined)?.$in)
  ).toEqual([['soul'], ['jazz']]);
});

test('falls back to recent episodes when no genre matches', async () => {
  responses.recent = [{ id: 'recent-show' }];
  const result = await getRelatedEpisodes('current', 3, [], ['soul'], []);
  expect(result as unknown).toEqual({ episodes: [{ id: 'recent-show' }], matchType: 'recent' });
  expect(queries.at(-1)?.id).toBeUndefined();
});

test('one spare candidate preserves ranking when a shared list contains the current episode', async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.uniqueArray(fc.integer({ min: 0, max: 60 }), { maxLength: 40 }),
      fc.integer({ min: 0, max: 60 }),
      fc.integer({ min: 1, max: 20 }),
      async (ids, current, limit) => {
        responses.recent = ids.map(id => ({ id: String(id) }));
        const related = await getRelatedEpisodes(String(current), limit);
        expect(related.episodes.map(ep => ep.id)).toEqual(
          ids
            .filter(id => id !== current)
            .slice(0, limit)
            .map(String)
        );
        expect(queries.at(-1)?.id).toBeUndefined();
      }
    )
  );
});
