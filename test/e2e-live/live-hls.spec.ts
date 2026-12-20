import { visitHomepage } from './homepage';
import { expect, test, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

declare global {
  interface Window {
    liveAudio: HTMLAudioElement;
  }
}

// Run with playwright.live.config.ts, ffmpeg and the two public stream URLs.
// Chromium decodes real local audio. No fixture opens a station session.
const master = process.env.NEXT_PUBLIC_RADIOCULT_HLS_URL;
const direct = process.env.NEXT_PUBLIC_RADIOCULT_STREAM_URL;
test.skip(!master || !direct, 'Requires the HLS and fallback URLs');
const headers = { 'Access-Control-Allow-Origin': '*' };
let fixtures: string;

test.beforeAll(() => {
  fixtures = mkdtempSync(join(tmpdir(), 'wwfm-playback-'));
  const tone = ['-loglevel', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=24'];
  execFileSync('ffmpeg', [...tone, '-c:a', 'libmp3lame', join(fixtures, 'tone.mp3')]);
  // An unchanging live playlist lets us test a real buffer underrun.
  execFileSync('ffmpeg', [
    ...tone,
    '-c:a',
    'aac',
    '-f',
    'hls',
    '-hls_time',
    '4',
    '-hls_list_size',
    '0',
    '-hls_flags',
    'omit_endlist',
    join(fixtures, 'tone.m3u8'),
  ]);
});

test.afterAll(() => {
  if (fixtures) rmSync(fixtures, { recursive: true, force: true });
});

async function prepare(page: Page, mode: 'fail' | 'freeze' | 'pending') {
  const requests: string[] = [];
  await page.addInitScript(() => {
    Object.assign(window, { io: () => ({ on() {}, off() {}, disconnect() {} }) });
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () {
      if (this instanceof HTMLAudioElement) window.liveAudio = this;
      return play.call(this);
    };
  });
  await page.route('**/api/live/current', route =>
    route.fulfill({
      json: { success: true, scheduleShow: { name: 'Test show', url: '/schedule' } },
    })
  );
  await page.route('https://www.mixcloud.com/widget/**', route =>
    route.fulfill({ contentType: 'text/html', body: 'Archive fixture' })
  );
  await page.route(direct!, route => {
    requests.push('mp3');
    return route.fulfill({ headers, contentType: 'audio/mpeg', path: join(fixtures, 'tone.mp3') });
  });
  await page.route(master!, async route => {
    requests.push('master');
    if (mode === 'fail') return route.fulfill({ headers, status: 404 });
    if (mode === 'pending') return; // Deliberately hang until the player cancels the request.
    return route.fulfill({
      headers,
      contentType: 'application/vnd.apple.mpegurl',
      body: '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=128000,CODECS="mp4a.40.2"\ntone.m3u8\n',
    });
  });
  await page.route(new URL('tone.m3u8', master!).href, route => {
    requests.push('playlist');
    return route.fulfill({
      headers,
      contentType: 'application/vnd.apple.mpegurl',
      path: join(fixtures, 'tone.m3u8'),
    });
  });
  await page.route(new URL('tone*.ts', master!).href, async route => {
    const file = new URL(route.request().url()).pathname.split('/').pop()!;
    if (file === 'tone5.ts') {
      requests.push('delayed segment');
      await new Promise(resolve => setTimeout(resolve, 2300));
    }
    return route.fulfill({ headers, contentType: 'video/mp2t', path: join(fixtures, file) });
  });
  await visitHomepage(page);
  await expect(page.getByTestId('live-player-label')).toHaveText('Test show');
  // The dev server loads hls.js asynchronously. Clicking before it arrives is
  // intentionally allowed to start MP3, so wait for the client module here.
  await page.waitForFunction(() =>
    performance.getEntriesByType('resource').some(r => r.name.includes('hls_js'))
  );
  expect(requests).toEqual([]);
  const toggle = page.getByTestId('live-player-toggle');
  await toggle.click();
  await expect.poll(() => requests[0]).toBe('master');
  return { requests, toggle };
}

for (const mode of ['fail', 'freeze'] as const) {
  test(`HLS ${mode} recovers to advancing MP3`, async ({ page }) => {
    const { requests, toggle } = await prepare(page, mode);
    if (mode === 'freeze') {
      await page.waitForFunction(() => window.liveAudio.currentTime > 16);
      expect(requests).toContain('delayed segment');
      expect(requests).not.toContain('mp3');
      expect(requests.filter(name => name === 'playlist').length).toBeGreaterThan(1);
    }
    await page.waitForFunction(url => {
      const audio: HTMLAudioElement = window.liveAudio;
      return audio.src === url && audio.currentTime > 0.25;
    }, direct);
    await expect(toggle).toHaveAttribute('data-loading', 'false');
    await expect(toggle).toHaveAttribute('data-state', 'playing');
    expect(requests.filter(name => name === 'master')).toHaveLength(1);
  });
}

for (const action of ['pause', 'archive'] as const) {
  test(`${action} cancels pending live playback without a restart`, async ({ page }) => {
    const { requests, toggle } = await prepare(page, 'pending');
    if (action === 'pause') await toggle.click();
    else await page.locator('main button[aria-label^="Play "]').first().click();
    await expect(toggle).toHaveAttribute('data-state', 'paused');
    await expect(toggle).toHaveAttribute('data-loading', 'false');
    await page.waitForTimeout(9000); // Outlast the eight-second startup watchdog.
    expect(requests).toEqual(['master']);
    expect(await page.evaluate(() => window.liveAudio.paused)).toBe(true);
  });
}
