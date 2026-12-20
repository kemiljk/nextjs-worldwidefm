import type { Page } from '@playwright/test';

export async function visitHomepage(page: Page) {
  // A scheduled CMS announcement can open after hydration and block the navigation.
  const announcement = page.getByTestId('homepage-announcement');
  await page.addLocatorHandler(announcement, async () => {
    await announcement.getByRole('button', { name: 'Close', exact: true }).click();
  });
  await page.goto('/');
}
