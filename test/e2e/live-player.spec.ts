import { test, expect } from './returning-visitor';

declare global {
  interface Window {
    __socketHandlers: Record<string, (data?: unknown) => void>;
    __emitPlayerMetadata: (data: unknown) => void;
    __playCount: number;
    __pauseCount: number;
    __loadCount: number;
    pendingArtworkCount: () => number;
    releaseArtwork: () => void;
    io: () => {
      on: (event: string, callback: (data?: unknown) => void) => void;
      disconnect: () => void;
      readyState?: number;
    };
  }
}
const installSocketStub = () => {
  window.__socketHandlers = {};
  window.io = () => ({
    on: (event: string, callback: (data?: unknown) => void) => {
      window.__socketHandlers[event] = callback;
      if (event === 'connect') {
        setTimeout(() => callback(), 0);
      }
    },
    disconnect: () => {},
    readyState: 1,
  });
  window.__emitPlayerMetadata = (data: unknown) => {
    const handler = window.__socketHandlers?.['player-metadata'];
    if (handler) handler(data);
  };
};

const installMediaStubs = () => {
  window.__playCount = 0;
  window.__pauseCount = 0;
  window.__loadCount = 0;

  const originalPause = HTMLMediaElement.prototype.pause;

  HTMLMediaElement.prototype.pause = function () {
    window.__pauseCount += 1;
    return originalPause.call(this);
  };

  HTMLMediaElement.prototype.load = function () {
    window.__loadCount += 1;
  };
};

test.beforeEach(async ({ page }) => {
  await page.addInitScript(installSocketStub);
  await page.addInitScript(installMediaStubs);

  await page.route('**/api/live/current', route =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        success: false,
        currentEvent: null,
        matchingShowSlug: null,
        isLive: false,
      }),
    })
  );
});

test('plays without metadata and shows generic label', async ({ page }) => {
  await page.addInitScript(() => {
    HTMLMediaElement.prototype.play = function () {
      window.__playCount += 1;
      this.dispatchEvent(new Event('playing'));
      return Promise.resolve();
    };
  });

  await page.goto('/');

  const label = page.getByTestId('live-player-label');
  await expect(label).toHaveText(/live stream/i);
  // No show is on air, so the red "Live" indicator must not be shown.
  await expect(page.getByTestId('live-player-live-indicator')).toHaveCount(0);

  const toggle = page.getByTestId('live-player-toggle');
  await toggle.click();

  await expect(toggle).toHaveAttribute('data-state', 'playing');
  await expect(page.getByTestId('live-player-fallback-link')).toHaveCount(0);

  const playCount = await page.evaluate(() => window.__playCount);
  expect(playCount).toBe(1);
});

test('shows fallback link on playback failure', async ({ page }) => {
  await page.addInitScript(() => {
    HTMLMediaElement.prototype.play = function () {
      window.__playCount += 1;
      const error = new Error('NotAllowedError');
      error.name = 'NotAllowedError';
      return Promise.reject(error);
    };
  });

  await page.goto('/');

  const toggle = page.getByTestId('live-player-toggle');
  await toggle.click();

  const fallback = page.getByTestId('live-player-fallback-link');
  await expect(fallback).toBeVisible();
  await expect(fallback).toHaveAttribute('href', 'https://example.com/stream');
  await expect(toggle).toHaveAttribute('data-state', 'paused');
});

