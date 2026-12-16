import type HlsClient from 'hls.js';

declare global {
  interface Window {
    __WWFM_DEBUG_LIVE__?: boolean;
  }
}

interface PlaybackOptions {
  audio: HTMLAudioElement;
  streamUrl: string;
  hlsUrl?: string;
  Hls?: typeof HlsClient;
  preferNative: boolean;
  onLoading: (loading: boolean) => void;
  onStarted: () => void;
  onFailure: () => void;
}

const STALL_RECONNECT_MS = 8000;
const MAX_STREAM_RECONNECTS = 3;

export function supportsNativeHls(audio: HTMLAudioElement) {
  return Boolean(audio.canPlayType('application/vnd.apple.mpegurl'));
}

// Native WebKit can run out of buffered audio at the first adaptive switch.
// Resolve only renditions advertised by this listen's redirected master.
async function nativeRenditions(master: string, signal: AbortSignal) {
  const response = await fetch(master, { credentials: 'omit', cache: 'no-store', signal });
  if (!response.ok) throw new Error('Master unavailable');
  const lines = (await response.text()).split(/\r?\n/).map(line => line.trim());
  const variants = new Map<number, string>();
  for (const [index, line] of lines.entries()) {
    if (!line.startsWith('#EXT-X-STREAM-INF:')) continue;
    const rate = Number(line.match(/[:,]\s*BANDWIDTH=(\d+)/)?.[1]);
    const path = lines[index + 1];
    if (!path || path.startsWith('#') || (rate !== 256000 && rate !== 64000)) continue;
    const url = new URL(path, response.url);
    if (url.protocol === 'https:') variants.set(rate, url.href);
  }
  return variants;
}

