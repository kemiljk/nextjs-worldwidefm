import type { Page } from '@playwright/test';

export async function openUploadMaster(page: Page) {
  // Let the form's initial server action finish before editing the controlled date input.
  const hosts = page.waitForResponse(
    response =>
      new URL(response.url()).pathname === '/upload-master' &&
      !!response.request().headers()['next-action']
  );
  await page.goto('/upload-master');
  await (await hosts).finished();
}
