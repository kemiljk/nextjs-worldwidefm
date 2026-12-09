import { randomUUID } from 'node:crypto';

export async function soundcloudStore<T>(...command: (string | number)[]): Promise<T> {
  const endpoint = process.env.SOUNDCLOUD_REDIS_REST_URL || process.env.KV_REST_API_URL;
  const token = process.env.SOUNDCLOUD_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
  if (!endpoint || !token) throw new Error('SoundCloud storage is not configured');
  const response = await fetch(endpoint, {
    method: 'POST',
    cache: 'no-store',
    redirect: 'error',
    signal: AbortSignal.timeout(10000),
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(command),
  });
  if (!response.ok) throw new Error('SoundCloud storage is unavailable');
  const data = await response.json();
  if (data.error) throw new Error('SoundCloud storage command failed');
  return data.result;
}

export async function exchangeSoundcloudToken(fields: Record<string, string>) {
  const client_id = process.env.SOUNDCLOUD_CLIENT_ID;
  const client_secret = process.env.SOUNDCLOUD_CLIENT_SECRET;
  if (!client_id || !client_secret)
    throw new Error('SoundCloud application credentials are missing');
  const response = await fetch('https://secure.soundcloud.com/oauth/token', {
    method: 'POST',
    cache: 'no-store',
    signal: AbortSignal.timeout(15000),
    body: new URLSearchParams({ client_id, client_secret, ...fields }),
  });
  if (!response.ok) throw new Error(`SoundCloud authorization failed (HTTP ${response.status})`);
  const data = await response.json();
  if (!data.access_token || !data.refresh_token || !(data.expires_in > 0))
    throw new Error('SoundCloud returned incomplete credentials');
  return {
    access: String(data.access_token),
    refresh: String(data.refresh_token),
    expires: Date.now() + data.expires_in * 1000,
  };
}

const tokenKey = 'wwfm:soundcloud:tokens';

export async function connectSoundcloud(code: string, verifier: string) {
  const tokens = await exchangeSoundcloudToken({
    grant_type: 'authorization_code',
    code,
    code_verifier: verifier,
    redirect_uri: process.env.SOUNDCLOUD_REDIRECT_URI!,
  });
  const me = await fetch('https://api.soundcloud.com/me', {
    headers: { Authorization: `OAuth ${tokens.access}` },
    cache: 'no-store',
    signal: AbortSignal.timeout(15000),
  });
  if (!me.ok || (await me.json()).permalink !== 'worldwide-fm')
    throw new Error('Approve using the worldwide-fm account');
  await soundcloudStore('SET', tokenKey, JSON.stringify(tokens));
}

export async function soundcloudAccessToken(): Promise<string> {
  // Only one serverless invocation may spend the single-use refresh token.
  for (let attempt = 0; attempt < 30; attempt++) {
    const raw = await soundcloudStore<string | null>('GET', tokenKey);
    if (!raw) throw new Error('Worldwide FM has not connected SoundCloud yet');
    const tokens = JSON.parse(raw);
    if (tokens.expires > Date.now() + 60000) return tokens.access;
    const lock = randomUUID();
    const key = tokenKey + ':refresh';
    if (await soundcloudStore('SET', key, lock, 'NX', 'EX', 45)) {
      try {
        if ((await soundcloudStore('GET', tokenKey)) !== raw) continue;
        const fresh = await exchangeSoundcloudToken({
          grant_type: 'refresh_token',
          refresh_token: tokens.refresh,
        });
        await soundcloudStore(
          'EVAL',
          "if redis.call('GET',KEYS[1]) == ARGV[1] then return redis.call('SET',KEYS[1],ARGV[2]) end",
          1,
          tokenKey,
          raw,
          JSON.stringify(fresh)
        );
      } finally {
        await soundcloudStore(
          'EVAL',
          "if redis.call('GET',KEYS[1]) == ARGV[1] then return redis.call('DEL',KEYS[1]) end",
          1,
          key,
          lock
        );
      }
    } else await new Promise(resolve => setTimeout(resolve, 750));
  }
  throw new Error('SoundCloud authorization is busy. Try again.');
}
