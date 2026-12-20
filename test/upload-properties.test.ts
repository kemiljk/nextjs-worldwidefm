import { normalizeAudioMimeType } from '@/lib/radiocult-upload';
import { expect, test } from 'bun:test';
import * as fc from 'fast-check';
import { BASE_INPUT } from './model/upload-master-model';
import { runUploadMasterFlow, uploadFormOutcome } from '@/lib/upload-master-flow';
import { runUploadQueue, type UploadJobResult } from '@/lib/upload-master-queue';
import { buildId3v23Tag, readId3v2TagLength, writeMp3Id3v23Metadata } from '@/lib/mp3-utils';
import { buildRawMediaFilename, buildTemporaryMediaBlobPath } from '@/lib/upload-filename-utils';
import { mixcloudHostUsernames } from '@/lib/mixcloud-username';
import { buildMixcloudPublishDate, parseMixcloudTags } from '@/lib/mixcloud-upload';

// Execute the real coordinator for every delivery combination, including both
// optional destinations and a JSON response with no archive acknowledgement.
test('a7f9197, aff298b, 8c9bece — cleanup requires confirmed delivery and persistence', async () => {
  const optional = ['off', 'ok', 'failed'] as const;
  const binary = [true, false];
  for (const mix of binary)
    for (const radio of binary)
      for (const drive of optional)
        for (const sound of optional)
          for (const archive of ['ok', 'failed', 'unconfirmed']) {
            const actions: string[] = [];
            const failed = () => Response.json({ error: 'offline' }, { status: 503 });
            const result = await runUploadMasterFlow({
              ...BASE_INPUT,
              clientTimeoutMs: 1000,
              driveAccessKey: drive === 'off' ? undefined : 'test',
              soundcloudAccessKey: sound === 'off' ? undefined : 'test',
              fetchFn: async (url, init) => {
                const action =
                  init?.body instanceof FormData && init.body.has('cleanupOnly')
                    ? 'cleanup'
                    : String(url).split('/').at(-1)!;
                actions.push(action);
                switch (action) {
                  case 'upload-mixcloud':
                    return mix
                      ? Response.json({ url: 'https://www.mixcloud.com/station/show/' })
                      : failed();
                  case 'upload-soundcloud':
                    return sound === 'ok'
                      ? Response.json({ url: 'https://soundcloud.com/station/show' })
                      : failed();
                  case 'upload-media':
                    return radio
                      ? Response.json({ success: true, radiocultMediaId: 'id' })
                      : failed();
                  case 'upload-drive':
                    return drive === 'ok'
                      ? Response.json({ success: true, fileId: 'id' })
                      : failed();
                  case 'archive':
                    return archive === 'failed'
                      ? failed()
                      : Response.json(archive === 'ok' ? { success: true } : {});
                  case 'cleanup':
                    return Response.json({ success: true });
                  default:
                    throw Error(String(url));
                }
              },
            });
            const all =
              mix && radio && archive === 'ok' && drive !== 'failed' && sound !== 'failed';
            const any = mix || radio || drive === 'ok' || sound === 'ok';
            expect({
              mix,
              radio,
              drive,
              sound,
              archive,
              actions,
              outcome: uploadFormOutcome(result),
              saved: result.archiveUpdated,
            }).toEqual({
              mix,
              radio,
              drive,
              sound,
              archive,
              actions: [
                'upload-mixcloud',
                ...(sound === 'off' ? [] : ['upload-soundcloud']),
                'upload-media',
                ...(mix || radio ? ['archive'] : []),
                ...(drive === 'off' ? [] : ['upload-drive']),
                ...(all ? ['cleanup'] : []),
              ],
              outcome: all ? 'complete' : any ? 'partial' : 'failed',
              saved: (mix || radio) && archive === 'ok',
            });
          }
});

test('one master at a time, stopping only between jobs and surviving a failed upload', async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.array(fc.constantFrom('complete', 'partial', 'throw', 'missing'), { maxLength: 16 }),
      fc.nat(16),
      async (outcomes, stop) => {
        let active = 0,
          peak = 0,
          visited = 0;
        const actual = await runUploadQueue(
          outcomes.map((state, i) => ({
            id: String(i),
            getHandle: () => {
              visited++;
              return state === 'missing'
                ? undefined
                : {
                    submit: async (): Promise<UploadJobResult> => {
                      peak = Math.max(peak, ++active);
                      await Promise.resolve();
                      active--;
                      if (state === 'throw') throw Error('unavailable');
                      return state;
                    },
                  };
            },
          })),
          { shouldStop: () => visited >= stop }
        );
        expect(peak).toBeLessThanOrEqual(1);
        expect(Object.values(actual)).toEqual(
          outcomes
            .slice(0, stop)
            .map(s => (s === 'throw' ? 'failed' : s === 'missing' ? 'skipped' : s))
        );
      }
    )
  );
});

