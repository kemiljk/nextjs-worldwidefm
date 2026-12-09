import { createHash, randomBytes } from 'node:crypto';
import { BlobPreconditionFailedError } from '@vercel/blob';
import { readRecord, writeRecord, deleteRecord } from './soundcloud-storage';

const tokenKey = 'oauth/station.json';
type Tokens = Awaited<ReturnType<typeof exchangeSoundcloudToken>> & { refreshingUntil?: number };

export async function approvalLink() {
  const client = process.env.SOUNDCLOUD_CLIENT_ID;
  const redirect = process.env.SOUNDCLOUD_REDIRECT_URI;
  if (!client || !redirect || !process.env.SOUNDCLOUD_CLIENT_SECRET)
    throw new Error('SoundCloud application is not configured');
  const state = randomBytes(32).toString('base64url');
  const verifier = randomBytes(48).toString('base64url');
  // Older unredeemed invitations become invalid as soon as a new one is issued.
  const previous = await readRecord('oauth/invitation.json');
  await writeRecord(
    'oauth/invitation.json',
    { state, verifier, expires: Date.now() + 900000 },
    previous?.etag
  );
  const url = new URL('https://secure.soundcloud.com/authorize');
  url.search = new URLSearchParams({
    client_id: client,
    redirect_uri: redirect,
    response_type: 'code',
    state,
    code_challenge_method: 'S256',
    code_challenge: createHash('sha256').update(verifier).digest('base64url'),
  }).toString();
  return url.href;
}

export async function redeemInvitation(state: string) {
  const path = 'oauth/invitation.json';
  const invitation = await readRecord<{ state: string; verifier: string; expires: number }>(path);
  if (!invitation || invitation.value.expires <= Date.now() || invitation.value.state !== state)
    return null;
  await deleteRecord(path, invitation.etag);
  return invitation.value.verifier;
}

export async function isSoundcloudConnected() {
  if (process.env.SOUNDCLOUD_UPLOAD_ENABLED !== 'true') return false;
  return Boolean(await readRecord<Tokens>(tokenKey));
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
  const previous = await readRecord<Tokens>(tokenKey);
  await writeRecord(tokenKey, tokens, previous?.etag);
}

export async function soundcloudAccessToken(): Promise<string> {
  // Only one serverless invocation may spend the single-use refresh token.
  for (let attempt = 0; attempt < 30; attempt++) {
    const record = await readRecord<Tokens>(tokenKey);
    if (!record) throw new Error('Worldwide FM has not connected SoundCloud yet');
    const tokens = record.value;
    if (tokens.expires > Date.now() + 60000) return tokens.access;
    if ((tokens.refreshingUntil ?? 0) > Date.now()) {
      await new Promise(resolve => setTimeout(resolve, 1000));
      continue;
    }
    let lease;
    try {
      lease = await writeRecord(
        tokenKey,
        { ...tokens, refreshingUntil: Date.now() + 45000 },
        record.etag
      );
    } catch (error) {
      if (error instanceof BlobPreconditionFailedError) continue;
      throw error;
    }
    const fresh = await exchangeSoundcloudToken({
      grant_type: 'refresh_token',
      refresh_token: tokens.refresh,
    });
    await writeRecord(tokenKey, fresh, lease.etag);
    return fresh.access;
  }
  throw new Error('SoundCloud authorization is busy. Try again.');
}
