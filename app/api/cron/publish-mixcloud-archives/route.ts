import { NextRequest, NextResponse } from 'next/server';
import { publishPendingMixcloudArchives } from '@/lib/mixcloud-archive-publisher';

import { publishDueSoundcloudTracks } from '@/lib/soundcloud-upload';

export const maxDuration = 800;

export async function GET(request: NextRequest) {
  if (
    !process.env.CRON_SECRET ||
    request.headers.get('authorization') !== `Bearer ${process.env.CRON_SECRET}`
  ) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const [result, soundcloud] = await Promise.all([
      publishPendingMixcloudArchives(),
      process.env.SOUNDCLOUD_UPLOAD_ENABLED === 'true'
        ? publishDueSoundcloudTracks()
        : Promise.resolve({ published: 0, failed: 0 }),
    ]);
    if (result.failed.length) {
      console.error('[CRON publish-mixcloud-archives] Some lookups failed:', result.failed);
    }
    if (result.hostWarnings.length) {
      console.warn(
        '[CRON publish-mixcloud-archives] Mixcloud did not tag every host:',
        result.hostWarnings
      );
    }
    return NextResponse.json({ ...result, soundcloud }, { status: soundcloud.failed ? 502 : 200 });
  } catch (error) {
    console.error('[CRON publish-mixcloud-archives] Unexpected error:', error);
    return NextResponse.json(
      {
        success: false,
        error: error instanceof Error ? error.message : 'Failed to publish Mixcloud archives',
      },
      { status: 500 }
    );
  }
}
