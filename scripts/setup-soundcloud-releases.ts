import { cosmic } from '../lib/cosmic-config';

async function main() {
  const type = 'soundcloud-releases';
  const schema = {
    title: 'SoundCloud Releases',
    singular: 'SoundCloud Release',
    slug: type,
    metafields: [
      { title: 'SoundCloud track ID', key: 'soundcloud_track_id', type: 'text' },
      { title: 'Publish at (UTC)', key: 'soundcloud_publish_at', type: 'text' },
    ],
  };
  try {
    await cosmic.objectTypes.findOne(type);
  } catch (error) {
    if ((error as { status?: number }).status !== 404) throw error;
    await cosmic.objectTypes.insertOne(schema);
  }
  const result = await cosmic.objectTypes.findOne(type);
  if (
    !schema.metafields.every(field =>
      result.object_type.metafields.some((item: { key: string }) => item.key === field.key)
    )
  )
    throw new Error('Release schema verification failed');
  console.log('Verified SoundCloud release schema.');
}
main().catch(error => {
  console.error('Cosmic setup failed', error.status, error.message ?? error?.response?.message);
  process.exitCode = 1;
});
