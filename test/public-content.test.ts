import * as fc from 'fast-check';
import { liveCacheHeaders } from '@/lib/live-cache';
import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';
import {
  CONTENT_TAGS,
  episodeReadTags,
  isArchivedEpisode,
  isDailyEpisodeList,
  changedContentTags,
  contentLifetime,
  contentTags,
} from '@/lib/content-cache-policy';

const lifetimes: number[] = [];
mock.module('server-only', () => ({}));
mock.module('next/cache', () => ({
  cacheLife(policy: { revalidate: number }) {
    lifetimes.push(policy.revalidate);
  },
  cacheTag() {},
  revalidateTag() {},
  revalidatePath() {},
}));
const { getPublicObject, getPublicObjects } = await import('@/lib/cosmic-public');
const originalFetch = globalThis.fetch;
const bucket = process.env.NEXT_PUBLIC_COSMIC_BUCKET_SLUG;
const readKey = process.env.NEXT_PUBLIC_COSMIC_READ_KEY;
let requests: URL[] = [];

beforeEach(() => {
  requests = [];
  process.env.NEXT_PUBLIC_COSMIC_BUCKET_SLUG = 'test-bucket';
  process.env.NEXT_PUBLIC_COSMIC_READ_KEY = 'test-read-key';
});
afterEach(() => {
  globalThis.fetch = originalFetch;
  if (bucket === undefined) delete process.env.NEXT_PUBLIC_COSMIC_BUCKET_SLUG;
  else process.env.NEXT_PUBLIC_COSMIC_BUCKET_SLUG = bucket;
  if (readKey === undefined) delete process.env.NEXT_PUBLIC_COSMIC_READ_KEY;
  else process.env.NEXT_PUBLIC_COSMIC_READ_KEY = readKey;
});

function respond(body: unknown, status = 200) {
  globalThis.fetch = (async (url: string | URL) => {
    requests.push(new URL(String(url)));
    return Response.json(body, { status });
  }) as typeof fetch;
}

describe('public Cosmic reads', () => {
  it('uses API options separately from filters and forces published status', async () => {
    respond({ objects: [{ type: 'episode', slug: 'test' }], total: 1 });
    await getPublicObject({ slug: 'test', type: 'episode' }, { props: 'slug', depth: 0 });
    const url = requests[0];
    expect(url.searchParams.get('status')).toBe('published');
    expect(url.searchParams.get('use_cache')).toBe('true');
    expect(JSON.parse(url.searchParams.get('query')!)).toEqual({ slug: 'test', type: 'episode' });
    expect(url.searchParams.get('limit')).toBe('1');
    expect(url.searchParams.get('depth')).toBe('0');
    expect(url.searchParams.get('props')).toBe('slug,type');
  });

  it('does not fetch previews or account collections through the public cache', async () => {
    respond({ objects: [] });
    await expect(getPublicObjects({ type: 'episode', status: 'any' })).rejects.toThrow('Preview');
    await expect(getPublicObjects({ type: 'users' })).rejects.toThrow('Account');
    expect(requests).toHaveLength(0);
  });

  it('rejects account objects fetched by opaque ID', async () => {
    respond({ objects: [{ type: 'users', id: 'private' }] });
    await expect(getPublicObject({ id: 'private' })).rejects.toThrow('Account');
  });

  it('normalizes only a documented empty result into absence', async () => {
    respond({ message: 'No objects found matching the query' }, 404);
    expect(await getPublicObject({ type: 'episode', slug: 'missing' })).toEqual({ object: null });
    respond({ message: 'Bucket not found' }, 404);
    await expect(getPublicObject({ type: 'episode' })).rejects.toThrow('404');
  });

  it('throws refresh failures instead of storing empty content and bounds retries', async () => {
    respond({ message: 'Unavailable' }, 503);
    await expect(getPublicObjects({ type: 'schedule' })).rejects.toThrow('503');
    expect(requests).toHaveLength(2);
  });

  it('rejects malformed successful responses', async () => {
    respond({ unexpected: true });
    await expect(getPublicObjects({ type: 'schedule' })).rejects.toThrow('502');
  });
});

