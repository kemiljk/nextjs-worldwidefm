import { createHash, randomBytes } from 'node:crypto';
import { soundcloudStore } from '../lib/soundcloud-auth';

async function main() {
  const client = process.env.SOUNDCLOUD_CLIENT_ID;
  const redirect = process.env.SOUNDCLOUD_REDIRECT_URI;
  if (!client || !redirect || !process.env.SOUNDCLOUD_CLIENT_SECRET)
    throw new Error('Configure the SoundCloud application first');
  const state = randomBytes(32).toString('base64url');
  const verifier = randomBytes(48).toString('base64url');
  await soundcloudStore('SET', 'wwfm:soundcloud:authorize:' + state, verifier, 'EX', 900);
  const url = new URL('https://secure.soundcloud.com/authorize');
  url.search = new URLSearchParams({
    client_id: client,
    redirect_uri: redirect,
    response_type: 'code',
    state,
    code_challenge_method: 'S256',
    code_challenge: createHash('sha256').update(verifier).digest('base64url'),
  }).toString();
  console.log(url.href);
}
main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
