import { describe, expect, it } from 'bun:test';
import {
  buildUploadResultSummary,
  retryMasterToDrive,
  runUploadMasterFlow,
} from '@/lib/upload-master-flow';
import type { UploadFetchFn } from '@/lib/upload-fetch';

const baseInput = {
  blobUrl: 'https://blob.vercel-storage.com/media/test.mp3',
  mediaFileName: 'master.mp3',
  episodeId: 'episode-1',
  episodeSlug: 'test-episode',
  mixcloudTitle: 'Test Show // 29-07-26',
  mixcloudTags: ['WorldWide FM'],
  mixcloudDescription: 'Description',
  mixcloudHostUsernames: ['worldwidefm'],
  broadcastDate: '2026-07-29',
  broadcastTime: '18:00',
  duration: '120',
  radiocultMetadata: {
    title: 'master',
    artist: 'Host',
  },
  regularHostIds: ['host-1'],
  clientTimeoutMs: 5_000,
};

describe('runUploadMasterFlow', () => {
  it.each([true, false])(
    'sends matching SoundCloud metadata and retains failed uploads (success=%s)',
    async success => {
      const other = createMockFetch({
        mixcloudUrl: 'https://www.mixcloud.com/station/show/',
        radiocultMediaId: 'rc-1',
      });
      const forms: FormData[] = [];
      const result = await runUploadMasterFlow({
        ...baseInput,
        mixcloudImageUrl: 'https://imgix.cosmicjs.com/cover.jpg',
        soundcloudAccessKey: 'staff',
        fetchFn: async (url, init) => {
          if (url === '/api/upload-mixcloud' || url === '/api/upload-soundcloud')
            forms.push(init!.body as FormData);
          if (url === '/api/upload-soundcloud') {
            expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer staff');
            return success
              ? Response.json({ url: 'https://soundcloud.com/worldwide-fm/show', scheduled: true })
              : Response.json({ error: 'Unavailable' }, { status: 502 });
          }
          return other(url, init);
        },
      });
      expect(forms).toHaveLength(2);
      for (const field of ['mediaUrl', 'title', 'tags', 'imageUrl'])
        expect(forms[1].get(field)).toEqual(forms[0].get(field));
      expect(result.archiveUpdated).toBe(true);
      expect(result.shouldCleanupBlob).toBe(success);
      expect(buildUploadResultSummary(result)).toContain(
        success ? 'scheduled for after broadcast' : 'SoundCloud: failed'
      );
    }
  );

  it.each([500, 502, 504])(
    'hides an HTML error page (HTTP %s) and still tries both destinations',
    async status => {
      const calls: string[] = [];
      const result = await runUploadMasterFlow({
        ...baseInput,
        fetchFn: async url => {
          calls.push(String(url));
          return new Response(
            '<!DOCTYPE html><html><script>internal deployment details</script></html>',
            {
              status,
              headers: { 'Content-Type': 'text/html' },
            }
          );
        },
      });
      expect(result.mixcloudError).toContain(`HTTP ${status}`);
      expect(result.radioCultError).toContain(`HTTP ${status}`);
      expect(buildUploadResultSummary(result)).not.toContain('<');
      expect(buildUploadResultSummary(result)).not.toContain('internal deployment details');
      expect(result.shouldCleanupBlob).toBe(false);
      expect(calls).toEqual(['/api/upload-mixcloud', '/api/upload-media']);
    }
  );

  it.each(['null', '[]', '"bad response"', '<html>login page</html>'])(
    'rejects an invalid archive response: %s',
    async body => {
      const normalFetch = createMockFetch({
        mixcloudUrl: 'https://www.mixcloud.com/worldwidefm/test-show/',
        radiocultMediaId: 'rc-1',
      });
      const result = await runUploadMasterFlow({
        ...baseInput,
        fetchFn: async (url, init) =>
          String(url).includes('/archive')
            ? new Response(body, { status: 200 })
            : normalFetch(url, init),
      });
      expect(result.archiveUpdated).toBe(false);
      expect(result.shouldCleanupBlob).toBe(false);
      expect(result.archiveError).toContain('unexpected response');
    }
  );

  it('hides provider HTML nested inside a JSON error and bounds long details', async () => {
    const result = await runUploadMasterFlow({
      ...baseInput,
      fetchFn: async () =>
        Response.json(
          {
            error: 'Provider failed: <!DOCTYPE html><html>internal deployment details</html>',
            details: { message: 'x'.repeat(10000) },
          },
          { status: 502 }
        ),
    });
    expect(result.mixcloudError!.length).toBeLessThanOrEqual(500);
    expect(result.radioCultError).not.toContain('<');
    expect(buildUploadResultSummary(result)).not.toContain('internal deployment details');
  });

  it('completes the happy path and cleans up the blob', async () => {
    const calls: string[] = [];
    const phases: string[] = [];
    const fetchFn = createMockFetch({
      mixcloudUrl: 'https://www.mixcloud.com/worldwidefm/test-show/',
      radiocultMediaId: 'rc-1',
      onCall: url => calls.push(url),
    });

    const result = await runUploadMasterFlow({
      ...baseInput,
      fetchFn,
      onPhaseChange: phase => phases.push(phase),
    });

    expect(result.mixcloudUrl).toContain('mixcloud.com');
    expect(result.radiocultMediaId).toBe('rc-1');
    expect(result.archiveUpdated).toBe(true);
    expect(result.mixcloudLinkSaved).toBe(true);
    expect(result.shouldCleanupBlob).toBe(true);
    expect(calls).toEqual([
      '/api/upload-mixcloud',
      '/api/upload-media',
      '/api/episodes/episode-1/archive',
      '/api/upload-media',
    ]);
    expect(phases).toEqual(['uploadingMixcloud', 'uploadingRadioCult', 'updatingEpisode']);
  });

  it('queues the Mixcloud URL as pending instead of writing the player', async () => {
    const bodies: Record<string, unknown>[] = [];
    const fetchFn = createMockFetch({
      mixcloudUrl: 'https://www.mixcloud.com/worldwidefm/test-show/',
      radiocultMediaId: 'rc-1',
      onArchiveBody: body => bodies.push(body),
    });

    await runUploadMasterFlow({ ...baseInput, fetchFn });

    expect(bodies).toHaveLength(1);
    expect(bodies[0]).toMatchObject({
      mixcloud_pending_url: 'https://www.mixcloud.com/worldwidefm/test-show/',
      radiocult_media_id: 'rc-1',
      slug: 'test-episode',
    });
    expect(bodies[0]).not.toHaveProperty('player');
    expect(bodies[0]).not.toHaveProperty('page_link');
  });

  it('sends the episode id and slug so the server can save the link itself', async () => {
    const forms: FormData[] = [];
    const fetchFn = createMockFetch({
      mixcloudUrl: 'https://www.mixcloud.com/worldwidefm/test-show/',
      onMixcloudForm: form => forms.push(form),
    });

    await runUploadMasterFlow({ ...baseInput, fetchFn });

    expect(forms[0]?.get('episodeId')).toBe('episode-1');
    expect(forms[0]?.get('episodeSlug')).toBe('test-episode');
  });

  it('treats a server-saved link as saved even when the archive PATCH fails', async () => {
    const fetchFn = createMockFetch({
      mixcloudUrl: 'https://www.mixcloud.com/worldwidefm/test-show/',
      mixcloudEpisodeUpdated: true,
      archiveError: true,
    });

    const result = await runUploadMasterFlow({ ...baseInput, fetchFn });

    expect(result.archiveUpdated).toBe(false);
    expect(result.mixcloudLinkSaved).toBe(true);
    expect(buildUploadResultSummary(result)).not.toContain('NOT saved');
  });

  it('flags an uploaded show whose link never reached the show page', async () => {
    const fetchFn = createMockFetch({
      mixcloudUrl: 'https://www.mixcloud.com/worldwidefm/test-show/',
      archiveError: true,
    });

    const result = await runUploadMasterFlow({ ...baseInput, fetchFn });

    expect(result.mixcloudLinkSaved).toBe(false);
    expect(buildUploadResultSummary(result)).toContain('Mixcloud link NOT saved to the show page');
  });

  it('continues to RadioCult and archive when Mixcloud fails', async () => {
    const fetchFn = createMockFetch({
      mixcloudError: true,
      radiocultMediaId: 'rc-2',
    });

    const result = await runUploadMasterFlow({
      ...baseInput,
      fetchFn,
    });

    expect(result.mixcloudError).toBeTruthy();
    expect(result.radiocultMediaId).toBe('rc-2');
    expect(result.archiveUpdated).toBe(true);
    expect(result.shouldCleanupBlob).toBe(false);
    expect(result.mixcloudUrl).toBeUndefined();
  });

  it('keeps the blob and reports both destination failures', async () => {
    const calls: string[] = [];
    const fetchFn = createMockFetch({
      mixcloudError: true,
      radiocultError: true,
      onCall: url => calls.push(url),
    });

    const result = await runUploadMasterFlow({
      ...baseInput,
      fetchFn,
    });

    expect(result.hasAnySuccess).toBe(false);
    expect(result.archiveUpdated).toBe(false);
    expect(result.shouldCleanupBlob).toBe(false);
    expect(buildUploadResultSummary(result)).toContain('Raw audio kept at');
    expect(calls).toEqual(['/api/upload-mixcloud', '/api/upload-media']);
  });
});