describe('publishing dependencies', () => {
  it('keeps a short schedule fallback while reducing recurring episode refreshes', () => {
    expect(contentLifetime('episode').revalidate).toBe(3600);
    expect(contentLifetime('schedule').revalidate).toBe(900);
    expect(contentLifetime('schedule').revalidate).toBeLessThan(
      contentLifetime('episode').revalidate
    );
    for (const type of Object.keys(CONTENT_TAGS)) {
      if (type === 'episode' || type === 'schedule') continue;
      const policy = contentLifetime(type);
      expect(policy.revalidate).toBe(86400);
      expect(policy.expire).toBeGreaterThan(policy.revalidate);
    }
  });
  it('invalidates live data, lists, homepage and the edited episode', () => {
    expect(changedContentTags('episode', 'updated')).toEqual(
      expect.arrayContaining([
        'schedule',
        'homepage',
        'episodes',
        'latest',
        'episode-updated',
        'content-relationships',
      ])
    );
  });
  it('invalidates expanded relationships when a host changes', () => {
    expect(changedContentTags('regular-hosts', 'host')).toContain('content-relationships');
    expect(contentTags('memberships')).toContain('membership');
  });
});

describe('live response edge caching', () => {
  it('limits reuse to five seconds and expires before programme boundaries', () => {
    const now = Date.parse('2026-09-07T10:00:00Z');
    expect(liveCacheHeaders(now, [])['CDN-Cache-Control']).toBe('public, s-maxage=5');
    expect(liveCacheHeaders(now, ['2026-09-07T10:00:02Z'])['CDN-Cache-Control']).toBe(
      'public, s-maxage=2'
    );
    expect(liveCacheHeaders(now, ['2026-09-07T10:00:00Z'])['Cache-Control']).toBe('no-store');
  });
});

it('2c04015 — concurrent equivalent queries use one fill, without conflating pages or buckets', async () => {
  const ids = fc.uniqueArray(fc.string({ minLength: 1, maxLength: 12 }), {
    minLength: 1,
    maxLength: 8,
  });
  await fc.assert(
    fc.asyncProperty(ids, fc.constantFrom('$in', '$nin'), async (values, operator) => {
      requests = [];
      respond({ objects: [] });
      const query = { type: 'episode', id: { [operator]: values } };
      const reads = [
        getPublicObjects(query, { props: 'id,slug', depth: 0 }),
        getPublicObjects(
          {
            id: { [operator]: [...values, ...values].reverse() },
            type: 'episode',
            status: 'published',
          },
          { skip: 0, props: 'type,slug,id', depth: 0 }
        ),
        getPublicObjects(query, { props: 'id,slug', depth: 0, skip: 1 }),
        getPublicObjects(query, { props: 'id,slug', depth: 1 }),
        getPublicObjects(query, { props: 'id,slug', depth: 0, sort: '-title' }),
      ];
      process.env.NEXT_PUBLIC_COSMIC_BUCKET_SLUG = 'another-bucket';
      reads.push(getPublicObjects(query, { props: 'id,slug', depth: 0 }));
      process.env.NEXT_PUBLIC_COSMIC_BUCKET_SLUG = 'test-bucket';
      await Promise.all(reads);
      expect(requests).toHaveLength(5);
      expect(new Set(requests.map(request => request.href)).size).toBe(5);
    }),
    { numRuns: 24 }
  );
});

it('a cold burst shares the bounded retry and a failure cannot poison the next fill', async () => {
  respond({ message: 'Unavailable' }, 503);
  const read = () => getPublicObjects({ type: 'episode' });
  const results = await Promise.allSettled(Array.from({ length: 100 }, read));
  expect(results.every(r => r.status === 'rejected')).toBe(true);
  expect(requests).toHaveLength(2);
  respond({ objects: [{ type: 'episode', slug: 'back' }] });
  expect((await read()).objects[0].slug).toBe('back');
  expect(requests).toHaveLength(3);
});

it('member records and session objects never enter the public cache or evict the catalogue', async () => {
  for (const type of ['users', 'members', 'member-sessions']) {
    respond({ objects: [{ type }] });
    await expect(getPublicObject({ type })).rejects.toThrow('Account');
    await expect(getPublicObject({ id: 'opaque' })).rejects.toThrow('Account');
    expect(changedContentTags(type, 'private')).toEqual([]);
  }
  expect(requests).toHaveLength(3);
});

