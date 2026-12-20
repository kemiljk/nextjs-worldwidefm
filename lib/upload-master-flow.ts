import { UPLOAD_CLIENT_TIMEOUT_MS } from '@/lib/upload-config';
import { fetchWithBody, type UploadFetchFn } from '@/lib/upload-fetch';

export type { UploadFetchFn };

export type UploadMasterFlowPhase =
  | 'uploadingSoundcloud'
  | 'uploadingMixcloud'
  | 'uploadingRadioCult'
  | 'updatingEpisode'
  | 'uploadingDrive';

export type UploadDestinationResult = {
  destination: 'SoundCloud' | 'Mixcloud' | 'RadioCult' | 'Google Drive';
  success: boolean;
  error?: string;
};

export type UploadMasterFlowInput = {
  blobUrl: string;
  mediaFileName: string;
  episodeId: string;
  episodeSlug: string;
  mixcloudTitle: string;
  mixcloudTags: string[];
  mixcloudDescription: string;
  mixcloudImageUrl?: string;
  mixcloudHostUsernames: string[];
  broadcastDate: string;
  broadcastTime: string;
  duration: string;
  radiocultMetadata: {
    title: string;
    artist?: string;
  };
  regularHostIds: string[];
  soundcloudAccessKey?: string;
  driveAccessKey?: string;
  onDestinationResult?: (result: UploadDestinationResult) => void;
  onPhaseChange?: (phase: UploadMasterFlowPhase) => void;
  fetchFn?: UploadFetchFn;
  clientTimeoutMs?: number;
};

export type UploadMasterFlowResult = {
  soundcloudUrl?: string;
  soundcloudError?: string;
  soundcloudScheduled?: boolean;
  mixcloudUrl?: string;
  mixcloudError?: string;
  mixcloudWarning?: string;
  /** True once the Mixcloud URL is stored on the episode in Cosmic. */
  mixcloudLinkSaved: boolean;
  radiocultMediaId?: string;
  radioCultError?: string;
  archiveUpdated: boolean;
  archiveError?: string;
  driveFileId?: string;
  driveError?: string;
  blobUrl: string;
  shouldCleanupBlob: boolean;
  hasAnySuccess: boolean;
};

type JsonResponse = {
  success?: boolean;
  url?: string;
  scheduled?: boolean;
  warning?: string;
  episodeUpdated?: boolean;
  episodeUpdateError?: string;
  radiocultMediaId?: string;
  fileId?: string;
  error?: string;
  details?: unknown;
};

