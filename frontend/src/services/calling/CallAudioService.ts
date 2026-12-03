const basePath = "/sounds/calls";
const sounds = {
  incoming: { path: `${basePath}/incoming.wav`, loop: true },
  ringback: { path: `${basePath}/ringback.wav`, loop: true },
  connected: { path: `${basePath}/connected.wav`, loop: false },
  ended: { path: `${basePath}/ended.wav`, loop: false },
  busy: { path: `${basePath}/busy.wav`, loop: false },
  failed: { path: `${basePath}/failed.wav`, loop: false },
} as const;

export type CallSound = keyof typeof sounds;
type Playback = { sound: CallSound; audio?: HTMLAudioElement };

const release = (audio: HTMLAudioElement) => {
  audio.onended = null;
  audio.onerror = null;
  try {
    audio.pause();
    audio.currentTime = 0;
  } catch {
    // Unloading still releases the source if the element could not be reset.
  }
  try {
    audio.removeAttribute("src");
    audio.load();
  } catch {
    // Local feedback is optional, including on media API failures.
  }
};

class CallAudioService {
  private current?: Playback;

  play(sound: CallSound): void {
    if (typeof window === "undefined" || typeof Audio === "undefined" || this.current?.sound === sound) return;
    this.stop();
    const playback = { sound };
    this.current = playback;
    this.start(playback);
  }

  stopLoop(): void {
    if (this.current && sounds[this.current.sound].loop) this.stop();
  }

  stop(): void {
    const playback = this.current;
    this.current = undefined;
    this.removeGestureListeners();
    if (playback?.audio) release(playback.audio);
  }

  private readonly retryOnGesture = (event: Event) => {
    if (!event.isTrusted || !this.current || this.current.audio) return;
    this.removeGestureListeners();
    this.start(this.current);
  };

  private removeGestureListeners() {
    if (typeof window === "undefined") return;
    window.removeEventListener("click", this.retryOnGesture);
    window.removeEventListener("keydown", this.retryOnGesture);
  }

  private start(playback: Playback) {
    const { path, loop } = sounds[playback.sound];
    let audio: HTMLAudioElement;
    try {
      audio = new Audio(path);
      audio.loop = loop;
      audio.volume = playback.sound === "incoming" ? 0.35 : 0.25;
      playback.audio = audio;
      audio.onended = audio.onerror = () => {
        if (this.current === playback && playback.audio === audio) this.stop();
      };
      void audio.play().then(() => {
        if (this.current !== playback || playback.audio !== audio) release(audio);
      }).catch((error: unknown) => this.handleFailure(playback, error));
    } catch (error) {
      this.handleFailure(playback, error);
    }
  }

  private handleFailure(playback: Playback, error: unknown) {
    if (this.current !== playback) return;
    const blocked = error && typeof error === "object" && "name" in error && error.name === "NotAllowedError";
    if (!sounds[playback.sound].loop || !blocked) {
      this.stop();
      return;
    }
    if (playback.audio) release(playback.audio);
    playback.audio = undefined;
    window.addEventListener("click", this.retryOnGesture);
    window.addEventListener("keydown", this.retryOnGesture);
  }
}

export const callAudioService = new CallAudioService();
