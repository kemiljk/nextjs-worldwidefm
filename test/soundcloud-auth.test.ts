import { afterEach, expect, it, mock, spyOn } from 'bun:test';
import { connectSoundcloud, soundcloudAccessToken } from '@/lib/soundcloud-auth';

const env = {
  SOUNDCLOUD_CLIENT_ID: 'client',
  SOUNDCLOUD_CLIENT_SECRET: 'secret',
  SOUNDCLOUD_REDIRECT_URI: 'https://example.test/api/soundcloud/callback',
  SOUNDCLOUD_REDIS_REST_URL: 'https://store.test',
  SOUNDCLOUD_REDIS_REST_TOKEN: 'test',
};
const previous = Object.fromEntries(Object.keys(env).map(key => [key, process.env[key]]));
afterEach(() => {
  mock.restore();
  for (const [key, value] of Object.entries(previous)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});
const returned = { access_token: 'access', refresh_token: 'refresh', expires_in: 3600 };

it.each(['worldwide-fm', 'different-account'])(
  'verifies the approving account before persisting credentials (%s)',
  async account => {
    Object.assign(process.env, env);
    const fetcher = spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(Response.json(returned))
      .mockResolvedValueOnce(Response.json({ permalink: account }))
      .mockResolvedValueOnce(Response.json({ result: 'OK' }));
    const attempt = connectSoundcloud('code', 'verifier');
    if (account === 'worldwide-fm') {
      await attempt;
      expect(JSON.parse(String(fetcher.mock.calls[2][1]?.body)).slice(0, 2)).toEqual([
        'SET',
        'wwfm:soundcloud:tokens',
      ]);
    } else {
      await expect(attempt).rejects.toThrow('worldwide-fm');
      expect(fetcher).toHaveBeenCalledTimes(2);
    }
    expect((fetcher.mock.calls[0][1]?.body as URLSearchParams).get('code_verifier')).toBe(
      'verifier'
    );
  }
);
it('stores rotated credentials before returning the renewed access token', async () => {
  Object.assign(process.env, env);
  let record = JSON.stringify({ access: 'old', refresh: 'old-refresh', expires: 0 });
  const fetcher = spyOn(globalThis, 'fetch').mockImplementation(async (url, opts) => {
    if (url === 'https://secure.soundcloud.com/oauth/token') {
      expect((opts!.body as URLSearchParams).get('refresh_token')).toBe('old-refresh');
      return Response.json(returned);
    }
    const cmd = JSON.parse(String(opts!.body));
    if (cmd[0] === 'GET') return Response.json({ result: record });
    if (cmd[0] === 'EVAL' && cmd[3] === 'wwfm:soundcloud:tokens') record = cmd[5];
    return Response.json({ result: 'OK' });
  });
  expect(await soundcloudAccessToken()).toBe('access');
  expect(JSON.parse(record).refresh).toBe('refresh');
  expect(await soundcloudAccessToken()).toBe('access');
  expect(
    fetcher.mock.calls.filter(([url]) => url === 'https://secure.soundcloud.com/oauth/token')
  ).toHaveLength(1);
});