function createMockFetch(options: {
  mixcloudUrl?: string;
  mixcloudError?: boolean;
  mixcloudEpisodeUpdated?: boolean;
  radiocultMediaId?: string;
  radiocultError?: boolean;
  archiveError?: boolean;
  onCall?: (url: string) => void;
  onArchiveBody?: (body: Record<string, unknown>) => void;
  onMixcloudForm?: (form: FormData) => void;
}): UploadFetchFn {
  return async (input, init) => {
    const url = typeof input === 'string' ? input : input.toString();
    options.onCall?.(url);

    if (url.includes('/api/upload-mixcloud')) {
      if (init?.body instanceof FormData) {
        options.onMixcloudForm?.(init.body);
      }

      if (options.mixcloudError) {
        return new Response(JSON.stringify({ error: 'Mixcloud upload failed' }), { status: 502 });
      }

      return new Response(
        JSON.stringify({
          url: options.mixcloudUrl,
          episodeUpdated: options.mixcloudEpisodeUpdated === true,
        }),
        { status: 200 }
      );
    }

    if (url.includes('/api/upload-media')) {
      const body = init?.body;
      if (body instanceof FormData && body.get('cleanupOnly') === 'true') {
        return new Response(JSON.stringify({ success: true, cleaned: true }), { status: 200 });
      }

      if (options.radiocultError) {
        return new Response(JSON.stringify({ success: false, error: 'RadioCult upload failed' }), {
          status: 502,
        });
      }

      return new Response(
        JSON.stringify({
          success: true,
          radiocultMediaId: options.radiocultMediaId || 'rc-default',
        }),
        { status: 200 }
      );
    }

    if (url.includes('/archive')) {
      if (typeof init?.body === 'string') {
        options.onArchiveBody?.(JSON.parse(init.body) as Record<string, unknown>);
      }

      if (options.archiveError) {
        return new Response(JSON.stringify({ error: 'Archive failed' }), { status: 500 });
      }

      return new Response(JSON.stringify({ success: true }), { status: 200 });
    }

    return new Response('not found', { status: 404 });
  };
}