it('episode edits clear lists, prior slugs, and negative entries without evicting unrelated details', () => {
  const intersects = (a: string[], b: string[]) => a.some(tag => b.includes(tag));
  fc.assert(
    fc.property(
      fc.uniqueArray(fc.integer({ min: 1, max: 99999 }), { minLength: 3, maxLength: 3 }),
      ([a, b, c]) => {
        const changed = changedContentTags('episode', 'show-' + b, 'id-' + a);
        const prior = episodeReadTags(['hosts'], 'show-' + a, 'id-' + a);
        const other = episodeReadTags(['hosts'], 'show-' + c, 'id-' + c);
        expect(intersects(changed, prior)).toBe(true);
        expect(intersects(changed, episodeReadTags([], 'show-' + b))).toBe(true);
        expect(intersects(changed, episodeReadTags([]))).toBe(true);
        expect(intersects(changed, other)).toBe(false);
        for (const incomplete of [
          changedContentTags('episode'),
          changedContentTags('episode', 'show-' + b),
          changedContentTags('episode', undefined, 'id-' + a),
        ]) {
          expect(intersects(incomplete, prior)).toBe(true);
          expect(intersects(incomplete, other)).toBe(true);
        }
        expect(intersects(changedContentTags('regular-hosts'), prior)).toBe(true);
      }
    )
  );
});

it('only playable details at least a week old qualify for the daily fallback', () => {
  const now = Date.UTC(2026, 11, 20);
  fc.assert(
    fc.property(
      fc.integer({ min: -31, max: 3650 }),
      fc.constantFrom(null, '', '  ', '/station/show/'),
      (age, player) => {
        const broadcast_date = new Date(now - age * 86400000).toISOString().slice(0, 10);
        const archived = isArchivedEpisode({ broadcast_date, player }, now);
        expect(contentLifetime('episode', archived).revalidate).toBe(
          age >= 7 && player?.trim() ? 86400 : 3600
        );
      }
    )
  );
  for (const date of ['2026-02-30', 'unknown', '', undefined]) {
    expect(isArchivedEpisode({ player: 'recording', broadcast_date: date }, now)).toBe(false);
  }
});

it('cache dependencies stay out of the upstream request', async () => {
  respond({ objects: [] });
  await getPublicObjects(
    { type: 'episode' },
    { depth: 1, relatedCards: true, relationshipTags: ['hosts', 'genres'] }
  );
  expect(requests[0].searchParams.has('relatedCards')).toBe(false);
  expect(requests[0].searchParams.has('relationshipTags')).toBe(false);
});

it('requires a dated nonempty list and keeps recent or unfinished audio on the short timer', () => {
  const now = Date.UTC(2026, 11, 20);
  const dated = { $lte: '2026-12-20' };
  const rows = [{ metadata: { broadcast_date: '2026-10-01', player: '/recording/' } }];
  expect(isDailyEpisodeList(dated, [], true, now)).toBe(false);
  expect(isDailyEpisodeList(undefined, rows, true, now)).toBe(false);
  expect(isDailyEpisodeList(dated, [{}], true, now)).toBe(true);
  fc.assert(
    fc.property(
      fc.array(fc.record({ age: fc.integer({ min: 0, max: 100 }), audio: fc.boolean() })),
      entries => {
        const items = entries.map(({ age, audio }) => ({
          metadata: {
            broadcast_date: new Date(now - age * 86400000).toISOString().slice(0, 10),
            player: audio ? '/archive/' : '  ',
          },
        }));
        expect(isDailyEpisodeList(dated, items, false, now)).toBe(
          entries.length > 0 && entries.every(({ age, audio }) => age >= 7 && audio)
        );
      }
    )
  );
});

it('applies daily and hourly policies at the actual shared and local cache boundaries', async () => {
  const query = { type: 'episode', 'metadata.broadcast_date': { $lte: '2026-12-20' } };
  for (const [metadata, relatedCards, daily] of [
    [{ broadcast_date: '2020-02-01', player: 'recording' }, false, true],
    [{ broadcast_date: '2020-02-01', player: '' }, false, false],
    [{ broadcast_date: '2020-02-01' }, true, true],
    [undefined, true, false],
  ] as const) {
    lifetimes.length = 0;
    respond({ objects: metadata ? [{ type: 'episode', metadata }] : [] });
    await getPublicObjects(query, { depth: 1, relationshipTags: ['hosts'], relatedCards });
    expect(lifetimes).toEqual(daily ? [86400, 300] : [3600, 60]);
  }
});
