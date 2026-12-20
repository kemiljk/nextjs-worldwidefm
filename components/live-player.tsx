'use client';

import { useRef, useEffect, useState, useCallback } from 'react';
import { Play, Pause, Loader2 } from 'lucide-react';
import { useMediaPlayer } from '@/components/providers/media-player-provider';
import { usePlausible } from 'next-plausible';
import Link from 'next/link';
import type Hls from 'hls.js';
import { startLivePlayback, supportsNativeHls } from '@/lib/live-playback';
import { getLiveStatus } from '@/lib/live-status';

declare global {
  interface Window {
    io?: (
      url: string,
      options?: {
        auth?: Record<string, string>;
        transports?: string[];
        query?: Record<string, string>;
      }
    ) => {
      on: (event: string, callback: (data?: unknown) => void) => void;
      off: (event: string, callback?: (data?: unknown) => void) => void;
      disconnect: () => void;
      connected: boolean;
    };
  }
}

interface StreamState {
  loading: boolean;
  error: string | null;
}

interface LiveMetadata {
  content?: {
    title?: string;
    artist?: string;
    image?: string;
  };
  metadata?: {
    bitrate?: number;
    listeners?: number;
  };
}

interface ScheduleShowInfo {
  name: string;
  url: string;
  slug: string | null;
  endsAt?: string;
}

const LIVE_CURRENT_POLL_MS = Number(process.env.NEXT_PUBLIC_LIVE_CURRENT_POLL_MS);

const hlsUrl = process.env.NEXT_PUBLIC_RADIOCULT_HLS_URL;