test('97d6efd, 9a72a4a — replacing a leading ID3 tag preserves every audio byte', () => {
  fc.assert(
    fc.property(
      fc.uint8Array({ maxLength: 2048 }),
      fc.string({ maxLength: 160 }),
      fc.string(),
      (bytes, title, artist) => {
        const audio = Buffer.concat([Buffer.from([255, 251, 144, 64]), bytes]);
        const previous = writeMp3Id3v23Metadata(audio, { title: 'Previous' });
        const data = { title: 'Track ' + title, artist };
        const tagged = writeMp3Id3v23Metadata(previous, data);
        const length = readId3v2TagLength(tagged.subarray(0, 10), tagged.length);
        expect(length).toBe(buildId3v23Tag(data)!.length);
        expect(tagged.subarray(length)).toEqual(audio);
        expect(writeMp3Id3v23Metadata(tagged, data)).toEqual(tagged);
      }
    )
  );
});

test('ad77ccc — filename normalization preserves date, extension and a single blob path segment', () => {
  fc.assert(
    fc.property(fc.string(), fc.constantFrom('MP3', 'aiff', 'wav', 'M4A'), (title, ext) => {
      const raw = buildRawMediaFilename('2026-03-29', title, 'master.' + ext);
      expect(raw).toMatch(/^raw20260329 [^/\\:"*?<>|]+\.[a-z0-9]+$/);
      expect(raw.endsWith('.' + ext.toLowerCase())).toBe(true);
      expect(buildTemporaryMediaBlobPath(raw)).toMatch(/^media\/\d+-[a-z0-9._-]+$/);
    })
  );
});

test('84051ca, c8234d0 — Mixcloud tag and co-host caps, case, order and duplication', () => {
  fc.assert(
    fc.property(
      fc.array(fc.constantFrom('Host', 'host', 'DJ-2', 'One_3', 'Gilles'), { maxLength: 20 }),
      names => {
        const expected = names
          .filter((n, i) => names.findIndex(v => v.toLowerCase() === n.toLowerCase()) === i)
          .slice(0, 2);
        expect(
          mixcloudHostUsernames(
            names.map((n, i) => (i % 2 ? '@' + n : 'https://mixcloud.com/' + n + '/'))
          )
        ).toEqual(expected);
        const tags = parseMixcloudTags(JSON.stringify(names));
        expect(tags.length).toBeLessThanOrEqual(5);
        expect(parseMixcloudTags(JSON.stringify(tags))).toEqual(tags);
      }
    )
  );
});

test('94ee802 — publication follows the end of the programme across midnight', () => {
  fc.assert(
    fc.property(
      fc.integer({ min: 0, max: 23 }),
      fc.integer({ min: 25, max: 240 }),
      (hour, minutes) => {
        const start = Date.UTC(2099, 0, 14, hour);
        expect(
          Date.parse(buildMixcloudPublishDate('2099-01-14', hour + ':00', String(minutes))!)
        ).toBe(start + minutes * 60000);
      }
    )
  );
});

test('3b754f0 — a supported file extension determines the upload type despite inconsistent browser MIME hints', () => {
  const types = {
    mp3: 'audio/mpeg',
    wav: 'audio/wav',
    ogg: 'audio/ogg',
    aac: 'audio/aac',
    m4a: 'audio/mp4',
    mp4: 'audio/mp4',
    flac: 'audio/flac',
  };
  fc.assert(
    fc.property(
      fc.string(),
      fc.constantFrom('', 'application/octet-stream', 'audio/mp3', 'audio/wav'),
      (title, hint) => {
        for (const [ext, mime] of Object.entries(types)) {
          for (const suffix of [ext, ext.toUpperCase()])
            expect(normalizeAudioMimeType(title + '.master.' + suffix, hint)).toBe(mime);
        }
      }
    )
  );
});
