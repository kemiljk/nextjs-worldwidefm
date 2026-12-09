async function main() {
  const callback = process.env.SOUNDCLOUD_REDIRECT_URI;
  const key = process.env.GOOGLE_DRIVE_STAFF_SECRET;
  if (!callback || !key) throw new Error('Missing callback URL or Upload Master staff key');
  const url = new URL('/api/soundcloud/connect', callback);
  if (url.origin !== 'https://www.worldwidefm.net')
    throw new Error('Expected the station production domain');
  const response = await fetch(url, {
    method: 'POST',
    redirect: 'error',
    headers: { Authorization: `Bearer ${key}` },
  });
  if (!response.ok) throw new Error(`Approval link request failed (HTTP ${response.status})`);
  console.log((await response.json()).url);
}
main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
export {};