export default function LivePlayer() {
  const { isLivePlaying, playLive, pauseLive, liveVolume } = useMediaPlayer();
  const plausible = usePlausible();

  const [streamState, setStreamState] = useState<StreamState>({
    loading: false,
    error: null,
  });

  const [liveMetadata, setLiveMetadata] = useState<LiveMetadata>({});
  const [matchingShowSlug, setMatchingShowSlug] = useState<string | null>(null);
  const [scheduleShow, setScheduleShow] = useState<ScheduleShowInfo | null>(null);
  const scheduleShowRef = useRef<ScheduleShowInfo | null>(null);

  // If we receive metadata from WebSocket, we can show show info.
  // Playback should not depend on metadata availability.
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const socketRef = useRef<ReturnType<NonNullable<typeof window.io>> | null>(null);
  const reconnectTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const mountedRef = useRef(true);
  const stopPlayback = useRef<(() => void) | undefined>(undefined);
  const hlsLibrary = useRef<typeof Hls | undefined>(undefined);
  const preferNative = useRef(false);

  const streamUrl = process.env.NEXT_PUBLIC_RADIOCULT_STREAM_URL;
  const stationId = process.env.NEXT_PUBLIC_RADIOCULT_STATION_ID;
  const apiKey = process.env.NEXT_PUBLIC_RADIOCULT_PUBLISHABLE_KEY;

  useEffect(() => {
    let boundaryTimeout: ReturnType<typeof setTimeout> | undefined;
    let refreshTimeout: ReturnType<typeof setTimeout> | undefined;
    let inFlight = false;
    const controller = new AbortController();
    const fetchCurrentShow = async () => {
      if (inFlight || controller.signal.aborted) return;
      inFlight = true;
      clearTimeout(refreshTimeout);
      let knownBoundary = false;
      try {
        const response = await fetch('/api/live/current', {
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]),
        });
        if (!response.ok) return;
        const data = await response.json();
        if (!data.success || controller.signal.aborted) return;

        clearTimeout(boundaryTimeout);
        if (data.scheduleShow) {
          setScheduleShow(data.scheduleShow);
          scheduleShowRef.current = data.scheduleShow;
        } else {
          setScheduleShow(null);
          scheduleShowRef.current = null;
        }

        if (data.success && data.currentEvent && !data.scheduleShow) {
          setLiveMetadata({
            content: {
              title: data.currentEvent.showName,
              artist: data.currentEvent.artists?.[0]?.name,
              image: data.currentEvent.imageUrl,
            },
          });

          setMatchingShowSlug(data.matchingShowSlug || null);
        } else if (!data.scheduleShow) {
          setLiveMetadata({});
          setMatchingShowSlug(null);
        }
        const endsAt = Date.parse(data.scheduleShow?.endsAt || data.currentEvent?.endTime || '');
        if (Number.isFinite(endsAt) && endsAt > Date.now()) {
          knownBoundary = true;
          boundaryTimeout = setTimeout(
            () => {
              setScheduleShow(null);
              scheduleShowRef.current = null;
              setMatchingShowSlug(null);
              setLiveMetadata({});
              void fetchCurrentShow();
            },
            Math.max(1000, Math.min(endsAt - Date.now(), 2147483647))
          );
        }
      } catch {
        // Preserve the last valid label; audio and WebSocket remain independent.
      } finally {
        inFlight = false;
        // A known handover has its own precise timer. Check for unscheduled
        // changes less often, and recover quickly from missing metadata.
        if (!controller.signal.aborted && document.visibilityState === 'visible') {
          refreshTimeout = setTimeout(
            refreshVisible,
            LIVE_CURRENT_POLL_MS || (knownBoundary ? 15 : 2) * 60_000
          );
        }
      }
    };

    const refreshVisible = () => {
      if (document.visibilityState === 'visible') void fetchCurrentShow();
    };
    void fetchCurrentShow();
    document.addEventListener('visibilitychange', refreshVisible);
    return () => {
      controller.abort();
      clearTimeout(boundaryTimeout);
      clearTimeout(refreshTimeout);
      document.removeEventListener('visibilitychange', refreshVisible);
    };
  }, []);

  useEffect(() => {
    const audio = new Audio();
    audio.preload = 'none';
    audio.crossOrigin = 'anonymous';
    audioRef.current = audio;
    preferNative.current =
      /Version\/.*Safari\//.test(navigator.userAgent) && supportsNativeHls(audio);

    if (hlsUrl && !preferNative.current) {
      // Prepare the decoder without opening a station session. An early click
      // can still play MP3 synchronously if the chunk is slow or unavailable.
      void import('hls.js')
        .then(({ default: Hls }) => {
          if (audioRef.current === audio) hlsLibrary.current = Hls;
        })
        .catch(() => {});
    }

    return () => {
      stopPlayback.current?.();
      stopPlayback.current = undefined;
      audioRef.current = null;
    };
  }, []);

  const connectWebSocket = useCallback(() => {
    if (!mountedRef.current || !stationId || !apiKey) {
      if (!stationId || !apiKey) {
        console.warn('RadioCult WebSocket: Missing station ID or API key');
      }
      return;
    }

    if (socketRef.current?.connected) {
      return;
    }

    if (socketRef.current) {
      socketRef.current.disconnect();
      socketRef.current = null;
    }

    try {
      // Using Socket.IO as mentioned in RadioCult API docs
      if (typeof window !== 'undefined' && window.io) {
        const socket = window.io('https://api.radiocult.fm', {
          auth: {
            'x-api-key': apiKey,
          },
          transports: ['websocket'],
          query: {
            stationId: stationId,
          },
        });

        socket.on('player-metadata', (data?: unknown) => {
          const metadata = data as
            | {
                status?: string;
                content?: { title?: string; artist?: string; image?: string; name?: string };
                metadata?: {
                  bitrate?: number;
                  listeners?: number;
                  title?: string;
                  artist?: string;
                };
              }
            | undefined;

          if (metadata) {
            if (scheduleShowRef.current) {
              return;
            }

            const contentTitle =
              metadata.content?.name || metadata.content?.title || metadata.metadata?.title;
            const contentArtist = metadata.content?.artist || metadata.metadata?.artist;

            setMatchingShowSlug(null);
            setLiveMetadata({
              content: {
                title: contentTitle,
                artist: contentArtist,
                image: metadata.content?.image,
              },
              metadata: metadata.metadata,
            });
          }
        });

        socket.on('disconnect', () => {
          if (!mountedRef.current) {
            return;
          }
          // Attempt reconnection - don't clear metadata yet
          reconnectTimeoutRef.current = setTimeout(connectWebSocket, 1000);
        });

        socket.on('error', (error?: unknown) => {
          console.error('RadioCult WebSocket error:', error);
        });

        socketRef.current = socket;
      }
    } catch (error) {
      console.error('WebSocket connection error:', error);
    }
  }, [stationId, apiKey]);

  useEffect(() => {
    mountedRef.current = true;

    if (!stationId || !apiKey) {
      return () => {
        mountedRef.current = false;
      };
    }

    let script: HTMLScriptElement | null = null;

    if (typeof window !== 'undefined') {
      if (window.io) {
        connectWebSocket();
      } else {
        script = document.createElement('script');
        script.src = 'https://cdn.socket.io/4.7.2/socket.io.min.js';
        script.async = true;
        script.onload = () => {
          if (mountedRef.current) {
            connectWebSocket();
          }
        };
        script.onerror = () => {
          console.error('[LivePlayer] Failed to load Socket.IO');
        };
        document.head.appendChild(script);
      }
    }

    return () => {
      mountedRef.current = false;
      if (reconnectTimeoutRef.current) {
        clearTimeout(reconnectTimeoutRef.current);
        reconnectTimeoutRef.current = null;
      }
      if (socketRef.current) {
        socketRef.current.disconnect();
        socketRef.current = null;
      }
      if (script?.parentNode) {
        script.parentNode.removeChild(script);
      }
    };
  }, [connectWebSocket, stationId, apiKey]);

  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.volume = liveVolume;
    }
  }, [liveVolume]);

  useEffect(() => {
    if (!isLivePlaying && stopPlayback.current) {
      stopPlayback.current();
      stopPlayback.current = undefined;
      setStreamState(prev => ({ ...prev, loading: false }));
    }
  }, [isLivePlaying]);

  const handlePlayPause = () => {
    const audio = audioRef.current;
    if (!streamUrl || !audio) return;

    const eventToPlay = {
      showName: scheduleShow?.name || liveMetadata.content?.title || 'Live Stream',
      ...liveMetadata.content,
    };
    const props = { show: eventToPlay.showName };

    if (isLivePlaying) {
      stopPlayback.current?.();
      stopPlayback.current = undefined;
      setStreamState({ loading: false, error: null });
      pauseLive();
      plausible('Live Stream Paused', { props });
      return;
    }

    // Claim the shared player immediately so archive playback can interrupt
    // even a pending start. Only count the listen once audio actually starts.
    playLive(eventToPlay);
    stopPlayback.current = startLivePlayback({
      audio,
      streamUrl,
      hlsUrl,
      Hls: hlsLibrary.current,
      preferNative: preferNative.current,
      onLoading: loading => setStreamState({ loading, error: null }),
      onStarted: () => plausible('Live Stream Played', { props }),
      onFailure: () => {
        setStreamState({ loading: false, error: 'Stream connection failed' });
        pauseLive();
      },
    });
  };

  const hasScheduleShow = Boolean(scheduleShow?.name);
  const hasMetadata = Boolean(liveMetadata.content?.title);
  const canPlay = Boolean(streamUrl);

  const currentTitle = scheduleShow?.name || liveMetadata.content?.title || '';
  const { isOnAir, isPlaylist } = getLiveStatus({
    scheduleShowName: scheduleShow?.name,
    streamTitle: liveMetadata.content?.title,
  });

  const displayName = hasScheduleShow
    ? scheduleShow!.name
    : hasMetadata
      ? isPlaylist
        ? 'Check out our schedule'
        : currentTitle
      : canPlay
        ? 'Live Stream'
        : 'Stream unavailable';

  const linkHref = hasScheduleShow
    ? scheduleShow!.url
    : hasMetadata
      ? isPlaylist
        ? '/schedule'
        : matchingShowSlug
          ? `/episode/${matchingShowSlug}`
          : '/schedule'
      : undefined;

  return (
    <div className='fixed top-0 bg-almostblack text-white dark:bg-black dark:text-white z-50 flex items-center transition-all duration-300 h-11 left-0 right-0 max-w-full md:pr-36'>
      <div className='ml-1 shrink-0'>
        <button
          className='size-11 flex items-center justify-center rounded-full transition-colors disabled:opacity-100 text-white'
          aria-label={isLivePlaying ? 'Pause live stream' : 'Play live stream'}
          data-testid='live-player-toggle'
          data-state={isLivePlaying ? 'playing' : 'paused'}
          data-loading={streamState.loading ? 'true' : 'false'}
          disabled={!canPlay}
          onClick={handlePlayPause}
        >
          {isLivePlaying && streamState.loading ? (
            <Loader2 className='h-3 w-3 animate-spin' />
          ) : isLivePlaying ? (
            <Pause fill='white' className='size-5' />
          ) : (
            <Play fill='white' className='size-5' />
          )}
        </button>
      </div>
      <div className='flex items-center mr-2 gap-2 overflow-hidden flex-1'>
        {canPlay && isOnAir && (
          <span
            className='flex shrink-0 items-center gap-1 text-m7 font-mono uppercase'
            data-testid='live-player-live-indicator'
          >
            <span aria-hidden='true' className='size-1.5 rounded-full bg-red-500' />
            Live
          </span>
        )}
        {linkHref ? (
          <Link
            href={linkHref}
            className='text-m7 font-mono uppercase truncate hover:underline transition-all'
            data-testid='live-player-label'
          >
            {displayName}
          </Link>
        ) : (
          <div className='text-m7 font-mono uppercase truncate' data-testid='live-player-label'>
            {displayName}
          </div>
        )}
        {streamState.error && streamUrl ? (
          <a
            href={streamUrl}
            target='_blank'
            rel='noopener noreferrer'
            className='text-m7 font-mono uppercase whitespace-nowrap shrink-0 underline'
            data-testid='live-player-fallback-link'
          >
            Open stream
          </a>
        ) : null}
      </div>
    </div>
  );
}
