import { loadEnvConfig } from '@next/env';
import { defineConfig, devices } from '@playwright/test';

// Artwork and episode tests need published content. Keep credentials server-side.
loadEnvConfig(process.cwd());
const readKey = process.env.COSMIC_READ_KEY || process.env.NEXT_PUBLIC_COSMIC_READ_KEY;
const bucket = process.env.NEXT_PUBLIC_COSMIC_BUCKET_SLUG;

export default defineConfig({
  testDir: './test/e2e',
  timeout: 60_000,
  expect: {
    timeout: 10_000,
  },
  webServer: {
    command: 'bun run dev -- --hostname 127.0.0.1 --port 3000',
    url: 'http://127.0.0.1:3000',
    reuseExistingServer: !process.env.CI,
    env: {
      NEXT_PUBLIC_COSMIC_BUCKET_SLUG: bucket && readKey ? bucket : 'e2e-test',
      COSMIC_READ_KEY: bucket && readKey ? readKey : 'e2e-test',
      NEXT_PUBLIC_COSMIC_READ_KEY: 'e2e-test',
      COSMIC_WRITE_KEY: '',
      BLOB_READ_WRITE_TOKEN: '',
      GOOGLE_DRIVE_PRIVATE_KEY: '',
      MIXCLOUD_ACCESS_TOKEN: '',
      RADIOCULT_SECRET_KEY: '',
      RESEND_API_KEY: '',
      STRIPE_SECRET_KEY: '',
      NEXT_PUBLIC_RADIOCULT_HLS_URL: '', // Exercise the direct path regardless of .env.local.
      NEXT_PUBLIC_RADIOCULT_STREAM_URL: 'https://example.com/stream',
      NEXT_PUBLIC_RADIOCULT_STATION_ID: 'test-station',
      NEXT_PUBLIC_RADIOCULT_PUBLISHABLE_KEY: 'test-key',
      // Allow the three-second programme boundary to fire before the next poll.
      NEXT_PUBLIC_LIVE_CURRENT_POLL_MS: '5000',
      NEXT_PUBLIC_E2E_FAKE_BLOB_URL:
        'https://example.public.blob.vercel-storage.com/media/master.mp3',
      NEXT_PUBLIC_E2E_UPLOAD_CLIENT_TIMEOUT_MS: '3000',
    },
  },
  use: {
    baseURL: 'http://127.0.0.1:3000',
    trace: 'on-first-retry',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
    {
      name: 'firefox',
      use: { ...devices['Desktop Firefox'] },
    },
    {
      name: 'webkit',
      use: { ...devices['Desktop Safari'] },
    },
  ],
});
