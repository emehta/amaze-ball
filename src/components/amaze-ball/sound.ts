/**
 * The sounds of a steel ball in a plastic maze, made in the browser rather
 * than loaded.
 *
 * A knock is modal synthesis, the way struck objects are usually modelled:
 * a handful of resonances of a small ABS part, each ringing down at its own
 * rate, over a click lasting a millisecond. They are rendered once into
 * buffers, a few variants each, and played back a little faster or slower
 * so no two knocks are identical. The ring of the steel itself is far above
 * what a toy like this lets you hear, so there is no ringing tone: an earlier
 * version had one, and it was what made the knocks sound tingly.
 *
 * The roll is noise shaped into a low rumble with a little grit on top, and
 * it is silent below a small speed. When a sound plays at all is decided in
 * sound-cues.ts.
 *
 * Browsers only allow sound after a gesture, so nothing is created until
 * `wake()` is called from one.
 */
export type Sound = {
  wake(): void;
  /** Whether sound is waiting for a click or tap before the browser lets it play. */
  locked(): boolean;
  setMuted(muted: boolean): void;
  /** Loudness of the roll, from 0 (silent) to 1. */
  roll(level: number): void;
  /** Loudness of a knock against a wall, from 0 to 1. */
  knock(level: number): void;
  drop(): void;
  dispose(): void;
};

export type Mode = { f: number; decay: number; amp: number };

/** What rendering a sound needs of an audio context (an offline one, or a stand-in in tests). */
export type BufferMaker = Pick<BaseAudioContext, "sampleRate" | "createBuffer">;

/** A small moulded rib struck by a ball bearing: a dry "tok". */
export const KNOCK: Mode[] = [
  { f: 1180, decay: 0.014, amp: 1 },
  { f: 2230, decay: 0.009, amp: 0.5 },
  { f: 3460, decay: 0.0055, amp: 0.28 },
  { f: 5150, decay: 0.0035, amp: 0.16 },
];

/** The ball landing in the bottom of the hole: lower, and heavier. */
export const CLONK: Mode[] = [
  { f: 560, decay: 0.045, amp: 1 },
  { f: 1210, decay: 0.026, amp: 0.55 },
  { f: 2050, decay: 0.016, amp: 0.3 },
  { f: 3300, decay: 0.009, amp: 0.16 },
];

/**
 * Render a struck object: each mode a decaying sine at a slightly varied
 * pitch, plus a very short burst of noise for the moment of contact.
 */
export function strike(ctx: BufferMaker, modes: Mode[], spread: number, random: () => number): AudioBuffer {
  const rate = ctx.sampleRate;
  const longest = Math.max(...modes.map((m) => m.decay));
  const length = Math.ceil(rate * (longest * 7 + 0.01));
  const buffer = ctx.createBuffer(1, length, rate);
  const data = buffer.getChannelData(0);
  const tuned = modes.map((m) => ({
    ...m,
    f: m.f * (1 + (random() * 2 - 1) * spread),
    phase: random() * Math.PI * 2,
  }));
  let peak = 0;
  for (let i = 0; i < length; i++) {
    const t = i / rate;
    let s = 0;
    for (const m of tuned) s += m.amp * Math.exp(-t / m.decay) * Math.sin(2 * Math.PI * m.f * t + m.phase);
    s += (random() * 2 - 1) * 0.35 * Math.exp(-t / 0.0009);
    // A 0.4 ms rise, so the start is not itself a click.
    s *= Math.min(1, t / 0.0004);
    data[i] = s;
    peak = Math.max(peak, Math.abs(s));
  }
  for (let i = 0; i < length; i++) data[i] /= peak || 1;
  return buffer;
}

export function noiseBuffer(ctx: BufferMaker, seconds: number, random: () => number): AudioBuffer {
  const buffer = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * seconds), ctx.sampleRate);
  const data = buffer.getChannelData(0);
  // Pink-ish noise (Paul Kellet's filter): even energy per octave, the
  // texture of something rolling rather than hissing.
  let b0 = 0;
  let b1 = 0;
  let b2 = 0;
  for (let i = 0; i < data.length; i++) {
    const white = random() * 2 - 1;
    b0 = 0.99765 * b0 + white * 0.099046;
    b1 = 0.963 * b1 + white * 0.2965164;
    b2 = 0.57 * b2 + white * 1.0526913;
    data[i] = (b0 + b1 + b2 + white * 0.1848) * 0.11;
  }
  return buffer;
}

