const sounds = {
  sent: [[1000, 0, 0.04]],
  delivered: [[1250, 0, 0.035], [1550, 0.055, 0.04]],
  received: [[620, 0, 0.1], [830, 0.085, 0.14]],
  receivedInChat: [[830, 0, 0.085]],
  starred: [[1319, 0, 0.16, 0.06], [1760, 0.045, 0.18, 0.06], [2349, 0.095, 0.25, 0.05],
    [3520, 0.045, 0.085, 0.018], [4698, 0.095, 0.12, 0.012]],
  deleted: [[155, 0.105, 0.14, 0.16], [460, 0.11, 0.065, 0.05],
    [690, 0.147, 0.06, 0.035], [540, 0.186, 0.05, 0.02]],
} as const;

let context: AudioContext | undefined;
let trashNoise: AudioBuffer | undefined;

function playTrashNoise(audio: AudioContext, start: number) {
  if (!trashNoise) {
    trashNoise = audio.createBuffer(1, Math.ceil(audio.sampleRate * 0.12), audio.sampleRate);
    const samples = trashNoise.getChannelData(0);
    for (let index = 0; index < samples.length; index++) {
      samples[index] = Math.random() * 2 - 1;
    }
  }

  // A paper swish, followed by the impact and two softer bin rattles.
  const bursts = [
    { offset: 0, duration: 0.105, attack: 0.045, from: 2600, to: 750, volume: 0.09 },
    { offset: 0.105, duration: 0.09, attack: 0.004, from: 1150, to: 410, volume: 0.24 },
    { offset: 0.147, duration: 0.055, attack: 0.004, from: 2100, to: 950, volume: 0.12 },
    { offset: 0.186, duration: 0.045, attack: 0.004, from: 1450, to: 800, volume: 0.07 },
  ];
  for (const { offset, duration, attack, from, to, volume } of bursts) {
    const onset = start + offset;
    const source = audio.createBufferSource();
    source.buffer = trashNoise;
    const filter = audio.createBiquadFilter();
    filter.type = "bandpass";
    filter.frequency.setValueAtTime(from, onset);
    filter.frequency.exponentialRampToValueAtTime(to, onset + duration);
    const gain = audio.createGain();
    gain.gain.setValueAtTime(0.001, onset);
    gain.gain.exponentialRampToValueAtTime(volume, onset + attack);
    gain.gain.exponentialRampToValueAtTime(0.001, onset + duration);
    source.connect(filter).connect(gain).connect(audio.destination);
    source.onended = () => {
      source.disconnect();
      filter.disconnect();
      gain.disconnect();
    };
    source.start(onset, 0, duration);
  }
}

export function enableMessageAudio() {
  const unlock = (event: Event) => {
    if (!event.isTrusted || typeof AudioContext === "undefined") return;
    try {
      context ??= new AudioContext();
      if (context.state !== "running") void context.resume().catch(() => {});
    } catch {
      // Audio availability should never affect chat actions.
    }
  };
  window.addEventListener("click", unlock, true);
  window.addEventListener("keydown", unlock, true);
  return () => {
    window.removeEventListener("click", unlock, true);
    window.removeEventListener("keydown", unlock, true);
  };
}

export function playMessageSound(sound: keyof typeof sounds, delay = 0) {
  if (context?.state !== "running") return;
  const start = context.currentTime + delay;
  if (sound === "deleted") playTrashNoise(context, start);
  for (const [frequency, offset, duration, volume = 0.09] of sounds[sound]) {
    const onset = start + offset;
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.frequency.value = frequency;
    gain.gain.setValueAtTime(0.001, onset);
    gain.gain.exponentialRampToValueAtTime(volume, onset + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.001, onset + duration);
    oscillator.connect(gain).connect(context.destination);
    oscillator.onended = () => {
      oscillator.disconnect();
      gain.disconnect();
    };
    oscillator.start(onset);
    oscillator.stop(onset + duration);
  }
}
