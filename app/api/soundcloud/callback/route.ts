import { connectSoundcloud, soundcloudStore } from '@/lib/soundcloud-auth';

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const state = params.get('state');
  const code = params.get('code');
  if (!state || !/^[a-zA-Z0-9_-]{43}$/.test(state) || !code)
    return new Response('Authorization was not completed.', { status: 400 });
  try {
    const verifier = await soundcloudStore<string | null>(
      'GETDEL',
      'wwfm:soundcloud:authorize:' + state
    );
    if (!verifier)
      return new Response('This approval link has expired or was already used.', { status: 400 });
    await connectSoundcloud(code, verifier);
    return new Response('Worldwide FM is connected to SoundCloud. You can close this page.');
  } catch {
    return new Response(
      'Connection failed. Request a fresh approval link and sign in as worldwide-fm.',
      { status: 502 }
    );
  }
}
