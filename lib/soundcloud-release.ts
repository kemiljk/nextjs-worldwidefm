import { cosmic } from './cosmic-config';

export async function saveSoundcloudRelease(episode: string, track: string, release: string) {
  if (!release) return;
  const type = 'soundcloud-releases';
  const slug = 'episode-' + episode;
  try {
    const previous = await cosmic.objects
      .findOne({ type, slug })
      .status('any')
      .props('id,metadata.soundcloud_track_id');
    if (previous.object.metadata.soundcloud_track_id !== track)
      throw new Error('A different SoundCloud track is already scheduled for this episode');
    return;
  } catch (error) {
    if ((error as { status?: number }).status !== 404) throw error;
  }
  await cosmic.objects.insertOne({
    type,
    slug,
    title: slug,
    status: 'draft',
    metadata: { soundcloud_track_id: track, soundcloud_publish_at: release },
  });
}

export async function finishSoundcloudRelease(id: string) {
  await cosmic.objects.updateOne(id, { metadata: { soundcloud_publish_at: '' } });
}

export async function dueSoundcloudReleases() {
  try {
    const result = await cosmic.objects
      .find({
        type: 'soundcloud-releases',
        'metadata.soundcloud_publish_at': { $gt: '', $lte: new Date().toISOString() },
      })
      .props('id,metadata.soundcloud_track_id,metadata.soundcloud_publish_at')
      .status('any')
      .limit(50);
    return result.objects as {
      id: string;
      metadata: { soundcloud_track_id: string; soundcloud_publish_at: string };
    }[];
  } catch (error) {
    if ((error as { status?: number }).status === 404) return [];
    throw error;
  }
}
