import { afterEach, expect, it, mock, spyOn } from 'bun:test';
import axios from 'axios';
import type { AxiosRequestConfig, AxiosResponse } from 'axios';
import { PassThrough } from 'node:stream';
import type Multipart from 'form-data';
import { uploadSoundcloud, publishDueSoundcloudTracks } from '@/lib/soundcloud-upload';

type SoundcloudTrackResponse = {
  urn: string;
  permalink_url: string;
};

const commands: unknown[][] = [];
let due: string[] = [];
mock.module('@/lib/soundcloud-auth', () => ({
  soundcloudAccessToken: async () => 'test',
}));
mock.module('@/lib/soundcloud-storage', () => ({
  readRecord: async () => null,
  writeRecord: async () => ({ etag: 'test' }),
  deleteRecord: async () => {},
}));
mock.module('@/lib/soundcloud-release', () => ({
  saveSoundcloudRelease: async (...args: unknown[]) => {
    commands.push(args);
  },
  finishSoundcloudRelease: async (id: string) => {
    commands.push([id]);
  },
  dueSoundcloudReleases: async () =>
    due.map(track => ({
      id: track,
      metadata: { soundcloud_track_id: track, soundcloud_publish_at: '2000-01-01T00:00:00Z' },
    })),
}));
const originalHost = process.env.GOOGLE_DRIVE_BLOB_HOST;
afterEach(() => {
  mock.restore();
  commands.length = 0;
  due = [];
  if (originalHost === undefined) delete process.env.GOOGLE_DRIVE_BLOB_HOST;
  else process.env.GOOGLE_DRIVE_BLOB_HOST = originalHost;
});

it.each([
  ['2000-01-01', 'public'],
  ['2099-01-01', 'private'],
])('uploads the master and cover for %s', async (day, sharing) => {
  process.env.GOOGLE_DRIVE_BLOB_HOST = 'station.public.blob.vercel-storage.com';
  const fields = new FormData();
  for (const [key, value] of Object.entries({
    mediaUrl: 'https://station.public.blob.vercel-storage.com/media/show.mp3',
    fileName: 'show.mp3',
    episodeId: 'episode',
    title: 'Show // 01-01',
    tags: '["Jazz","Deep House"]',
    imageUrl: 'https://imgix.cosmicjs.com/show.jpg',
    broadcastDate: day,
    duration: '60',
  }))
    fields.set(key, value);
  spyOn(globalThis, 'fetch').mockResolvedValue(new Response('master'));
  spyOn(axios, 'get').mockResolvedValue({
    data: Buffer.from('cover'),
    headers: { 'content-type': 'image/jpeg' },
  });
  let received: FormData | undefined;
  // Match axios.post's generic R return so tsc accepts the mock without any/ts-ignore.
  async function mockSoundcloudPost<T = unknown, R = AxiosResponse<T>, D = unknown>(
    _url: string,
    data?: D,
    _config?: AxiosRequestConfig<D>
  ): Promise<R> {
    const form = data as Multipart;
    const chunks: Buffer[] = [];
    const stream = form.pipe(new PassThrough());
    for await (const chunk of stream) chunks.push(Buffer.from(chunk));
    received = await new Response(Buffer.concat(chunks), { headers: form.getHeaders() }).formData();
    return {
      status: 201,
      statusText: 'Created',
      headers: {},
      config: {} as AxiosResponse['config'],
      data: {
        urn: 'soundcloud:tracks:1',
        permalink_url: 'https://soundcloud.com/worldwide-fm/show',
      },
    } as AxiosResponse<SoundcloudTrackResponse> as R;
  }
  spyOn(axios, 'post').mockImplementation(mockSoundcloudPost);
  const result = await uploadSoundcloud(fields, new AbortController().signal);
  expect(result.scheduled).toBe(sharing === 'private');
  expect(received!.get('track[sharing]')).toBe(sharing);
  expect(received!.get('track[title]')).toBe('Show // 01-01');
  expect(received!.get('track[tag_list]')).toBe('"Jazz" "Deep House"');
  expect(await (received!.get('track[asset_data]') as Blob).text()).toBe('master');
  expect(await (received!.get('track[artwork_data]') as Blob).text()).toBe('cover');
  expect(commands.at(-1)?.at(-1)).toBe(sharing === 'private' ? '2099-01-01T01:00:00Z' : '');
});

it('publishes due tracks and retains rejected updates for retry', async () => {
  due = ['soundcloud:tracks:1', 'soundcloud:tracks:2'];
  const post = spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce(Response.json({}))
    .mockResolvedValueOnce(new Response(null, { status: 503 }));
  expect(await publishDueSoundcloudTracks()).toEqual({ published: 1, failed: 1 });
  expect(post.mock.calls[0][1]?.body).toBe(JSON.stringify({ track: { sharing: 'public' } }));
  expect(commands).toEqual([[due[0]]]);
});