it('reports Mixcloud failure before RadioCult completes, including stalled JSON bodies', async () => {
  const events: string[] = [];
  const result = await runUploadMasterFlow({
    ...baseInput,
    clientTimeoutMs: 25,
    onDestinationResult: result => events.push(`${result.destination}:${result.success}`),
    fetchFn: async url => {
      if (String(url).includes('upload-mixcloud'))
        return Response.json({ error: 'Mixcloud unavailable' }, { status: 502 });
      expect(events).toEqual(['Mixcloud:false']);
      return new Response(
        new ReadableStream({
          start() {
            /* body never finishes */
          },
        })
      );
    },
  });
  expect(events).toEqual(['Mixcloud:false', 'RadioCult:false']);
  expect(result.shouldCleanupBlob).toBe(false);
  expect(result.archiveUpdated).toBe(false);
  expect(result.radioCultError).toMatch(/timeout/i);
});

it('archives to Drive before cleanup when enabled', async () => {
  const calls: string[] = [];
  const baseFetch = createMockFetch({
    mixcloudUrl: 'https://www.mixcloud.com/worldwidefm/show/',
    radiocultMediaId: 'rc-1',
    onCall: url => calls.push(url),
  });
  const result = await runUploadMasterFlow({
    ...baseInput,
    driveAccessKey: 'staff-key',
    fetchFn: async (url, init) => {
      if (String(url) === '/api/upload-drive') {
        calls.push(String(url));
        expect(new Headers(init?.headers).get('authorization')).toBe('Bearer staff-key');
        expect(JSON.parse(String(init?.body))).toMatchObject({
          broadcastDate: '2026-07-29',
          blobUrl: baseInput.blobUrl,
        });
        return Response.json({ success: true, fileId: 'drive-file' });
      }
      return baseFetch(url, init);
    },
  });
  expect(result.driveFileId).toBe('drive-file');
  expect(result.shouldCleanupBlob).toBe(true);
  expect(calls.slice(-2)).toEqual(['/api/upload-drive', '/api/upload-media']);
});