export async function runUploadMasterFlow(
  input: UploadMasterFlowInput
): Promise<UploadMasterFlowResult> {
  const fetchImpl = input.fetchFn ?? fetch;
  const timeoutMs = input.clientTimeoutMs ?? UPLOAD_CLIENT_TIMEOUT_MS;

  let mixcloudUrl: string | undefined;
  let mixcloudError: string | undefined;
  let mixcloudWarning: string | undefined;
  let mixcloudLinkSaved = false;
  let radiocultMediaId: string | undefined;
  let radioCultError: string | undefined;
  let archiveUpdated = false;
  let archiveError: string | undefined;
  let driveFileId: string | undefined;
  let driveError: string | undefined;

  input.onPhaseChange?.('uploadingMixcloud');
  try {
    const { response: mixcloudRes, data: mixcloudData } = await fetchWithBody(
      '/api/upload-mixcloud',
      readResponse,
      {
        method: 'POST',
        body: buildMixcloudFormData(input),
        timeoutMs,
        fetchFn: fetchImpl,
      }
    );

    if (!mixcloudRes.ok || !mixcloudData.url) {
      const detailText = mixcloudData.details ? ` ${JSON.stringify(mixcloudData.details)}` : '';
      mixcloudError = safeErrorMessage(
        `${mixcloudData.error || 'Mixcloud upload failed'}${detailText}`,
        mixcloudRes.status
      );
    } else {
      mixcloudUrl = mixcloudData.url;
      mixcloudWarning = mixcloudData.warning;
      mixcloudLinkSaved = mixcloudData.episodeUpdated === true;
    }
  } catch (error) {
    mixcloudError = error instanceof Error ? error.message : 'Mixcloud upload failed';
  }

  input.onDestinationResult?.({
    destination: 'Mixcloud',
    success: Boolean(mixcloudUrl),
    error: mixcloudError,
  });

  let soundcloudUrl: string | undefined;
  let soundcloudError: string | undefined;
  let soundcloudScheduled = false;
  if (input.soundcloudAccessKey) {
    input.onPhaseChange?.('uploadingSoundcloud');
    try {
      const { response, data } = await fetchWithBody('/api/upload-soundcloud', readResponse, {
        method: 'POST',
        headers: { Authorization: `Bearer ${input.soundcloudAccessKey}` },
        body: buildMixcloudFormData(input),
        timeoutMs,
        fetchFn: fetchImpl,
      });
      if (!response.ok || !data.url) throw new Error(data.error || 'SoundCloud upload failed');
      soundcloudUrl = data.url;
      soundcloudScheduled = data.scheduled === true;
    } catch (error) {
      soundcloudError = error instanceof Error ? error.message : 'SoundCloud upload failed';
    }
    input.onDestinationResult?.({
      destination: 'SoundCloud',
      success: Boolean(soundcloudUrl),
      error: soundcloudError,
    });
  }

  input.onPhaseChange?.('uploadingRadioCult');
  try {
    const { response: uploadRes, data: uploadResult } = await fetchWithBody(
      '/api/upload-media',
      readResponse,
      {
        method: 'POST',
        body: buildRadioCultFormData(input),
        timeoutMs,
        fetchFn: fetchImpl,
      }
    );

    if (!uploadRes.ok || !uploadResult.success || !uploadResult.radiocultMediaId) {
      throw new Error(uploadResult.error || 'RadioCult upload failed');
    }

    radiocultMediaId = uploadResult.radiocultMediaId;
  } catch (error) {
    radioCultError = error instanceof Error ? error.message : 'RadioCult upload failed';
  }

  input.onDestinationResult?.({
    destination: 'RadioCult',
    success: Boolean(radiocultMediaId),
    error: radioCultError,
  });

  // A host-only PATCH is not a successful master upload. If both destinations
  // fail, leave the episode and form untouched so staff can retry the same file.
  if (radiocultMediaId || mixcloudUrl) {
    input.onPhaseChange?.('updatingEpisode');
    try {
      const { response: updateRes, data: updateData } = await fetchWithBody(
        `/api/episodes/${input.episodeId}/archive`,
        readResponse,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            ...(radiocultMediaId ? { radiocult_media_id: radiocultMediaId } : {}),
            ...(mixcloudUrl ? { mixcloud_pending_url: mixcloudUrl } : {}),
            regular_hosts: input.regularHostIds,
            slug: input.episodeSlug,
          }),
          timeoutMs,
          fetchFn: fetchImpl,
        }
      );

      if (!updateRes.ok || updateData.success !== true) {
        throw new Error(updateData.error || 'Failed to update episode');
      }

      archiveUpdated = true;
      if (mixcloudUrl) {
        mixcloudLinkSaved = true;
      }
    } catch (error) {
      archiveError = error instanceof Error ? error.message : 'Failed to update episode';
    }
  }

  if (input.driveAccessKey) {
    input.onPhaseChange?.('uploadingDrive');
    try {
      driveFileId = await uploadMasterToDrive({
        blobUrl: input.blobUrl,
        fileName: input.mediaFileName,
        broadcastDate: input.broadcastDate,
        episodeId: input.episodeId,
        accessKey: input.driveAccessKey,
        fetchFn: fetchImpl,
        timeoutMs,
      });
    } catch (error) {
      driveError = error instanceof Error ? error.message : 'Google Drive upload failed';
    }
    input.onDestinationResult?.({
      destination: 'Google Drive',
      success: Boolean(driveFileId),
      error: driveError,
    });
  }

  const shouldCleanupBlob =
    !soundcloudError && !mixcloudError && !radioCultError && !archiveError && !driveError;

  if (shouldCleanupBlob) {
    try {
      await fetchWithBody('/api/upload-media', readResponse, {
        method: 'POST',
        body: buildCleanupFormData(input.blobUrl),
        timeoutMs,
        fetchFn: fetchImpl,
      });
    } catch {
      // Cleanup failure should not mask a successful upload.
    }
  }

  const hasAnySuccess = Boolean(soundcloudUrl || mixcloudUrl || radiocultMediaId || driveFileId);

  return {
    soundcloudUrl,
    soundcloudError,
    soundcloudScheduled,
    mixcloudUrl,
    mixcloudError,
    mixcloudWarning,
    mixcloudLinkSaved,
    radiocultMediaId,
    radioCultError,
    archiveUpdated,
    archiveError,
    driveFileId,
    driveError,
    blobUrl: input.blobUrl,
    shouldCleanupBlob,
    hasAnySuccess,
  };
}

