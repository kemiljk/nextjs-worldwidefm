import * as fc from 'fast-check';
import { afterEach, beforeEach, expect, jest, mock, spyOn, test } from 'bun:test';
import type Hls from 'hls.js';
import { startLivePlayback } from '../lib/live-playback';

const master = 'https://radio.example/stream.m3u8';
const mp3 = 'https://radio.example/stream?_hdr=32';

class AudioStub extends EventTarget {
  src = '';
  currentTime = 0;
  canPlayType = () => '';
  play = mock(() => Promise.resolve());
  load() {}
  pause() {}
  removeAttribute(name: string) {
    if (name === 'src') this.src = '';
  }
  emit(name: string) {
    this.dispatchEvent(new Event(name));
  }
}

class HlsStub {
  static Events = { ERROR: 'error' };
  static isSupported = () => true;
  static instances: HlsStub[] = [];
  destroy = mock(() => {});
  loadSource = mock((_url: string) => {});
  error!: (event: string, data: { fatal: boolean }) => void;
  constructor() {
    HlsStub.instances.push(this);
  }
  on(event: string, callback: HlsStub['error']) {
    if (event === 'error') this.error = callback;
  }
  attachMedia() {}
}

class UnsupportedHls extends HlsStub {
  static isSupported = () => false;
}

beforeEach(() => {
  jest.useFakeTimers();
  HlsStub.instances = [];
});
afterEach(() => {
  mock.restore();
  jest.useRealTimers();
});

function listen(
  options: Partial<Parameters<typeof startLivePlayback>[0]> = {},
  audio = new AudioStub()
) {
  const onLoading = mock((_loading: boolean) => {});
  const onStarted = mock(() => {});
  const onFailure = mock(() => {});
  const stop = startLivePlayback({
    audio: audio as unknown as HTMLAudioElement,
    streamUrl: mp3,
    hlsUrl: master,
    Hls: HlsStub as unknown as typeof Hls,
    preferNative: false,
    onStarted,
    onLoading,
    onFailure,
    ...options,
  });
  return { audio, stop, onLoading, onStarted, onFailure };
}

function stubMaster(body: string) {
  const response = new Response(body);
  Object.defineProperty(response, 'url', { value: 'https://radio.example/session/master.m3u8' });
  return spyOn(globalThis, 'fetch').mockResolvedValue(response);
}

test('native Safari uses the redirected master and steps down once before MP3', async () => {
  const request = stubMaster(
    '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=64000\nlow.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=256000\nhigh.m3u8'
  );
  const audio = new AudioStub();
  audio.canPlayType = () => 'maybe';
  const native = listen({ preferNative: true }, audio);
  expect(audio.play).toHaveBeenCalledTimes(1);
  expect(request).toHaveBeenCalledWith(master, expect.objectContaining({ credentials: 'omit' }));
  await new Promise<void>(resolve => setImmediate(resolve));
  expect(audio.src).toBe('https://radio.example/session/high.m3u8');
  audio.emit('waiting');
  jest.advanceTimersByTime(8000);
  expect(audio.src).toBe('https://radio.example/session/low.m3u8');
  audio.emit('ended');
  expect(audio.src).toBe(mp3);
  expect(request).toHaveBeenCalledTimes(1);
  expect(HlsStub.instances).toHaveLength(0);
  native.stop();
});

test('native cancellation ignores a late master and unavailable renditions are skipped', async () => {
  const audio = new AudioStub();
  audio.canPlayType = () => 'maybe';
  const request = stubMaster('#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=64000\nlow.m3u8');
  const pending = listen({ preferNative: true }, audio);
  pending.stop();
  await new Promise<void>(resolve => setImmediate(resolve));
  expect(audio.src).toBe('');
  expect(request.mock.calls[0][1]?.signal?.aborted).toBe(true);
  stubMaster('#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=64000\nlow.m3u8');
  const next = listen({ preferNative: true }, audio);
  await new Promise<void>(resolve => setImmediate(resolve));
  expect(audio.src).toBe('https://radio.example/session/low.m3u8');
  audio.emit('error');
  expect(audio.src).toBe(mp3);
  next.stop();
});

test('a positive media hint does not override MSE outside Safari', () => {
  const audio = new AudioStub();
  audio.canPlayType = () => 'maybe';
  const mse = listen({}, audio);
  expect(HlsStub.instances[0].loadSource).toHaveBeenCalledWith(master);
  mse.stop();
  const fallback = listen({ Hls: UnsupportedHls as unknown as typeof Hls }, audio);
  expect(audio.src).toBe(master);
  fallback.stop();
});

test('unset HLS and unsupported browsers start MP3 within the gesture', () => {
  for (const options of [
    { hlsUrl: undefined },
    { Hls: undefined },
    { Hls: UnsupportedHls as unknown as typeof Hls },
  ]) {
    const { audio, stop } = listen(options);
    expect(audio.src).toBe(mp3);
    expect(audio.play).toHaveBeenCalledTimes(1);
    expect(HlsStub.instances).toHaveLength(0);
    stop();
  }
});

