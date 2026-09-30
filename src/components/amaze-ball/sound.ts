/**
 * The sounds of a steel ball in a plastic maze, made as they play rather
 * than loaded: a low roll that rises with speed, a short tick off each wall
 * struck, and a clunk as it drops into the hole.
 *
 * Browsers only allow sound after a gesture, so nothing is created until
 * `wake()` is called from one.
 */
export type Sound = {
  wake(): void;
  setMuted(muted: boolean): void;
  /** Speed from 0 (still) to 1 (as fast as it goes). */
  roll(speed: number): void;
  /** Strength from 0 to 1. */
  tick(strength: number): void;
  drop(): void;
  dispose(): void;
};

type Rolling = { gain: GainNode; band: BiquadFilterNode };

export function createSound(): Sound {
  let context: AudioContext | null = null;
  let master: GainNode | null = null;
  let rolling: Rolling | null = null;
  let noise: AudioBuffer | null = null;
  let muted = false;
  let lastTick = 0;

  const makeNoise = (ctx: AudioContext) => {
    // Brown noise: a random walk, heavy in the lows like a rolling rumble.
    const buffer = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let last = 0;
    for (let i = 0; i < data.length; i++) {
      last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02;
      data[i] = last * 3.5;
    }
    return buffer;
  };

  const wake = () => {
    if (context) {
      // "suspended" before a gesture, "interrupted" on iOS after a call or
      // a trip to another app: either way, try again from this gesture.
      if (context.state !== "running") context.resume().catch(() => {});
      return;
    }
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    context = new Ctor();
    if (context.state !== "running") context.resume().catch(() => {});
    master = context.createGain();
    master.gain.value = muted ? 0 : 0.9;
    master.connect(context.destination);
    noise = makeNoise(context);

    const source = context.createBufferSource();
    source.buffer = noise;
    source.loop = true;
    const band = context.createBiquadFilter();
    band.type = "bandpass";
    band.frequency.value = 220;
    band.Q.value = 0.9;
    const gain = context.createGain();
    gain.gain.value = 0;
    source.connect(band).connect(gain).connect(master);
    source.start();
    rolling = { gain, band };
  };

  const roll = (speed: number) => {
    if (!context || !rolling) return;
    const s = Math.min(1, Math.max(0, speed));
    const now = context.currentTime;
    rolling.gain.gain.setTargetAtTime(Math.pow(s, 1.25) * 0.55, now, 0.05);
    rolling.band.frequency.setTargetAtTime(160 + s * 620, now, 0.08);
  };

  const tick = (strength: number) => {
    if (!context || !master || !noise) return;
    const now = context.currentTime;
    if (now - lastTick < 0.035) return;
    lastTick = now;
    const s = Math.min(1, Math.max(0, strength));
    const level = Math.pow(s, 1.3) * 0.5;

    // The click: a sliver of noise, bright and very short.
    const click = context.createBufferSource();
    click.buffer = noise;
    const high = context.createBiquadFilter();
    high.type = "bandpass";
    high.frequency.value = 2600 + Math.random() * 1400;
    high.Q.value = 2.2;
    const clickGain = context.createGain();
    clickGain.gain.setValueAtTime(level * 2.4, now);
    clickGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.028);
    click.connect(high).connect(clickGain).connect(master);
    click.start(now, Math.random() * 1.5, 0.04);

    // The ring of the steel, which a plastic wall damps almost at once.
    const ring = context.createOscillator();
    ring.type = "sine";
    ring.frequency.value = 1900 + Math.random() * 900;
    const ringGain = context.createGain();
    ringGain.gain.setValueAtTime(level * 0.35, now);
    ringGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.07);
    ring.connect(ringGain).connect(master);
    ring.start(now);
    ring.stop(now + 0.08);
  };

  const drop = () => {
    if (!context || !master) return;
    const start = context.currentTime;
    // The fall, then two smaller settles as it comes to rest in the hole.
    [0, 0.13, 0.22].forEach((delay, i) => {
      if (!context || !master) return;
      const t = start + delay;
      const size = [1, 0.45, 0.2][i];
      const thud = context.createOscillator();
      thud.type = "sine";
      thud.frequency.setValueAtTime(380 - i * 40, t);
      thud.frequency.exponentialRampToValueAtTime(150, t + 0.12);
      const gain = context.createGain();
      gain.gain.setValueAtTime(0.5 * size, t);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.16);
      thud.connect(gain).connect(master);
      thud.start(t);
      thud.stop(t + 0.18);
    });
  };

  return {
    wake,
    setMuted(value) {
      muted = value;
      if (context && master) master.gain.setTargetAtTime(value ? 0 : 0.9, context.currentTime, 0.02);
    },
    roll,
    tick,
    drop,
    dispose() {
      context?.close().catch(() => {});
      context = null;
    },
  };
}
