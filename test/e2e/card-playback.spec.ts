import { expect, test } from './returning-visitor';

test('compact homepage cards keep navigation and archive playback working', async ({ page }) => {
  await page.addInitScript(() => {
    (window as any).io = () => ({ on() {}, disconnect() {} });
  });
  await page.route('**/api/live/current', route =>
    route.fulfill({ json: { success: true, currentEvent: null, scheduleShow: null } })
  );
  await page.route('https://www.mixcloud.com/widget/**', route =>
    route.fulfill({ contentType: 'text/html', body: '<html><body>Player fixture</body></html>' })
  );
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  // Featured cards stream in separately and can move in the document order.
  const play = page.getByTestId('show-card-play').first();
  await play.scrollIntoViewIfNeeded();
  await expect(play).toHaveAccessibleName(/^Play .+/);
  await expect(play.locator('xpath=ancestor::a')).toHaveCount(0);
  const episodeLink = play.locator('../..').locator(':scope > a');
  await episodeLink.focus();
  await page.keyboard.press('Tab');
  await expect(play).toBeFocused();
  await expect(play.locator('..')).toHaveCSS('opacity', '1');
  await expect(episodeLink).toHaveAttribute('href', /\/episode\/.+/);
  await play.click();
  const player = page.locator('iframe[src*="mixcloud.com/widget"]');
  await expect(player).toBeVisible();
  const source = new URL((await player.getAttribute('src'))!);
  expect(source.searchParams.get('feed')).toMatch(/worldwidefm/i);
  await expect(page).toHaveURL(/\/$/);
});

test('interactive episode browsing uses the server without browser Cosmic reads', async ({
  page,
}) => {
  const cosmicReads: string[] = [];
  page.on('request', request => {
    if (/api\.cosmicjs\.com/.test(request.url())) cosmicReads.push(request.url());
  });
  await page.addInitScript(() => {
    (window as any).io = () => ({ on() {}, disconnect() {} });
  });
  await page.route('**/api/live/current', route =>
    route.fulfill({ json: { success: true, currentEvent: null, scheduleShow: null } })
  );
  const action = page.waitForResponse(
    response =>
      response.request().method() === 'POST' && !!response.request().headers()['next-action']
  );
  await page.goto('/shows?type=episodes&searchTerm=gilles', { waitUntil: 'domcontentloaded' });
  expect((await action).status()).toBe(200);
  await expect(
    page.locator('main .aspect-square > .card-play-control > button').first()
  ).toBeAttached();
  expect(cosmicReads).toEqual([]);
});

test('search communicates the active type and returns focus to its opener', async ({ page }) => {
  await page.goto('/');
  const trigger = page.getByRole('button', { name: 'Open search' });
  await trigger.focus();
  await trigger.press('Enter');
  const dialog = page.getByRole('dialog');
  const editorial = dialog.getByRole('button', { name: 'Editorial', exact: true });
  await editorial.click();
  await expect(editorial).toHaveAttribute('aria-pressed', 'true');
  await expect(dialog.getByRole('button', { name: 'Latest Shows' })).toHaveAttribute(
    'aria-pressed',
    'false'
  );
  await page.keyboard.press('Escape');
  await expect(trigger).toBeFocused();
});

test.describe('touch controls', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, reducedMotion: 'reduce' });
  test('playback is visible without hover and Discord is in the menu', async ({ page }) => {
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('main .card-play-control').first()).toHaveCSS('opacity', '1');
    const live = page.getByTestId('live-player-toggle');
    await expect(live).toHaveCSS('width', '44px');
    await expect(live).toHaveCSS('height', '44px');
    const discord = page.getByRole('link', { name: 'Chat on Discord' });
    await expect(discord).toHaveCount(0);
    await page.getByRole('button', { name: 'Open menu' }).tap();
    await expect(discord).toBeVisible();
    await expect(page.getByRole('dialog').getByRole('link', { name: /discord/i })).toHaveCount(1);
  });
});

test('narrow windows keep playback visible even with a mouse', async ({ page }) => {
  await page.setViewportSize({ width: 393, height: 852 });
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await expect(page.locator('main .card-play-control').first()).toHaveCSS('opacity', '1');
});

test('a selected genre can be removed with the keyboard', async ({ page }) => {
  await page.route('**/api/search/filters', route =>
    route.fulfill({
      json: { genres: [{ id: 'jazz', title: 'Jazz', slug: 'jazz' }], locations: [], hosts: [] },
    })
  );
  await page.route('**/api/search?*', route =>
    route.fulfill({ json: { results: [], hasNext: false } })
  );
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: 'Open search' }).click();
  const dialog = page.getByRole('dialog').first();
  await dialog.getByRole('button', { name: 'Latest Shows' }).click();
  await dialog.getByRole('combobox', { name: 'Genres' }).click();
  await page.getByRole('option', { name: 'Jazz' }).click();
  await page.keyboard.press('Escape');
  const remove = dialog.getByRole('button', { name: 'Remove Jazz filter' });
  await expect(remove).toBeVisible();
  await remove.press('Enter');
  await expect(remove).toHaveCount(0);
  await expect(dialog.getByRole('combobox', { name: 'Genres' })).toBeVisible();
});
