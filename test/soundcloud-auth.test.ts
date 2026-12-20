import { afterEach, expect, it, mock, spyOn } from 'bun:test';
import {
  connectSoundcloud,
  approvalLink,
  redeemInvitation,
  soundcloudAccessToken,
} from '@/lib/soundcloud-auth';
import { BlobPreconditionFailedError } from '@vercel/blob';
const records = new Map<string, { value: unknown; etag: string }>();
let version = 0;
mock.module('@/lib/soundcloud-storage', () => ({
  readRecord: async (path: string) => records.get(path) ?? null,
  writeRecord: async (path: string, value: unknown, etag?: string) => {
    if (records.get(path)?.etag !== etag) throw new BlobPreconditionFailedError();
    const result = { value, etag: String(++version) };
    records.set(path, result);
    return result;
  },
  deleteRecord: async (path: string, etag: string) => {
    if (records.get(path)?.etag !== etag) throw new BlobPreconditionFailedError();
    records.delete(path);
  },
}));
const env = {
  SOUNDCLOUD_CLIENT_ID: 'client',
  SOUNDCLOUD_CLIENT_SECRET: 'secret',
  SOUNDCLOUD_REDIRECT_URI: 'https://example.test/api/soundcloud/callback',
};
const saved = Object.fromEntries(Object.keys(env).map(key => [key, process.env[key]]));
afterEach(() => {
  records.clear();
  mock.restore();
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});
const returned = { access_token: 'access', refresh_token: 'refresh', expires_in: 3600 };
it.each(['worldwide-fm', 'other'])('checks %s before saving station credentials', async account => {
  Object.assign(process.env, env);
  spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce(Response.json(returned))
    .mockResolvedValueOnce(Response.json({ permalink: account }));
  const result = connectSoundcloud('code', 'verifier');
  if (account === 'worldwide-fm') await result;
  else await expect(result).rejects.toThrow('worldwide-fm');
  expect(records.has('oauth/station.json')).toBe(account === 'worldwide-fm');
});
it('replaces and redeems an approval link exactly once', async () => {
  Object.assign(process.env, env);
  const state = async () => new URL(await approvalLink()).searchParams.get('state')!;
  const first = await state();
  const second = await state();
  expect(await redeemInvitation(first)).toBeNull();
  expect(await redeemInvitation(second)).toBeTruthy();
  expect(await redeemInvitation(second)).toBeNull();
});
it('serializes competing refreshes and persists the replacement before returning', async () => {
  Object.assign(process.env, env);
  records.set('oauth/station.json', { etag: 'old', value: { expires: 0, refresh: 'old' } });
  const exchange = spyOn(globalThis, 'fetch').mockResolvedValueOnce(Response.json(returned));
  expect(await Promise.all([soundcloudAccessToken(), soundcloudAccessToken()])).toEqual([
    'access',
    'access',
  ]);
  expect(exchange).toHaveBeenCalledTimes(1);
  expect(records.get('oauth/station.json')?.value).toMatchObject({ refresh: 'refresh' });
});
