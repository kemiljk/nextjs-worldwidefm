import { expect, mock, test } from 'bun:test';
import * as fc from 'fast-check';
import { NextRequest } from 'next/server';
type Entry = { id: string; metadata: { broadcast_date: string } };
let genres: Entry[] = [];
let hosts: Entry[] = [];
let failHost = false;
const requests: { limit: number; projection: string }[] = [];
mock.module('next/server', () => ({ connection: async () => {} }));
mock.module('../lib/episode-service', () => ({
  getEpisodesForShows: async (
    { host, limit }: { host?: string[]; limit: number },
    projection: string
  ) => {
    requests.push({ limit, projection });
    if (host && failHost) throw new Error('Host source unavailable');
    return { shows: (host ? hosts : genres).slice(0, limit) };
  },
}));
const { GET } = await import('../app/api/for-you/route');
const read = async (query: string) => {
  const response = await GET(new NextRequest('http://localhost/api/for-you?' + query));
  expect(response.status).toBe(200);
  return (await response.json()).episodes as Entry[];
};
test('a bounded union preserves the full ranked result under overlapping interests and date ties', async () => {
  const ids = fc.uniqueArray(fc.integer({ min: 0, max: 65 }), { maxLength: 50 });
  const rank = (a: Entry, b: Entry) =>
    b.metadata.broadcast_date.localeCompare(a.metadata.broadcast_date);
  const rows = (values: number[]) =>
    values
      .map(n => ({
        id: String(n),
        metadata: { broadcast_date: '2026-01-' + String(1 + Math.floor(n / 3)).padStart(2, '0') },
      }))
      .sort(rank);
  await fc.assert(
    fc.asyncProperty(ids, ids, fc.integer({ min: 1, max: 20 }), async (g, h, limit) => {
      genres = rows(g);
      hosts = rows(h);
      const unique = [...new Map([...genres, ...hosts].map(item => [item.id, item])).values()];
      const results = await read('genres=a&hosts=b&view=card&limit=' + limit);
      expect(results).toEqual(unique.sort(rank).slice(0, limit));
      expect(requests.at(-1)).toEqual({ limit: Math.max(10, limit), projection: 'card' });
    })
  );
});
test('one unavailable source preserves the other and the default full JSON projection', async () => {
  genres = [{ id: 'g', metadata: { broadcast_date: '2026-01-01' } }];
  failHost = true;
  try {
    expect(await read('genres=a&hosts=b')).toEqual(genres);
    expect(requests.at(-1)?.projection).toBe('api');
  } finally {
    failHost = false;
  }
});