test('only fatal HLS errors switch source, and recovery is part of the same listen', () => {
  const { audio, onStarted, stop } = listen();
  const hls = HlsStub.instances[0];
  audio.emit('playing');
  hls.error('error', { fatal: false });
  expect(hls.destroy).not.toHaveBeenCalled();
  hls.error('error', { fatal: true });
  expect(hls.destroy).toHaveBeenCalledTimes(1);
  expect(audio.src).toBe(mp3);
  audio.emit('playing');
  hls.error('error', { fatal: true });
  expect(audio.play).toHaveBeenCalledTimes(2);
  expect(onStarted).toHaveBeenCalledTimes(1);
  stop();
});

test('a delayed download with advancing media time shows no spinner or reconnect', () => {
  const { audio, onLoading, stop } = listen();
  audio.emit('playing');
  onLoading.mockClear();
  audio.emit('stalled');
  audio.currentTime = 0.5;
  jest.advanceTimersByTime(1000);
  audio.emit('timeupdate');
  jest.advanceTimersByTime(8000);
  expect(onLoading).not.toHaveBeenCalledWith(true);
  expect(audio.play).toHaveBeenCalledTimes(1);
  stop();
});

test('a frozen playlist gets one deadline even when waiting repeats', () => {
  const { audio, onLoading, stop } = listen();
  audio.emit('playing');
  audio.emit('waiting');
  jest.advanceTimersByTime(4000);
  expect(onLoading).toHaveBeenLastCalledWith(true);
  audio.emit('stalled');
  jest.advanceTimersByTime(4000);
  expect(audio.src).toBe(mp3);
  expect(audio.play).toHaveBeenCalledTimes(2);
  stop();
});

test('cancel during recovery prevents a later reconnect or stale play rejection', async () => {
  const audio = new AudioStub();
  let reject!: (reason: Error) => void;
  audio.play.mockImplementation(
    () =>
      new Promise<void>((_, fail) => {
        reject = fail;
      })
  );
  const { stop, onFailure, onStarted } = listen({}, audio);
  audio.emit('ended');
  expect(audio.src).toBe(mp3);
  audio.emit('error');
  stop();
  reject(new DOMException('Blocked', 'NotAllowedError'));
  await Promise.resolve();
  audio.emit('playing');
  jest.advanceTimersByTime(30000);
  expect(audio.play).toHaveBeenCalledTimes(2);
  expect(onFailure).not.toHaveBeenCalled();
  expect(onStarted).not.toHaveBeenCalled();
});

test('MP3 retries are bounded and a new listen starts from the stable master', () => {
  const { audio, onFailure, stop } = listen();
  audio.emit('error');
  expect(audio.src).toBe(mp3);
  for (const delay of [1000, 2000, 3000]) {
    audio.emit('error');
    jest.advanceTimersByTime(delay);
  }
  audio.emit('error');
  jest.advanceTimersByTime(30000);
  expect(audio.play).toHaveBeenCalledTimes(5);
  expect(onFailure).toHaveBeenCalledTimes(1);
  stop();
  const retry = listen({}, audio);
  expect(HlsStub.instances[1].loadSource).toHaveBeenCalledWith(master);
  retry.stop();
});

test('a blocked gesture offers manual retry without background attempts', async () => {
  const audio = new AudioStub();
  audio.play.mockImplementation(() =>
    Promise.reject(new DOMException('Blocked', 'NotAllowedError'))
  );
  const { onFailure, stop } = listen({}, audio);
  await Promise.resolve();
  jest.advanceTimersByTime(30000);
  expect(onFailure).toHaveBeenCalledTimes(1);
  expect(audio.play).toHaveBeenCalledTimes(1);
  stop();
});

test('a624349, cfa4e06 — cancellation is final under arbitrary stalls, late events, and retry timers', async () => {
  const events = fc.array(
    fc.constantFrom('error', 'ended', 'waiting', 'playing', 'stalled', 'tick', 'fatal'),
    { maxLength: 20 }
  );
  await fc.assert(
    fc.asyncProperty(events, events, async (before, after) => {
      const { audio, stop, onFailure, onStarted, onLoading } = listen();
      const client = HlsStub.instances.at(-1)!;
      const emit = (event: string) => {
        if (event === 'tick') jest.advanceTimersByTime(8500);
        else if (event === 'fatal') client.error('error', { fatal: true });
        else audio.emit(event);
      };
      before.forEach(emit);
      stop();
      const calls = () =>
        [audio.play, onFailure, onStarted, onLoading].map(fn => fn.mock.calls.length);
      const stopped = calls();
      after.forEach(emit);
      await Promise.resolve();
      jest.advanceTimersByTime(60000);
      expect(calls()).toEqual(stopped);
    })
  );
});
