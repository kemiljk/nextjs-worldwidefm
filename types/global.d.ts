declare global {
  interface Window {
    Mixcloud?: {
      PlayerWidget(iframe: HTMLIFrameElement): {
        play(): void;
        pause(): void;
        ready: Promise<void>;
        events: Record<'pause' | 'play', { on(listener: () => void): void }>;
      };
    };
  }
}

export {};
