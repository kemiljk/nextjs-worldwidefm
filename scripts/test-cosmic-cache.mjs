// Run after next build. Count actual requests at the fetch boundary, independently of Next's logs.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { mkdtempSync, writeFileSync, statSync, rmSync } from 'node:fs';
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
} finally {
  if (server.exitCode === null && !server.signalCode) {
    server.kill();
    await once(server, 'exit');
  }
  rmSync(directory, { recursive: true, force: true });
}
