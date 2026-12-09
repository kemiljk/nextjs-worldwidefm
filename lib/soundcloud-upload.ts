import axios from 'axios';
import FormData from 'form-data';
import { openUploadAudio } from '@/lib/upload-audio-stream';
import { UPLOAD_BLOB_FETCH_TIMEOUT_MS, UPLOAD_PROVIDER_TIMEOUT_MS } from '@/lib/upload-config';
import { validateMasterBlobUrl } from '@/lib/google-drive-master';
import { parseMixcloudTags, buildMixcloudPublishDate } from '@/lib/mixcloud-upload';
import { soundcloudAccessToken } from '@/lib/soundcloud-auth';

import { readRecord, writeRecord, deleteRecord } from './soundcloud-storage';
import {
  saveSoundcloudRelease,
  dueSoundcloudReleases,
  finishSoundcloudRelease,
} from './soundcloud-release';

type Receipt = {
  url: string;
  track: string;
  mediaUrl: string;
  synced?: boolean;
  release: string | null;
};
type Reservation = Receipt | { uploading: true };

async function syncReceipt(episode: string, key: string, receipt: Receipt, etag: string) {
  if (!receipt.synced) {
    await saveSoundcloudRelease(episode, receipt.track, receipt.release ?? '');
    await writeRecord(key, { ...receipt, synced: true }, etag);
  }
  return {
    url: receipt.url,
    scheduled: Boolean(receipt.release && Date.parse(receipt.release) > Date.now()),
  };
}

export async function uploadSoundcloud(fields: globalThis.FormData, signal: AbortSignal) {
  const field = (name: string) => String(fields.get(name) ?? '').trim();
  const blobHost = process.env.GOOGLE_DRIVE_BLOB_HOST || '';
  const mediaUrl = field('mediaUrl');
  validateMasterBlobUrl(mediaUrl, blobHost);
  const title = field('title');
  const episode = field('episodeId');
  if (!episode || !title) throw new Error('Missing episode or title');
  const key = 'episodes/' + encodeURIComponent(episode) + '.json';
  const previous = await readRecord<Reservation>(key);
  if (previous) {
    const receipt = previous.value;
    if ('uploading' in receipt)
      throw new Error('Check the existing SoundCloud upload before retrying');
    const result = await syncReceipt(episode, key, receipt, previous.etag);
    if (receipt.mediaUrl !== mediaUrl)
      throw new Error(
        `This episode already has a SoundCloud track. Check it before replacing the master: ${receipt.url}`
      );
    return result;
  }

  const release = buildMixcloudPublishDate(
    field('broadcastDate'),
    field('broadcastTime'),
    field('duration')
  );
  const token = await soundcloudAccessToken();
  const form = new FormData();
  form.append('track[title]', title);
  form.append('track[sharing]', release ? 'private' : 'public');
  form.append('track[downloadable]', 'false');
  form.append('track[description]', field('description'));
  form.append(
    'track[tag_list]',
    parseMixcloudTags(field('tags'))
      .map(tag => `"${tag}"`)
      .join(' ')
  );
  const artwork = field('imageUrl');
  if (artwork) {
    const url = new URL(artwork);
    const allowed = [
      blobHost,
      'imgix.cosmicjs.com',
      'cdn.cosmicjs.com',
      'cosmic-s3.imgix.net',
      'thumbnailer.mixcloud.com',
      'i1.wp.com',
      ...(process.env.SOUNDCLOUD_ARTWORK_HOSTS || '').split(',').map(host => host.trim()),
    ];
    if (
      url.protocol !== 'https:' ||
      url.port ||
      url.username ||
      url.password ||
      !allowed.includes(url.hostname)
    )
      throw new Error('The episode artwork host is not configured');
    const image = await axios
      .get<ArrayBuffer>(url.href, {
        responseType: 'arraybuffer',
        adapter: 'http',
        maxContentLength: 16 * 1024 * 1024,
        maxRedirects: 0,
        timeout: 15000,
        signal,
      })
      .catch(() => {
        throw new Error('Could not read the episode artwork');
      });
    const mime = String(image.headers['content-type']).split(';')[0];
    const extension: Record<string, string> = {
      'image/jpeg': 'jpg',
      'image/png': 'png',
      'image/gif': 'gif',
    };
    if (!extension[mime]) throw new Error('SoundCloud artwork must be JPEG, PNG, or GIF');
    form.append('track[artwork_data]', Buffer.from(image.data), {
      filename: 'cover.' + extension[mime],
      contentType: mime,
    });
  }
  const source = await openUploadAudio({
    mediaUrl,
    signal,
    deadline: performance.now() + UPLOAD_PROVIDER_TIMEOUT_MS,
    readTimeoutMs: UPLOAD_BLOB_FETCH_TIMEOUT_MS,
  });
  const stream = source.stream([]);
  try {
    form.append('track[asset_data]', stream, {
      filename: field('fileName') || 'master.mp3',
      contentType: source.contentType,
      knownLength: source.size,
    });
    // Keep uncertain submissions reserved until staff reconcile them. Replaying a
    // timed-out POST can create a second public track for the same episode.
    const reservation = await writeRecord(key, { uploading: true });
    const response = await axios
      .post('https://api.soundcloud.com/tracks', form, {
        headers: { ...form.getHeaders(), Authorization: `OAuth ${token}` },
        signal,
        adapter: 'http',
        maxRedirects: 0,
        maxBodyLength: Infinity,
        maxContentLength: 1024 * 1024,
        validateStatus: () => true,
      })
      .catch(() => {
        throw new Error('SoundCloud upload could not be confirmed. Check the station account.');
      });
    if (response.status >= 400 && response.status < 500) {
      await deleteRecord(key, reservation.etag);
      throw new Error(`SoundCloud rejected the upload (HTTP ${response.status})`);
    }
    const { permalink_url: url, urn, id } = response.data ?? {};
    const track = urn || id;
    if (response.status < 200 || response.status >= 300 || !track || typeof url !== 'string')
      throw new Error('SoundCloud upload could not be confirmed. Check the station account.');
    const receipt = { url, track: String(track), mediaUrl, release };
    const stored = await writeRecord(key, receipt, reservation.etag);
    return await syncReceipt(episode, key, receipt, stored.etag);
  } finally {
    stream.destroy();
    await source.close();
  }
}

export async function publishDueSoundcloudTracks() {
  const due = await dueSoundcloudReleases();
  if (!due.length) return { published: 0, failed: 0 };
  const token = await soundcloudAccessToken();
  let published = 0;
  for (const episode of due) {
    const track = episode.metadata.soundcloud_track_id;
    if (!track || !(Date.parse(episode.metadata.soundcloud_publish_at) <= Date.now())) continue;
    try {
      const response = await fetch(
        `https://api.soundcloud.com/tracks/${encodeURIComponent(track)}`,
        {
          method: 'PUT',
          headers: { Authorization: `OAuth ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ track: { sharing: 'public' } }),
          signal: AbortSignal.timeout(15000),
        }
      );
      if (response.ok) {
        await finishSoundcloudRelease(episode.id);
        published++;
      } else console.error('SoundCloud publication failed', track, response.status);
    } catch {
      console.error('SoundCloud publication could not be confirmed', track);
    }
  }
  return { published, failed: due.length - published };
}
