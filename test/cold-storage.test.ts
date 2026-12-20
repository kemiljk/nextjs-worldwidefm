import { afterAll, expect, mock, test } from 'bun:test';

const previous = { ...process.env };
process.env.CRON_SECRET = 'test-cron';
process.env.BLOB_READ_WRITE_TOKEN = 'fixture';
process.env.DELETE_MEDIA = 'false';
afterAll(() => {
  for (const key of ['CRON_SECRET', 'BLOB_READ_WRITE_TOKEN', 'DELETE_MEDIA']) {
    if (previous[key] === undefined) delete process.env[key];
    else process.env[key] = previous[key];
  }
});

const writes: string[] = [];
const tags: string[] = [];
const reads: string[] = [];
let count = 0;
const file = (id: number) => ({
  id: String(id),
  name: 'img-' + id + '.jpg',
  url: 'https://example.com/img-' + id + '.jpg',
});
const blob = (name: string) => 'https://example.org/cosmic-archive/' + name;
mock.module('next/cache', () => ({
  revalidateTag: (tag: string) => tags.push(tag),
}));
mock.module('@vercel/blob', () => ({
  head: async (path: string) => ({ url: 'https://example.org/' + path }),
  put: () => {
    throw new Error('All files are already backed up');
  },
}));
mock.module('@/lib/cosmic-config', () => ({
  cosmic: {
    media: {
      find: () => ({
        props() {
          return this;
        },
        sort() {
          return this;
        },
        limit() {
          return this;
        },
        skip: (start: number) => ({
          media: Array.from({ length: Math.min(100, Math.max(0, count - start)) }, (_, i) =>
            file(start + i)
          ),
        }),
      }),
    },
    objects: {
      find: ({ type }: { type: string }) => ({
        props() {
          return this;
        },
        limit() {
          return this;
        },
        status: () => {
          reads.push(type);
          return {
            objects:
              type === 'episode'
                ? [
                    { type, id: 'last', metadata: { image: file(599) } },
                    { type, id: 'first', metadata: { image: file(500) } },
                    {
                      type,
                      id: 'already-moved',
                      metadata: { image: file(501), external_image_url: blob(file(501).name) },
                    },
                    { type, id: 'no-image', metadata: {} },
                  ]
                : [],
          };
        },
      }),
      updateOne: (id: string, data: { metadata: { external_image_url: string } }) =>
        writes.push(id + ' ' + data.metadata.external_image_url),
    },
  },
}));
const { GET } = await import('@/app/api/cron/migrate-cold-storage/route');
const { NextRequest } = await import('next/server');
test('a weekly media batch reads each object type once, skips existing links and starts fresh next run', async () => {
  for (count of [500, 501, 600]) {
    reads.length = tags.length = writes.length = 0;
    const response = await GET(
      new NextRequest('http://localhost/api/cron/migrate-cold-storage', {
        headers: { authorization: 'Bearer test-cron' },
      })
    );
    expect(response.status).toBe(200);
    expect(reads.length).toBe(count > 500 ? 11 : 0);
    expect(new Set(reads).size).toBe(reads.length);
    expect(writes).toEqual([
      ...(count > 500 ? ['first ' + blob(file(500).name)] : []),
      ...(count === 600 ? ['last ' + blob(file(599).name)] : []),
    ]);
    expect(tags.filter(t => t === 'episodes')).toHaveLength(count > 500 ? 1 : 0);
  }
});
