// Loaded only by the isolated production cache test. Never contact a real bucket.
const { appendFileSync } = require('node:fs');
const original = globalThis.fetch;
let revision = 0;
globalThis.fetch = async function (input, init) {
  const url = new URL(typeof input === 'string' ? input : input.url || input.href);
  if (url.hostname !== 'api.cosmicjs.com') return original(input, init);
  if ((init?.method || input.method || 'GET') !== 'GET') throw new Error('Unexpected Cosmic write');
  const { type } = JSON.parse(url.searchParams.get('query'));
  if (url.searchParams.get('use_cache') !== 'true')
    throw new Error('Expected a cached public read');
  const title = 'Test Radio ' + ++revision;
  appendFileSync(process.env.COSMIC_TEST_COUNTER, '1');
  await new Promise(resolve => setTimeout(resolve, 40));
  return Response.json({
    objects: [
      {
        id: type === 'episode' ? 'radio-episode' : type,
        slug: 'test-radio',
        title,
        type,
        metadata: { broadcast_date: '2026-12-14' },
      },
    ],
    total: 1,
  });
};