test('metadata updates do not pause playback', async ({ page }) => {
  await page.addInitScript(() => {
    HTMLMediaElement.prototype.play = function () {
      window.__playCount += 1;
      this.dispatchEvent(new Event('playing'));
      return Promise.resolve();
    };
  });

  await page.goto('/');

  const toggle = page.getByTestId('live-player-toggle');
  await toggle.click();
  await expect(toggle).toHaveAttribute('data-state', 'playing');

  await page.evaluate(() => {
    window.__pauseCount = 0;
  });

  await page.evaluate(() => {
    window.__emitPlayerMetadata({
      content: { name: 'Test Show', artist: 'Test Artist' },
      metadata: { title: 'Track' },
    });
  });

  const label = page.getByTestId('live-player-label');
  await expect(label).toHaveText(/test show/i);
  await expect(page.getByTestId('live-player-live-indicator')).toBeVisible();

  const pauseCount = await page.evaluate(() => window.__pauseCount);
  expect(pauseCount).toBe(0);
  await expect(toggle).toHaveAttribute('data-state', 'playing');
});

test('a new programme does not restart a stream the listener paused', async ({ page }) => {
  await page.addInitScript(() => {
    HTMLMediaElement.prototype.play = function () {
      window.__playCount += 1;
      this.dispatchEvent(new Event('playing'));
      return Promise.resolve();
    };
  });

  await page.goto('/');
  const toggle = page.getByTestId('live-player-toggle');

  await toggle.click();
  await expect(toggle).toHaveAttribute('data-state', 'playing');
  await toggle.click();
  await expect(toggle).toHaveAttribute('data-state', 'paused');

  const playCountBeforeChange = await page.evaluate(() => window.__playCount);
  await page.evaluate(() => {
    window.__emitPlayerMetadata({
      content: { name: 'The Next Programme', artist: 'New Presenter' },
      metadata: { title: 'New Programme' },
    });
  });

  await expect(page.getByTestId('live-player-label')).toHaveText(/the next programme/i);
  await expect(toggle).toHaveAttribute('data-state', 'paused');
  expect(await page.evaluate(() => window.__playCount)).toBe(playCountBeforeChange);
});

test('a polled schedule change does not restart a paused stream', async ({ page }) => {
  await page.clock.install();
  let currentShow = 'First Programme';
  await page.unroute('**/api/live/current');
  await page.route('**/api/live/current', route =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        success: true,
        scheduleShow: { name: currentShow, url: '/schedule', slug: null },
      }),
    })
  );
  await page.addInitScript(() => {
    HTMLMediaElement.prototype.play = function () {
      window.__playCount += 1;
      this.dispatchEvent(new Event('playing'));
      return Promise.resolve();
    };
  });

  await page.goto('/');
  const toggle = page.getByTestId('live-player-toggle');
  await expect(page.getByTestId('live-player-label')).toHaveText(/first programme/i);
  await toggle.click();
  await toggle.click();
  await expect(toggle).toHaveAttribute('data-state', 'paused');
  const playCountBeforeChange = await page.evaluate(() => window.__playCount);

  currentShow = 'Second Programme';
  await page.clock.fastForward('02:01');
  await expect(page.getByTestId('live-player-label')).toHaveText(/second programme/i);
  await expect(toggle).toHaveAttribute('data-state', 'paused');
  expect(await page.evaluate(() => window.__playCount)).toBe(playCountBeforeChange);
});

test('slow connection shows loading state before playing', async ({ page }) => {
  await page.addInitScript(() => {
    HTMLMediaElement.prototype.play = function () {
      window.__playCount += 1;
      return new Promise<void>(resolve => {
        setTimeout(() => {
          this.dispatchEvent(new Event('playing'));
          resolve();
        }, 1200);
      });
    };
  });

  await page.goto('/');

  const toggle = page.getByTestId('live-player-toggle');
  await toggle.click();

  await expect(toggle).toHaveAttribute('data-loading', 'true');
  await expect(toggle).toHaveAttribute('data-loading', 'false');
});

test('the live indicator is hidden while the playlist is playing', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => {
    window.__emitPlayerMetadata({
      content: { name: 'WWFM Playlist' },
      metadata: { title: 'Track' },
    });
  });

  await expect(page.getByTestId('live-player-label')).toHaveText(/check out our schedule/i);
  await expect(page.getByTestId('live-player-live-indicator')).toHaveCount(0);
});
