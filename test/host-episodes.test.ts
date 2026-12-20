import { beforeEach, expect, mock, test } from 'bun:test';
import * as fc from 'fast-check';
import { API_PROPS, CARD_PROPS, DETAIL_PROPS, SCHEDULE_PROPS } from '../lib/episode-fields';

type Row = { id: string; metadata: { regular_hosts: unknown[] } };
let rows: Row[] = [];
let total: number | undefined;
const reads: { query: Record<string, unknown>; props: string }[] = [];
mock.module('server-only', () => ({}));
mock.module('../lib/cosmic-public', () => ({
  getPublicObjects: async (
    query: Record<string, unknown>,
    options: { props: string; limit: number }
  ) => {
    reads.push({ query, props: options.props });
    if (query['metadata.regular_hosts.id']) return { objects: [{ id: 'direct' }], total: 1 };
    return { objects: rows.slice(0, options.limit), total: total ?? rows.length };
  },
}));
const { getUpcomingHostShows, getHostArchive } = await import('../lib/cosmic-service');
beforeEach(() => {
  reads.length = 0;
  total = undefined;
  rows = [];
});

test('shared upcoming shows preserve order, co-hosts and the per-host limit', async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.array(fc.array(fc.constantFrom('a', 'b', 'c'), { maxLength: 4 }), { maxLength: 99 }),
      fc.integer({ min: 1, max: 12 }),
      async (hosts, limit) => {
        rows = hosts.map((list, i) => ({
          id: String(i),
          metadata: { regular_hosts: list.map(id => ({ id })) },
        }));
        const result = await getUpcomingHostShows('b', limit);
        expect(result.map(item => item.id)).toEqual(
          rows
            .filter((_, i) => hosts[i].includes('b'))
            .slice(0, limit)
            .map(item => item.id)
        );
        expect(reads.at(-1)?.query['metadata.regular_hosts.id']).toBeUndefined();
      }
    )
  );
});

test('incomplete, capped, or unresolved future lists fall back to a filtered query', async () => {
  for (const [size, count, hosts] of [
    [2, 3, []],
    [100, 100, []],
    [101, 101, []],
    [1, 1, ['unresolved']],
    [1, 1, [null]],
  ] as const) {
    total = count;
    rows = Array.from({ length: size }, (_, i) => ({
      id: String(i),
      metadata: { regular_hosts: [...hosts] },
    }));
    expect((await getUpcomingHostShows('b', 8)).map(row => row.id)).toEqual(['direct']);
    expect(reads.at(-1)?.query['metadata.regular_hosts.id']).toEqual({ $in: ['b'] });
  }
});

test('preserves full JSON relationships, host art and detail Instagram links', async () => {
  await getHostArchive('b', 20, 20, 'api');
  expect(reads[0].props).toBe(API_PROPS);
  for (const key of ['genres', 'locations', 'regular_hosts', 'takeovers']) {
    expect(API_PROPS.split(',')).toContain('metadata.' + key);
    expect(CARD_PROPS.split(',')).not.toContain('metadata.' + key);
    expect(CARD_PROPS.split(',')).toContain('metadata.' + key + '.slug');
  }
  for (const projection of [CARD_PROPS, DETAIL_PROPS, SCHEDULE_PROPS]) {
    expect(projection.split(',')).toContain('metadata.regular_hosts.metadata.image');
    expect(projection.split(',')).toContain('metadata.regular_hosts.metadata.external_image_url');
  }
  expect(DETAIL_PROPS.split(',')).toContain('metadata.regular_hosts.metadata.instagram');
});
