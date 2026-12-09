import { publishDueSoundcloudTracks } from '@/lib/soundcloud-upload';

export const maxDuration = 800;

export async function GET(request: Request) {
  if (
    !process.env.CRON_SECRET ||
    request.headers.get('authorization') !== `Bearer ${process.env.CRON_SECRET}`
  )
    return Response.json({ error: 'Unauthorized' }, { status: 401 });
  if (process.env.SOUNDCLOUD_UPLOAD_ENABLED !== 'true') return Response.json({ published: 0 });
  const result = await publishDueSoundcloudTracks();
  return Response.json(result, { status: result.failed ? 502 : 200 });
}
