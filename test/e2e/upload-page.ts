import type { Page } from '@playwright/test';

export async function openUploadMaster(page: Page) {
  // The player hydrates separately. Wait for the form's own fetchFormHosts action.
  const mounted = page.waitForRequest(
    request =>
      new URL(request.url()).pathname === '/upload-master' && !!request.headers()['next-action']
  );
  await page.goto('/upload-master');
  await mounted;
}
