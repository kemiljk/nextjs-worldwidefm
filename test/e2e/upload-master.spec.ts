import { openUploadMaster } from './upload-page';
import { expect, test, type Page } from '@playwright/test';

async function mockEpisodeSelection(page: Page) {
  await page.route('**/api/episodes/by-date**', async route => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        episodes: [
          {
            id: 'episode-1',
            slug: 'test-episode',
            title: 'Test Episode',
            metadata: {
              broadcast_date: '2099-01-01',
              broadcast_time: '18:00',
              duration: '120',
            },
          },
        ],
      }),
    });
  });
}

test.describe('upload master reliability', () => {
  for (const endpoint of ['upload-mixcloud', 'upload-media']) {
    test(`${endpoint} loads and returns JSON for an invalid request`, async ({ request }) => {
      // Exercise the actual Next route: browser interception hides import-time crashes.
      // An empty form cannot upload audio, save an episode, or delete a Blob.
      const response = await request.post(`/api/${endpoint}`, { multipart: {} });
      expect(response.status()).toBeGreaterThanOrEqual(400);
      expect(response.headers()['content-type']).toContain('application/json');
      expect((await response.json()).error).toEqual(expect.any(String));
    });
  }

  test.beforeEach(async ({ page }) => {
    await page.route('**/api/live/current**', async route => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true, currentEvent: null, scheduleShow: null }),
      });
    });
  });

  test('surfaces a Mixcloud timeout instead of hanging forever', async ({ page }) => {
    test.setTimeout(20_000);

    await mockEpisodeSelection(page);

    await page.route('**/api/upload-mixcloud', async () => {
      await new Promise(() => {
        // Intentionally never resolves to simulate a hung serverless function.
      });
    });

    await page.route('**/api/upload-media', async route => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true, radiocultMediaId: 'rc-e2e-timeout' }),
      });
    });

    await page.route('**/api/episodes/episode-1/archive', async route => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true }),
      });
    });

    await openUploadMaster(page);
    await page.locator('#broadcast-date').fill('2099-01-01');
    await page.getByPlaceholder('Search shows on this date').fill('Test Episode');
    await page.getByText('Test Episode').click();
    await page.locator('input[type="file"]').setInputFiles({
      name: 'master.mp3',
      mimeType: 'audio/mpeg',
      buffer: Buffer.from([
        0xff, 0xfb, 0xe0, 0x40, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
        0x00,
      ]),
    });

    await page.getByRole('button', { name: 'Upload mastered audio' }).click();

    await expect(page.getByRole('status').getByText(/mixcloud: failed/i)).toBeVisible({
      timeout: 15_000,
    });
  });

  test('reports per-destination results on a mocked happy path', async ({ page }) => {
    await mockEpisodeSelection(page);

    await page.route('**/api/upload-mixcloud', async route => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ url: 'https://www.mixcloud.com/worldwidefm/test-episode/' }),
      });
    });

    await page.route('**/api/upload-media', async route => {
      const body = route.request().postData() || '';

      if (body.includes('cleanupOnly')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ success: true, cleaned: true }),
        });
        return;
      }

      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true, radiocultMediaId: 'rc-e2e-1' }),
      });
    });

    await page.route('**/api/episodes/episode-1/archive', async route => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true }),
      });
    });

    await openUploadMaster(page);
    await page.locator('#broadcast-date').fill('2099-01-01');
    await page.getByPlaceholder('Search shows on this date').fill('Test Episode');
    await page.getByText('Test Episode').click();
    await page.locator('input[type="file"]').setInputFiles({
      name: 'master.mp3',
      mimeType: 'audio/mpeg',
      buffer: Buffer.from([
        0xff, 0xfb, 0xe0, 0x40, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
        0x00,
      ]),
    });

    await page.getByRole('button', { name: 'Upload mastered audio' }).click();

    await expect(page.getByText(/mastered audio uploaded and episode updated/i)).toBeVisible({
      timeout: 15_000,
    });
    await expect(page.getByRole('status').getByText('Mixcloud: uploaded')).toBeVisible();
    await expect(page.getByRole('status').getByText('RadioCult: uploaded')).toBeVisible();
  });

  test('keeps the selected show and file visible when both destinations fail', async ({ page }) => {
    await mockEpisodeSelection(page);

    await page.route('**/api/upload-mixcloud', async route => {
      await route.fulfill({
        status: 502,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'Mixcloud unavailable' }),
      });
    });

    await page.route('**/api/upload-media', async route => {
      await route.fulfill({
        status: 502,
        contentType: 'application/json',
        body: JSON.stringify({ success: false, error: 'RadioCult unavailable' }),
      });
    });

    let archivePatchCalled = false;
    await page.route('**/api/episodes/episode-1/archive', async route => {
      archivePatchCalled = true;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true }),
      });
    });

    await openUploadMaster(page);
    await page.locator('#broadcast-date').fill('2099-01-01');
    await page.getByPlaceholder('Search shows on this date').fill('Test Episode');
    await page.getByText('Test Episode').click();
    await page.locator('input[type="file"]').setInputFiles({
      name: 'master.mp3',
      mimeType: 'audio/mpeg',
      buffer: Buffer.from([0xff, 0xfb, 0xe0, 0x40]),
    });

    await page.getByRole('button', { name: 'Upload mastered audio' }).click();

    await expect(
      page.getByLabel('Notifications alt+T').getByText(/mixcloud: failed \(mixcloud unavailable\)/i)
    ).toBeVisible();
    await expect(page.getByText('Test Episode', { exact: true })).toBeVisible();
    await expect(page.getByText('master.mp3', { exact: true })).toBeVisible();
    await expect(page).toHaveURL(/\/upload-master$/);
    expect(archivePatchCalled).toBe(false);
    await page.locator('input[type="file"]').setInputFiles({
      name: 'replacement.mp3',
      mimeType: 'audio/mpeg',
      buffer: Buffer.from([0xff, 0xfb, 0xe0, 0x40]),
    });
    // The retained file notice persists independently of the new upload's progress.
    await expect(page.locator('[role="status"][aria-live="polite"]')).toBeEmpty();
    await expect(page.getByRole('link', { name: 'Open retained audio' })).toBeVisible();
    await expect(page.getByText('Ready to upload')).toBeVisible();
  });
  test('shows readable failures when both routes return server HTML', async ({ page }) => {
    await mockEpisodeSelection(page);
    for (const endpoint of ['upload-mixcloud', 'upload-media']) {
      await page.route(`**/api/${endpoint}`, route =>
        route.fulfill({
          status: 500,
          contentType: 'text/html',
          body: '<!DOCTYPE html><html><body>Internal deployment details</body></html>',
        })
      );
    }
    await openUploadMaster(page);
    await page.locator('#broadcast-date').fill('2099-01-01');
    await page.getByPlaceholder('Search shows on this date').fill('Test Episode');
    await page.getByText('Test Episode').click();
    await page.locator('input[type="file"]').setInputFiles({
      name: 'master.mp3',
      mimeType: 'audio/mpeg',
      buffer: Buffer.from([0xff, 0xfb, 0xe0, 0x40]),
    });
    await page.getByRole('button', { name: 'Upload mastered audio' }).click();
    const status = page.getByRole('status');
    await expect(status.getByText(/Mixcloud: failed.*HTTP 500/)).toBeVisible();
    await expect(status.getByText(/RadioCult: failed.*HTTP 500/)).toBeVisible();
    await expect(page.locator('body')).not.toContainText('DOCTYPE');
    await expect(page.locator('body')).not.toContainText('Internal deployment details');
    await expect(page.getByText('master.mp3', { exact: true })).toBeVisible();
  });

  test('shows Mixcloud failure while RadioCult is still uploading', async ({ page }) => {
    await mockEpisodeSelection(page);
    await page.route('**/api/upload-mixcloud', route =>
      route.fulfill({
        status: 502,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'Mixcloud unavailable' }),
      })
    );
    await page.route('**/api/upload-media', async () => {
      await new Promise(() => {});
    });
    await openUploadMaster(page);
    await page.locator('#broadcast-date').fill('2099-01-01');
    await page.getByPlaceholder('Search shows on this date').fill('Test Episode');
    await page.getByText('Test Episode').click();
    await page.locator('input[type="file"]').setInputFiles({
      name: 'master.mp3',
      mimeType: 'audio/mpeg',
      buffer: Buffer.from([0xff, 0xfb, 0xe0, 0x40]),
    });
    await page.getByRole('button', { name: 'Upload mastered audio' }).click();
    await expect(
      page.getByRole('status').getByText('Mixcloud: failed (Mixcloud unavailable)')
    ).toBeVisible();
    await expect(page.getByRole('button', { name: 'Uploading to RadioCult...' })).toBeDisabled();
    await expect(page.getByRole('status').getByText(/RadioCult: failed/)).toBeVisible();
    await expect(page.getByText('master.mp3', { exact: true })).toBeVisible();
  });
});