/** Numbers from a fixed seed, so the same knocks are rendered every time. */
export function seeded(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const VOLUME = 0.8;

type AudioSessionNavigator = Navigator & { audioSession?: { type: string } };

/** `seconds` of silence as a 16-bit mono PCM WAV file. */
export function silentWav(rate = 8000, seconds = 0.1): Uint8Array {
  const samples = Math.round(rate * seconds);
  const bytes = new DataView(new ArrayBuffer(44 + samples * 2));
  const text = (at: number, value: string) => [...value].forEach((ch, i) => bytes.setUint8(at + i, ch.charCodeAt(0)));
  text(0, "RIFF");
  bytes.setUint32(4, 36 + samples * 2, true);
  text(8, "WAVE");
  text(12, "fmt ");
  bytes.setUint32(16, 16, true);
  bytes.setUint16(20, 1, true); // PCM
  bytes.setUint16(22, 1, true); // mono
  bytes.setUint32(24, rate, true);
  bytes.setUint32(28, rate * 2, true);
  bytes.setUint16(32, 2, true);
  bytes.setUint16(34, 16, true);
  text(36, "data");
  bytes.setUint32(40, samples * 2, true);
  return new Uint8Array(bytes.buffer);
}

let silentClip: HTMLAudioElement | null = null;

/**
 * iOS plays Web Audio in the "ambient" session, which the ring/silent
 * switch mutes on the speaker, so with the switch on silent the game made
 * no sound at all on an iPhone. Claiming the "playback" session, as a video
 * or music player does, is not muted by it. Safari 16.4 and later let a
 * page say so (navigator.audioSession, set before the context starts);
 * before that, playing an <audio> element from the gesture moves the page
 * into the playback session, so a tenth of a second of silence is played.
 */
function claimPlaybackSession(): void {
  const session = (navigator as AudioSessionNavigator).audioSession;
  if (session) {
    try {
      if (session.type !== "playback") session.type = "playback";
    } catch {
      // A browser that has the object but refuses the type: nothing to do.
    }
    return;
  }
  const appleTouch = /iP(hone|od|ad)/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  if (!appleTouch) return;
  if (!silentClip) {
    silentClip = new Audio(URL.createObjectURL(new Blob([silentWav().slice().buffer], { type: "audio/wav" })));
    silentClip.setAttribute("playsinline", "");
    silentClip.preload = "auto";
  }
  silentClip.play().catch(() => {});
}

export function createSound(): Sound {
  let context: AudioContext | null = null;
  let master: GainNode | null = null;
  let knocks: AudioBuffer[] = [];
  let clonk: AudioBuffer | null = null;
  let rumble: GainNode | null = null;
  let grit: GainNode | null = null;
  let whirr: GainNode | null = null;
  let tone: BiquadFilterNode | null = null;
  let muted = false;
  let lastKnock = 0;
  let rolling = 0;
  const jitter = seeded(7);

  const wake = () => {
    claimPlaybackSession();
    if (context) {
      // "suspended" before a gesture, "interrupted" on iOS after a call or
      // a trip to another app: either way, try again from this gesture.
      if (context.state !== "running") context.resume().catch(() => {});
      return;
    }
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    const ctx = new Ctor();
    context = ctx;
    if (ctx.state !== "running") ctx.resume().catch(() => {});
    // The unlock older iOS needs: something actually played from inside
    // the gesture. One silent sample.
    const unlock = ctx.createBufferSource();
    unlock.buffer = ctx.createBuffer(1, 1, ctx.sampleRate);
    unlock.connect(ctx.destination);
    unlock.start();

    // A gentle limiter, so a flurry of knocks never clips.
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -10;
    limiter.knee.value = 8;
    limiter.ratio.value = 6;
    limiter.attack.value = 0.002;
    limiter.release.value = 0.12;
    master = ctx.createGain();
    master.gain.value = muted ? 0 : VOLUME;
    master.connect(limiter).connect(ctx.destination);

    const random = seeded(11);
    knocks = [0, 1, 2, 3, 4, 5].map(() => strike(ctx, KNOCK, 0.07, random));
    clonk = strike(ctx, CLONK, 0.03, random);

    // The roll: one loop of noise in three bands. The low rumble is what a
    // desk speaker or headphones give; a phone's speaker cannot play much
    // below 500 Hz at all, so the whirr in the middle is what carries it
    // there, and the grit on top is the ball's contact with the plastic.
    const noise = ctx.createBufferSource();
    noise.buffer = noiseBuffer(ctx, 3, random);
    noise.loop = true;
    tone = ctx.createBiquadFilter();
    tone.type = "lowpass";
    tone.frequency.value = 260;
    tone.Q.value = 0.7;
    rumble = ctx.createGain();
    rumble.gain.value = 0;
    noise.connect(tone).connect(rumble).connect(master);
    const middle = ctx.createBiquadFilter();
    middle.type = "bandpass";
    middle.frequency.value = 1050;
    middle.Q.value = 1.1;
    whirr = ctx.createGain();
    whirr.gain.value = 0;
    noise.connect(middle).connect(whirr).connect(master);
    const band = ctx.createBiquadFilter();
    band.type = "bandpass";
    band.frequency.value = 2600;
    band.Q.value = 0.8;
    grit = ctx.createGain();
    grit.gain.value = 0;
    noise.connect(band).connect(grit).connect(master);
    noise.start();
  };

  // Sources started on a suspended context wait, then all play at once when
  // it resumes: a drop from long ago heard on the next click.
  const running = () => context !== null && context.state === "running";

  const play = (buffer: AudioBuffer, level: number, when: number, brightness: number) => {
    if (!context || !master || !running()) return;
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.playbackRate.value = 0.94 + jitter() * 0.12;
    // A soft knock is a dull one: the higher modes are what a hard one adds.
    const filter = context.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.value = 1800 + brightness * 9000;
    const gain = context.createGain();
    gain.gain.value = level;
    source.connect(filter).connect(gain).connect(master);
    source.start(when);
  };

  return {
    wake,
    locked() {
      return !context || context.state !== "running";
    },
    setMuted(value) {
      muted = value;
      if (context && master) master.gain.setTargetAtTime(value ? 0 : VOLUME, context.currentTime, 0.02);
    },
    roll(level) {
      if (!context || !rumble || !grit || !whirr || !tone) return;
      const l = Math.min(1, Math.max(0, level));
      // Called every frame: a change too small to hear schedules nothing.
      if (Math.abs(l - rolling) < 0.01 && (l > 0 || rolling === 0)) return;
      rolling = l;
      const now = context.currentTime;
      rumble.gain.setTargetAtTime(l * 0.5, now, 0.06);
      whirr.gain.setTargetAtTime(Math.pow(l, 1.3) * 0.24, now, 0.06);
      grit.gain.setTargetAtTime(l * l * 0.08, now, 0.06);
      tone.frequency.setTargetAtTime(200 + l * 700, now, 0.08);
    },
    knock(level) {
      if (!context || knocks.length === 0 || !(level > 0) || !running()) return;
      const now = context.currentTime;
      // Two knocks closer than this are one knock heard twice.
      if (now - lastKnock < 0.03) return;
      lastKnock = now;
      const l = Math.min(1, level);
      play(knocks[Math.floor(jitter() * knocks.length)], 0.08 + 0.55 * Math.pow(l, 1.3), now, l);
    },
    drop() {
      if (!context || !clonk || knocks.length === 0 || !running()) return;
      const now = context.currentTime;
      // Down it goes, then two small settles as it comes to rest.
      play(clonk, 0.6, now, 0.7);
      play(knocks[1], 0.22, now + 0.115, 0.4);
      play(knocks[4], 0.09, now + 0.19, 0.25);
    },
    dispose() {
      context?.close().catch(() => {});
      context = null;
    },
  };
}