// One listen owns all its source attempts. Only the first one is allowed to
// open the master, so a broken HLS session cannot keep displacing Icecast.
export function startLivePlayback({
  audio,
  streamUrl,
  hlsUrl,
  Hls,
  preferNative,
  onLoading,
  onStarted,
  onFailure,
}: PlaybackOptions) {
  const debug =
    process.env.NODE_ENV === 'development' &&
    typeof window !== 'undefined' &&
    window.__WWFM_DEBUG_LIVE__;
  const startTime = performance.now();
  let playAttempt = 0;
  let reconnects = 0;
  let started = false;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let detach: (() => void) | undefined;

  function stop() {
    clearTimeout(retry);
    detach?.();
    detach = undefined;
  }

  let lowRendition: string | undefined;
  function connect(engine: 'native' | 'hls.js' | 'mp3', low?: string) {
    let nativeRate = low ? 64000 : undefined;
    let masterRequest: AbortController | undefined;
    const attempt = ++playAttempt;
    let client: HlsClient | undefined;
    let deadline: ReturnType<typeof setTimeout> | undefined;
    let spinner: ReturnType<typeof setTimeout> | undefined;
    let playing = false;
    let position = 0;

    // Opt-in diagnostics for local playback trials. Never emit URLs or raw errors.
    let lastSample = 0;
    function report(event: string, reason?: string, level = client?.currentLevel) {
      if (!debug || attempt !== playAttempt) return;
      const elapsed = (performance.now() - startTime) / 1000;
      if (event === 'progress' && elapsed - lastSample < 5) return;
      lastSample = elapsed;
      const position = audio.currentTime;
      const ranges = audio.buffered;
      let buffered = 0;
      for (let i = 0; i < ranges.length; i++) {
        if (ranges.start(i) <= position && ranges.end(i) >= position) {
          buffered = ranges.end(i) - position;
          break;
        }
      }
      const bitrate =
        nativeRate ?? (level === undefined ? undefined : client?.levels[level]?.bitrate);
      window.dispatchEvent(
        new CustomEvent('wwfm:playback', {
          detail: { event, engine, elapsed, position, buffered, bitrate, reason },
        })
      );
    }

    function clearStall() {
      clearTimeout(spinner);
      clearTimeout(deadline);
      deadline = undefined;
    }

    function recover(event?: Event) {
      if (attempt !== playAttempt) return;
      if (event?.type === 'ended') report('ended');
      if (event?.type === 'error') report('fatal', 'media-' + audio.error?.code);
      report(engine === 'mp3' && reconnects >= MAX_STREAM_RECONNECTS ? 'exhausted' : 'recover');
      stop();
      if (engine === 'native' && lowRendition && !low) {
        connect('native', lowRendition);
      } else if (engine !== 'mp3') {
        connect('mp3');
      } else if (reconnects < MAX_STREAM_RECONNECTS) {
        onLoading(true);
        retry = setTimeout(() => connect('mp3'), 1000 * ++reconnects);
      } else {
        onFailure();
      }
    }

    function handlePlaying() {
      if (attempt !== playAttempt || playing) return;
      report('playing');
      playing = true;
      position = audio.currentTime;
      clearStall();
      onLoading(false);
      if (!started) {
        started = true;
        onStarted();
      }
    }

    function checkProgress() {
      if (!playing || audio.currentTime <= position) return false;
      position = audio.currentTime;
      reconnects = 0;
      if (deadline !== undefined) {
        report('resumed');
        clearStall();
        onLoading(false);
      }
      if (debug) report('progress');
      return true;
    }

    // A stalled network request can coexist with several seconds of buffered
    // audio. Repeated waiting events must not move the recovery deadline.
    function handleWaiting(event: Event) {
      report(event.type);
      if (!playing || deadline !== undefined) return;
      position = audio.currentTime;
      spinner = setTimeout(() => {
        if (!checkProgress()) onLoading(true);
      }, 1000);
      deadline = setTimeout(() => {
        if (!checkProgress()) recover();
      }, STALL_RECONNECT_MS);
    }

    function handleRejected(error: unknown) {
      if (attempt !== playAttempt) return;
      if ((error as { name?: string })?.name === 'NotAllowedError') {
        report('blocked');
        stop();
        onFailure();
      } else {
        recover();
      }
    }

    audio.addEventListener('playing', handlePlaying);
    audio.addEventListener('timeupdate', checkProgress);
    audio.addEventListener('waiting', handleWaiting);
    audio.addEventListener('stalled', handleWaiting);
    audio.addEventListener('error', recover);
    audio.addEventListener('ended', recover);
    detach = () => {
      report('stop');
      ++playAttempt;
      clearStall();
      audio.removeEventListener('playing', handlePlaying);
      audio.removeEventListener('timeupdate', checkProgress);
      audio.removeEventListener('waiting', handleWaiting);
      audio.removeEventListener('stalled', handleWaiting);
      audio.removeEventListener('error', recover);
      audio.removeEventListener('ended', recover);
      masterRequest?.abort();
      client?.destroy();
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
    };

    report('start');
    onLoading(true);
    deadline = setTimeout(recover, STALL_RECONNECT_MS);
    try {
      if (engine === 'native' && preferNative && hlsUrl && !low) {
        masterRequest = new AbortController();
        // Start within the gesture. Assigning the selected playlist aborts
        // this pending promise, so only its policy rejection is actionable.
        void audio.play().catch(error => {
          if (error?.name === 'NotAllowedError') handleRejected(error);
        });
        void nativeRenditions(hlsUrl, masterRequest.signal)
          .then(variants => {
            if (attempt !== playAttempt) return;
            lowRendition = variants.get(64000);
            const high = variants.get(256000);
            if (!high) return recover();
            nativeRate = 256000;
            audio.src = high;
            audio.load();
            void audio.play().then(handlePlaying, handleRejected);
          })
          .catch(() => recover());
        return;
      }
      if (engine === 'hls.js' && Hls && hlsUrl) {
        // The site's child-src policy excludes blob workers. The default XHR
        // loader resolves relative playlists from the redirected responseURL.
        client = new Hls({ enableWorker: false });
        client.on(Hls.Events.ERROR, (_, data) => {
          if (data.fatal) {
            report('fatal', data.details);
            recover();
          }
        });
        if (debug) {
          client.on(Hls.Events.LEVEL_SWITCHING, (_, data) =>
            report('switching', undefined, data.level)
          );
          client.on(Hls.Events.LEVEL_SWITCHED, (_, data) =>
            report('switched', undefined, data.level)
          );
        }
        client.loadSource(hlsUrl);
        if (attempt !== playAttempt) return;
        client.attachMedia(audio);
      } else {
        audio.src = low ?? (engine === 'native' && hlsUrl ? hlsUrl : streamUrl);
        audio.load();
      }
      // Preserve the initial user gesture, including on native Safari.
      if (attempt === playAttempt) void audio.play().then(handlePlaying, handleRejected);
    } catch (error) {
      handleRejected(error);
    }
  }

  const native = hlsUrl && supportsNativeHls(audio);
  if (native && preferNative) connect('native');
  else if (hlsUrl && Hls?.isSupported()) connect('hls.js');
  else if (native && Hls) connect('native');
  else connect('mp3');
  return stop;
}
