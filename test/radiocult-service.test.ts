import { afterEach, beforeEach, expect, mock, spyOn, test } from 'bun:test';
import * as fc from 'fast-check';

let episodes: { title: string; slug: string }[] = [];
mock.module('server-only', () => ({}));
mock.module('next/cache', () => ({ cacheTag() {}, cacheLife() {} }));
mock.module('@/lib/cosmic-public', () => ({
  getPublicObjects: async () => ({ objects: episodes }),
}));
const env = { ...process.env };
const { findMatchingShow, getScheduleData } = await import('@/lib/radiocult-service');
beforeEach(() => {
  episodes = [];
});
afterEach(() => {
  mock.restore();
  process.env = { ...env };
});

test('live fallback links see both publication and correction of a Cosmic slug', async () => {
  const event = { showName: 'London Sessions' };
  expect(await findMatchingShow(event)).toBeNull();
  episodes = [{ title: event.showName, slug: 'london-sessions' }];
  expect((await findMatchingShow(event))?.slug).toBe('london-sessions');
  episodes = [{ title: event.showName, slug: 'london-sessions-friday' }];
  expect((await findMatchingShow(event))?.slug).toBe('london-sessions-friday');
});

test('a blank title cannot match another programme, and an exact title beats a partial match', async () => {
  episodes = [
    { title: '…', slug: 'blank' },
    { title: 'Jazz Live', slug: 'partial' },
    { title: 'Jazz', slug: 'exact' },
  ];
  expect((await findMatchingShow({ showName: 'Jazz' }))?.slug).toBe('exact');
  expect((await findMatchingShow({ showName: 'Live' }))?.slug).toBe('partial');
  expect(await findMatchingShow({ showName: 'Disco' })).toBeNull();
});

test('RadioCult response variants preserve the current show and sort future slots', async () => {
  process.env.NEXT_PUBLIC_RADIOCULT_STATION_ID = 'test-station';
  process.env.NEXT_PUBLIC_RADIOCULT_PUBLISHABLE_KEY = 'test-key';
  const request = spyOn(globalThis, 'fetch');
  await fc.assert(
    fc.asyncProperty(
      fc.constantFrom('events', 'schedule', 'schedules'),
      fc.shuffledSubarray([-1, 0, 1, 2], { minLength: 4 }),
      async (shape, order) => {
        const now = Date.now();
        const rows = order.map(i => {
          const startTime = new Date(now + (i * 60 - 30) * 60000).toISOString();
          const endTime = new Date(now + (i * 60 + 30) * 60000).toISOString();
          const id = String(i);
          if (shape === 'events') return { id, showName: id, startTime, endTime };
          if (shape === 'schedules')
            return { originalId: id, title: id, startDateUtc: startTime, endDateUtc: endTime };
          return { id, name: id, start: startTime, end: endTime };
        });
        request.mockResolvedValueOnce(Response.json({ [shape]: rows }));
        const result = await getScheduleData();
        expect(
          [result.currentEvent, result.upcomingEvent, ...result.upcomingEvents].map(
            x => x?.showName
          )
        ).toEqual(['0', '1', '2']);
      }
    ),
    { numRuns: 36 }
  );
});
