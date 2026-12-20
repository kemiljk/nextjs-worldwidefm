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
  const query = JSON.parse(url.searchParams.get('query'));
  const { type, slug } = query;
  const upcoming = type === 'episode' && query['metadata.broadcast_date']?.$gt;
  if (url.searchParams.get('use_cache') !== 'true')
    throw new Error('Expected a cached public read');
  const title = 'Test Radio ' + ++revision;
  const detail = type === 'episode' && typeof slug === 'string';
  const directory = type === 'regular-hosts' && url.searchParams.get('depth') !== '0';
  appendFileSync(
    process.env.COSMIC_TEST_COUNTER,
    directory ? 'H' : detail ? 'D' : upcoming ? 'U' : '1'
  );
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
  if (
    type === 'episode' &&
    query['metadata.broadcast_date']?.$in &&
    existsSync(process.env.COSMIC_TEST_COUNTER + '.onair')
  ) {
    const date = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/London' }).format(new Date());
    return Response.json({
      objects: [
        {
          type,
          id: 'on-air',
          slug: 'on-air',
          title: 'On Air',
          metadata: { broadcast_date: date, broadcast_time: '00:00', duration: '1560' },
        },
      ],
      total: 1,
    });
  }
  if (directory) {
    const edited = existsSync(process.env.COSMIC_TEST_COUNTER + '.renamed');
    const hosts = Array.from({ length: 10 }, (_, i) => ({
      id: 'presenter-' + i,
      type,
      slug: edited && i === 0 ? 'new-presenter' : 'presenter-' + i,
      title: edited && i === 0 ? 'Renamed presenter' : 'Fixture presenter ' + i,
      metadata: {},
    }));
    const pattern = query.title && new RegExp(query.title.$regex, 'i');
    const objects = hosts.filter(
      host => (!slug || host.slug === slug) && (!pattern || pattern.test(host.title))
    );
    return Response.json({
      objects: objects.slice(0, Number(url.searchParams.get('limit'))),
      total: objects.length,
    });
  }
  if (upcoming) {
    const host = query['metadata.regular_hosts.id']?.$in[0];
    const objects =
      host && host !== 'presenter-0'
        ? []
        : [
            {
              type,
              id: 'future',
              title: 'Future Concert',
              slug: 'future-concert',
              metadata: {
                broadcast_date: '2099-01-01',
                regular_hosts: [{ id: 'presenter-0', title: 'Fixture presenter' }],
              },
            },
          ];
    return Response.json({ objects, total: objects.length });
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