export async function uploadMasterToDrive(input: {
  blobUrl: string;
  fileName: string;
  broadcastDate: string;
  episodeId: string;
  accessKey: string;
  fetchFn?: UploadFetchFn;
  timeoutMs?: number;
}): Promise<string> {
  const { response, data } = await fetchWithBody('/api/upload-drive', readResponse, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${input.accessKey}` },
    body: JSON.stringify({
      blobUrl: input.blobUrl,
      fileName: input.fileName,
      broadcastDate: input.broadcastDate,
      episodeId: input.episodeId,
    }),
    timeoutMs: input.timeoutMs ?? UPLOAD_CLIENT_TIMEOUT_MS,
    fetchFn: input.fetchFn ?? fetch,
  });
  if (!response.ok || !data.success || !data.fileId)
    throw new Error(data.error || 'Google Drive upload failed');
  return data.fileId;
}

export async function cleanupMasterBlob(
  blobUrl: string,
  fetchFn: UploadFetchFn = fetch
): Promise<void> {
  const { response, data } = await fetchWithBody('/api/upload-media', readResponse, {
    method: 'POST',
    body: buildCleanupFormData(blobUrl),
    fetchFn,
  });
  if (!response.ok || !data.success) throw new Error('Temporary audio cleanup failed');
}

export async function retryMasterToDrive(input: {
  blobUrl: string;
  fileName: string;
  broadcastDate: string;
  episodeId: string;
  accessKey: string;
  canCleanup: boolean;
  fetchFn?: UploadFetchFn;
}): Promise<{ cleanupFailed: boolean }> {
  await uploadMasterToDrive(input);
  if (!input.canCleanup) return { cleanupFailed: false };
  try {
    await cleanupMasterBlob(input.blobUrl, input.fetchFn);
    return { cleanupFailed: false };
  } catch {
    // The Drive upload was confirmed; do not report it as a failed upload.
    return { cleanupFailed: true };
  }
}

function buildMixcloudFormData(input: UploadMasterFlowInput): FormData {
  const fd = new FormData();
  fd.append('mediaUrl', input.blobUrl);
  fd.append('fileName', input.mediaFileName);
  fd.append('cleanup', 'false');
  fd.append('episodeId', input.episodeId);
  fd.append('episodeSlug', input.episodeSlug);
  fd.append('title', input.mixcloudTitle);
  fd.append('tags', JSON.stringify(input.mixcloudTags));
  fd.append('description', input.mixcloudDescription);

  if (input.mixcloudImageUrl) {
    fd.append('imageUrl', input.mixcloudImageUrl);
  }

  if (input.mixcloudHostUsernames.length > 0) {
    fd.append('hosts', JSON.stringify(input.mixcloudHostUsernames));
  }

  fd.append('broadcastDate', input.broadcastDate);
  fd.append('broadcastTime', input.broadcastTime);
  fd.append('duration', input.duration);

  return fd;
}

function buildRadioCultFormData(input: UploadMasterFlowInput): FormData {
  const mediaFormData = new FormData();
  mediaFormData.append('mediaUrl', input.blobUrl);
  mediaFormData.append('fileName', input.mediaFileName);
  mediaFormData.append('cleanup', 'false');
  mediaFormData.append('metadata', JSON.stringify(input.radiocultMetadata));
  return mediaFormData;
}

function buildCleanupFormData(blobUrl: string): FormData {
  const fd = new FormData();
  fd.append('mediaUrl', blobUrl);
  fd.append('cleanupOnly', 'true');
  return fd;
}

async function parseJsonResponse(response: Response): Promise<JsonResponse> {
  const text = await response.text();
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    // Gateways and Next.js can return entire HTML pages when a function fails.
    // A non-JSON 2xx response is not confirmation that an archive was saved.
    throw new Error(
      response.ok ? unexpectedResponse(response.status) : safeErrorMessage(text, response.status)
    );
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error(unexpectedResponse(response.status));
  }
  const result = data as JsonResponse;
  if (result.error !== undefined) {
    result.error = safeErrorMessage(result.error, response.status);
  }
  return result;
}

function unexpectedResponse(status: number): string {
  return `The server returned an unexpected response (HTTP ${status}). Check the destination before retrying.`;
}

function safeErrorMessage(value: unknown, status: number): string {
  if (typeof value !== 'string' || !value.trim() || /<!doctype|<[a-z][^>]*>/i.test(value)) {
    return unexpectedResponse(status);
  }
  const message = value.trim();
  return message.length > 500 ? `${message.slice(0, 497)}...` : message;
}

/**
 * What the form does with a finished flow: `complete` and `partial` clear the
 * form, `failed` keeps the show and file selected so staff can retry.
 */
export type UploadFormOutcome = 'complete' | 'partial' | 'failed';

export function uploadFormOutcome(result: UploadMasterFlowResult): UploadFormOutcome {
  if (
    result.archiveUpdated &&
    result.mixcloudLinkSaved &&
    !result.mixcloudError &&
    !result.radioCultError &&
    !result.soundcloudError &&
    !result.driveError
  ) {
    return 'complete';
  }
  return result.hasAnySuccess ? 'partial' : 'failed';
}

export function buildUploadResultSummary(result: UploadMasterFlowResult): string {
  const parts: string[] = [];

  if (result.mixcloudUrl) {
    parts.push(
      result.mixcloudWarning
        ? `Mixcloud: uploaded (${result.mixcloudWarning})`
        : 'Mixcloud: uploaded'
    );
  } else if (result.mixcloudError) {
    parts.push(`Mixcloud: failed (${result.mixcloudError})`);
  }

  if (result.mixcloudUrl && !result.mixcloudLinkSaved) {
    parts.push(`Mixcloud link NOT saved to the show page — add it manually: ${result.mixcloudUrl}`);
  } else if (result.mixcloudUrl) {
    parts.push('Listen Back goes live on the show page once Mixcloud publishes the upload');
  }

  if (result.soundcloudUrl)
    parts.push(
      `SoundCloud: ${result.soundcloudScheduled ? 'scheduled for after broadcast' : 'uploaded'} (${result.soundcloudUrl})`
    );
  else if (result.soundcloudError) parts.push(`SoundCloud: failed (${result.soundcloudError})`);

  if (result.radiocultMediaId) {
    parts.push('RadioCult: uploaded');
  } else if (result.radioCultError) {
    parts.push(`RadioCult: failed (${result.radioCultError})`);
  }

  if (result.driveFileId) parts.push('Google Drive: uploaded');
  else if (result.driveError) parts.push(`Google Drive: failed (${result.driveError})`);

  if (result.archiveUpdated) {
    parts.push('Website archive: updated');
  } else if (result.archiveError) {
    parts.push(`Website archive: failed (${result.archiveError})`);
  }

  if (!result.shouldCleanupBlob) {
    parts.push(`Raw audio kept at ${result.blobUrl}`);
  }

  return parts.join(' · ');
}

async function readResponse(response: Response) {
  return { response, data: await parseJsonResponse(response) };
}
