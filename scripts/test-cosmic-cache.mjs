// Run after next build. Count actual requests at the fetch boundary, independently of Next's logs.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { mkdtempSync, readFileSync, writeFileSync, statSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';

const socket = createServer().listen(0, '127.0.0.1');
await once(socket, 'listening');
const { port } = socket.address();
await new Promise(resolve => socket.close(resolve));
const directory = mkdtempSync(join(tmpdir(), 'wwfm-cache-'));
const counter = join(directory, 'reads');
writeFileSync(counter, '');
const count = () => statSync(counter).size;
const secret = randomUUID();
const { PATH, HOME, TMPDIR } = process.env;
const server = spawn(
  process.execPath,
  [
    '--require',
    resolve('test/support/cosmic-preload.cjs'),
    'node_modules/next/dist/bin/next',
    'start',
    '-H',
    '127.0.0.1',
    '-p',
    String(port),
  ],
  {
    env: {
      PATH,
      HOME,
      TMPDIR,
      COSMIC_TEST_COUNTER: counter,
      NEXT_PUBLIC_RADIOCULT_STATION_ID: 'test-station',
      NEXT_PUBLIC_RADIOCULT_PUBLISHABLE_KEY: 'test-key',
      NEXT_PUBLIC_COSMIC_BUCKET_SLUG: 'fixture',
      COSMIC_READ_KEY: 'test-read',
      COSMIC_WRITE_KEY: '',
      REVALIDATION_SECRET: secret,
      STRIPE_SECRET_KEY: 'sk_test_fixture',
      RESEND_API_KEY: 're_mock',
      NODE_OPTIONS: '--no-experimental-require-module',
    },
    stdio: ['ignore', 'pipe', 'inherit'],
  }
);
async function post(path, body) {
  const res = await fetch('http://127.0.0.1:' + port + '/api/' + path, {
    method: 'POST',
    body: JSON.stringify(body),
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + secret },
    signal: AbortSignal.timeout(10000),
  });
  assert.equal(res.status, 200, path);
  const data = await res.json();
  if (path === 'revalidate') assert.equal(data.revalidated, true);
  else {
    const item = data.episodes?.[0] ?? data;
    assert.equal(item.slug, 'test-radio');
    return item.title;
  }
}
try {
  await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('Timed out starting Next')), 20000);
    server.stdout.on('data', chunk => {
      if (/ready in/i.test(chunk.toString())) {
        clearTimeout(timeout);
        resolve();
      }
    });
    server.once('exit', () => {
      clearTimeout(timeout);
      reject(new Error('Next exited before readiness'));
    });
  });
  for (const [path, body] of [
    ['live/link', { title: 'Test Radio', broadcastDate: '2026-12-14' }],
    ['episodes/by-ids', { ids: ['radio-episode'] }],
  ]) {
    const start = count();
    const results = await Promise.all(Array.from({ length: 10 }, () => post(path, body)));
    assert.equal(new Set(results).size, 1);
    assert.equal(count() - start, 1, path + ' cold burst');
    for (let i = 0; i < 10; i++) {
      const repeated = body.ids ? { ids: [...body.ids, ...body.ids] } : body;
      assert.equal(await post(path, repeated), results[0]);
    }
    assert.equal(count() - start, 1, path + ' warm requests');
    await post('revalidate', { object: { type: 'member-sessions', slug: 'session' } });
    await post(path, body);
    assert.equal(count() - start, 1, path + ' private update');
    await post('revalidate', { object: { type: 'episode', slug: 'test-radio' } });
    assert.notEqual(await post(path, body), results[0]);
    assert.equal(count() - start, 2, path + ' episode edit');
    console.log(
      path,
      'passed with one cold fill, no warm or account-update reads, and one edit refresh'
    );
  }
  const filters = async () => {
    const res = await fetch('http://127.0.0.1:' + port + '/api/search/filters', {
      signal: AbortSignal.timeout(10000),
    });
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.deepEqual(
      [data.genres[0].id, data.hosts[0].id, data.locations[0].id],
      ['genres', 'regular-hosts', 'locations']
    );
  };
  const start = count();
  await Promise.all(Array.from({ length: 10 }, filters));
  assert.equal(count() - start, 3, 'one cold read per filter');
  for (let i = 0; i < 10; i++) await filters();
  assert.equal(count() - start, 3, 'warm filter reads');
  for (const [type, expected] of [
    ['episode', 3],
    ['genres', 4],
    ['regular-hosts', 5],
    ['locations', 6],
  ]) {
    await post('revalidate', { resource: 'objects', event: 'edited', data: { object: { type } } });
    await filters();
    assert.equal(count() - start, expected, 'filter reads after editing ' + type);
  }
  console.log(
    'search/filters passed with three cold fills, zero warm or episode-edit reads, and one read per changed filter'
  );

  const search = async () => {
    const res = await fetch('http://127.0.0.1:' + port + '/api/search?type=episodes&q=test');
    assert.equal(res.status, 200);
    return (await res.json()).results[0].title;
  };
  const firstTitle = await search();
  const warmCount = count();
  for (const type of ['homepage', 'posts', 'videos', 'navigation', 'schedule']) {
    await post('revalidate', { object: { type } });
    assert.equal(await search(), firstTitle, 'episode search after ' + type);
  }
  assert.equal(count(), warmCount, 'unrelated changes must not trigger a search fill');
  await post('revalidate', { object: { type: 'genres' } });
  assert.notEqual(await search(), firstTitle);
  console.log(
    'Episode search stayed warm across five unrelated edits and refreshed on a genre change'
  );

  const upcomingReads = () => readFileSync(counter, 'utf8').split('U').length - 1;
  const hostReads = () => readFileSync(counter, 'utf8').split('H').length - 1;
  const hostSearch = async term => {
    const res = await fetch('http://127.0.0.1:' + port + '/api/search?type=hosts-series&q=' + term);
    assert.equal(res.status, 200);
    return (await res.json()).results;
  };
  const hostProfile = async slug =>
    (await fetch('http://127.0.0.1:' + port + '/hosts/' + slug)).text();
  const hosts = async () => {
    for (let i = 0; i < 10; i++) {
      const res = await fetch('http://127.0.0.1:' + port + '/hosts/presenter-' + i);
      assert.equal(res.status, 200);
      const html = await res.text();
      assert.match(html, /Fixture presenter/);
      assert.equal(html.includes('Future Concert'), i === 0);
    }
  };
  await hosts();
  for (const term of ['Fi', 'Fix', 'Fixt', 'Fixture', 'presenter', 'unmatched']) {
    const results = await hostSearch(term);
    assert.equal(results.length, term === 'unmatched' ? 0 : 5);
  }
  for (const slug of ['missing-one', 'missing-two', 'new-presenter']) {
    assert.doesNotMatch(await hostProfile(slug), /Fixture presenter/);
  }
  const initialDirectory = hostReads();
  const cold = upcomingReads();
  await hosts();
  assert.equal(upcomingReads(), cold, 'no warm host schedule reads');
  await post('revalidate', { object: { type: 'episode', id: 'future', slug: 'future-concert' } });
  await hosts();
  console.log('Upcoming reads over ten hosts', { cold, afterEdit: upcomingReads() - cold });
  assert.equal(cold, 1);
  assert.equal(upcomingReads() - cold, 1);

  await hostSearch('presenter');
  console.log(
    'Host reads for ten profiles, six searches and three missing slugs',
    initialDirectory,
    'additional after episode edit',
    hostReads() - initialDirectory
  );
  assert.equal(initialDirectory, 2);
  assert.equal(hostReads(), initialDirectory);
  writeFileSync(counter + '.renamed', '');
  await post('revalidate', {
    object: { type: 'regular-hosts', slug: 'new-presenter', id: 'presenter-0' },
  });
  assert.match(await hostProfile('new-presenter'), /Renamed presenter/);
  assert.doesNotMatch(await hostProfile('presenter-0'), /Fixture presenter/);
  assert.equal((await hostSearch('Renamed'))[0].slug, 'new-presenter');
  assert.equal(hostReads() - initialDirectory, 2);

  await post('revalidate', { object: { type: 'locations' } });
  await hostSearch('Renamed');
  assert.equal(hostReads() - initialDirectory, 2, 'location edit leaves title search warm');
  assert.match(await hostProfile('new-presenter'), /Renamed presenter/);
  assert.equal(hostReads() - initialDirectory, 3, 'profile refreshes for a linked location');

  const readJson = async path => {
    const response = await fetch('http://127.0.0.1:' + port + '/api/' + path);
    assert.equal(response.status, 200);
    return response.json();
  };
  const sections = count();
  for (const limit of [5, 10]) {
    const page = await readJson('for-you?view=card&genres=jazz&limit=' + limit);
    assert.equal(page.episodes[0].slug, 'test-radio');
  }
  assert.equal(count() - sections, 1, 'dashboard and recommendations share one page');
  const archive = 'hosts/presenter-0/episodes?offset=20&limit=20';
  const slim = await readJson(archive + '&view=card');
  const full = await readJson(archive);
  assert.equal(slim.shows[0].slug, 'test-radio');
  assert.equal(slim.shows[0].url, full.shows[0].url);
  assert.equal(slim.hasNext, full.hasNext);
  assert.equal(slim.total, full.total);
  assert.equal('tracklist' in full.shows[0], true);
  assert.equal('tracklist' in slim.shows[0], false);
  console.log('Dashboard reuse, host archive pagination, and original API shape passed');

  const details = () => readFileSync(counter, 'utf8').split('D').length - 1;
  const readPair = async () => {
    for (const slug of ['first-show', 'second-show']) {
      const res = await fetch('http://127.0.0.1:' + port + '/episode/' + slug);
      assert.equal(res.status, 200);
      assert.match(await res.text(), /Test Radio [0-9]+/);
    }
  };
  await readPair();
  assert.equal(details(), 2);
  for (const [object, expected] of [
    [{ type: 'episode', id: 'id-third-show', slug: 'third-show' }, 0],
    [{ type: 'episode', id: 'id-first-show', slug: 'first-show' }, 1],
    [{ type: 'episode', id: 'id-second-show', slug: 'renamed-show' }, 1],
    [{ type: 'episode', slug: 'unknown-id' }, 2],
    [{ type: 'regular-hosts' }, 2],
  ]) {
    const before = details();
    await post('revalidate', { resource: 'objects', event: 'edited', data: { object } });
    await readPair();
    assert.equal(details() - before, expected, 'episode reads after ' + JSON.stringify(object));
  }
  console.log(
    'Episode detail invalidation passed for unrelated edits, changed slugs, missing IDs, and linked hosts'
  );
  const published = counter + '.published';
  const object = { type: 'episode', id: 'id-new-show', slug: 'new-show' };
  const missing = async () => {
    const res = await fetch('http://127.0.0.1:' + port + '/episode/new-show');
    assert.equal(res.status, 200);
    return (await res.text()).includes('Episode Not Found');
  };
  const liveLink = async () => {
    const res = await fetch('http://127.0.0.1:' + port + '/api/live/current');
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.currentEvent?.showName, 'New Programme');
    return data.matchingShowSlug;
  };
  assert.equal(await liveLink(), null);
  const initial = details();
  assert.equal(await missing(), true);
  writeFileSync(published, '');
  assert.equal(await missing(), true);
  assert.equal(details(), initial + 1);
  await post('revalidate', { resource: 'objects', event: 'created', data: { object } });
  assert.equal(await missing(), false);
  assert.equal(await liveLink(), 'new-show');
  rmSync(published);
  await post('revalidate', { resource: 'objects', event: 'deleted', data: { object } });
  assert.equal(await missing(), true);
  assert.equal(details(), initial + 3);
  assert.equal(await liveLink(), null);
  const onAir = async () => {
    const res = await fetch('http://127.0.0.1:' + port + '/api/live/current');
    assert.equal(res.status, 200);
    return (await res.json()).scheduleShow?.slug;
  };
  const onAirObject = { type: 'episode', id: 'on-air', slug: 'on-air' };
  writeFileSync(counter + '.onair', '');
  assert.equal(await onAir(), undefined);
  await post('revalidate', { object: onAirObject });
  assert.equal(await onAir(), 'on-air');
  const warm = count();
  for (let i = 0; i < 10; i++) assert.equal(await onAir(), 'on-air');
  assert.equal(count(), warm, 'warm live timetable');
  rmSync(counter + '.onair');
  await post('revalidate', { object: onAirObject });
  assert.equal(await onAir(), undefined);
  console.log('Live timetable followed edits with no extra reads across ten warm requests');
  console.log('Both the episode page and live fallback link followed publication and deletion');
} finally {
  if (server.exitCode === null && !server.signalCode) {
    server.kill();
    await once(server, 'exit');
  }
  rmSync(directory, { recursive: true, force: true });
}
