import { authorizedUploadStaff } from '@/lib/upload-staff-auth';
import { uploadSoundcloud } from '@/lib/soundcloud-upload';
import { UPLOAD_PROVIDER_TIMEOUT_MS } from '@/lib/upload-config';

export const maxDuration = 800;

export async function POST(request: Request) {
  if (process.env.SOUNDCLOUD_UPLOAD_ENABLED !== 'true')
    return Response.json({ error: 'SoundCloud uploading is disabled' }, { status: 503 });
  if (!authorizedUploadStaff(request))
    return Response.json({ error: 'Invalid staff access key' }, { status: 401 });
  try {
    const signal = AbortSignal.any([
      request.signal,
      AbortSignal.timeout(UPLOAD_PROVIDER_TIMEOUT_MS),
    ]);
    return Response.json(await uploadSoundcloud(await request.formData(), signal));
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : 'SoundCloud upload failed' },
      { status: 502 }
    );
  }
}