it('keeps the Blob if Drive fails after the other destinations succeed', async () => {
  const calls: string[] = [];
  const baseFetch = createMockFetch({
    mixcloudUrl: 'https://www.mixcloud.com/worldwidefm/show/',
    radiocultMediaId: 'rc-1',
    onCall: url => calls.push(url),
  });
  const result = await runUploadMasterFlow({
    ...baseInput,
    driveAccessKey: 'staff-key',
    fetchFn: async (url, init) =>
      String(url) === '/api/upload-drive'
        ? Response.json({ error: 'Check Drive before retrying' }, { status: 502 })
        : baseFetch(url, init),
  });
  expect(result.driveError).toBe('Check Drive before retrying');
  expect(result.shouldCleanupBlob).toBe(false);
  expect(calls.filter(call => call === '/api/upload-media')).toHaveLength(1);
  expect(buildUploadResultSummary(result)).toContain('Raw audio kept at');
});

it('reports Drive-only success when Mixcloud and RadioCult fail', async () => {
  const baseFetch = createMockFetch({ mixcloudError: true, radiocultError: true });
  const result = await runUploadMasterFlow({
    ...baseInput,
    driveAccessKey: 'staff-key',
    fetchFn: async (url, init) =>
      String(url) === '/api/upload-drive'
        ? Response.json({ success: true, fileId: 'drive-only' })
        : baseFetch(url, init),
  });
  expect(result.hasAnySuccess).toBe(true);
  expect(result.driveFileId).toBe('drive-only');
  expect(result.shouldCleanupBlob).toBe(false);
});

it('reports a confirmed Drive retry even when temporary Blob cleanup fails', async () => {
  const calls: string[] = [];
  const result = await retryMasterToDrive({
    blobUrl: baseInput.blobUrl,
    fileName: baseInput.mediaFileName,
    broadcastDate: baseInput.broadcastDate,
    episodeId: baseInput.episodeId,
    accessKey: 'staff-key',
    canCleanup: true,
    fetchFn: async url => {
      calls.push(String(url));
      return String(url) === '/api/upload-drive'
        ? Response.json({ success: true, fileId: 'drive-file' })
        : Response.json({ error: 'cleanup failed' }, { status: 500 });
    },
  });
  expect(result).toEqual({ cleanupFailed: true });
  expect(calls).toEqual(['/api/upload-drive', '/api/upload-media']);
});
