// Loaded only by the isolated production cache test. Never contact a real bucket.
const { appendFileSync, existsSync } = require('node:fs');
const original = globalThis.fetch;
let revision = 0;
globalThis.fetch = async function (input, init) {
  const url = new URL(typeof input === 'string' ? input : input.url || input.href);
  if (url.hostname === 'api.radiocult.fm') {
    const now = Date.now();
    return Response.json({
      events: [
        {
          id: 'event',
          showName: 'New Programme',
          startTime: new Date(now - 60000).toISOString(),
          endTime: new Date(now + 3600000).toISOString(),
        },
      ],
    });
  }
  if (url.hostname !== 'api.cosmicjs.com') return original(input, init);
  if ((init?.method || input.method || 'GET') !== 'GET') throw new Error('Unexpected Cosmic write');
  const { type, slug } = JSON.parse(url.searchParams.get('query'));
  if (url.searchParams.get('use_cache') !== 'true')
    throw new Error('Expected a cached public read');
  const title = 'Test Radio ' + ++revision;
  const detail = type === 'episode' && typeof slug === 'string';
  appendFileSync(process.env.COSMIC_TEST_COUNTER, detail ? 'D' : '1');
  await new Promise(resolve => setTimeout(resolve, 40));
  const published = existsSync(process.env.COSMIC_TEST_COUNTER + '.published');
  if (
    type === 'episode' &&
    url.searchParams.get('props') === 'id,slug,title,type' &&
    url.searchParams.get('limit') === '50'
  ) {
    return Response.json({
      objects: published
        ? [{ type, id: 'id-new-show', slug: 'new-show', title: 'New Programme' }]
        : [],
    });
  }
  if (detail && slug === 'new-show' && !published) {
    return Response.json({ message: 'No objects found' }, { status: 404 });
  }
  return Response.json({
    objects: [
      {
        id: detail ? 'id-' + slug : type === 'episode' ? 'radio-episode' : type,
        slug: detail ? slug : 'test-radio',
        title,
        type,
        metadata: { broadcast_date: '2025-12-14', player: '/station/test/' },
      },
    ],
    total: 1,
  });
};
