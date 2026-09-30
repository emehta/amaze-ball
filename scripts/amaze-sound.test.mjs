/**
 * The sounds, checked without speakers: a knock rendered the way the page
 * renders it must be short and dry, sit where a phone's speaker can play it,
 * and the silent clip that lets an iPhone play through its silent switch must
 * be a real WAV file of silence.
 *
 *   npm test
 */
import assert from "node:assert/strict";

const S = await import("@/components/amaze-ball/sound");
const { seededRandom } = await import("@/components/amaze-ball/random");

let failures = 0;
function check(name, fn) {
  try {
    fn();
    console.log(`ok   ${name}`);
  } catch (error) {
    failures++;
    console.log(`FAIL ${name}\n     ${error.message}`);
  }
}

// Enough of an AudioContext to render into.
const RATE = 48000;
const context = {
  sampleRate: RATE,
  createBuffer(channels, length, rate) {
    const data = new Float32Array(length);
    return { length, sampleRate: rate, duration: length / rate, numberOfChannels: channels, getChannelData: () => data };
  },
};

/** Energy at one frequency (Goertzel), over the whole buffer. */
function energyAt(samples, frequency) {
  const k = (2 * Math.PI * frequency) / RATE;
  const c = 2 * Math.cos(k);
  let s1 = 0;
  let s2 = 0;
  for (const x of samples) {
    const s0 = x + c * s1 - s2;
    s2 = s1;
    s1 = s0;
  }
  return s1 * s1 + s2 * s2 - c * s1 * s2;
}

const rms = (samples, from = 0, to = samples.length) => {
  let sum = 0;
  for (let i = from; i < to; i++) sum += samples[i] * samples[i];
  return Math.sqrt(sum / Math.max(1, to - from));
};

const knock = S.strike(context, S.KNOCK, 0.07, seededRandom(11)).getChannelData(0);
const clonk = S.strike(context, S.CLONK, 0.03, seededRandom(11)).getChannelData(0);

check("a knock is short and dry: gone within 80 ms, no ring left at its end", () => {
  const peak = Math.max(...knock.map(Math.abs));
  assert.ok(Math.abs(peak - 1) < 1e-6, "normalised to full scale");
  // The last moment above -40 dB of the peak.
  let last = 0;
  for (let i = 0; i < knock.length; i++) if (Math.abs(knock[i]) > 0.01) last = i;
  assert.ok(last / RATE < 0.08, `still audible at ${((last / RATE) * 1000).toFixed(0)} ms`);
  assert.ok(rms(knock, Math.floor(knock.length * 0.8)) < 0.002, "rings on at the end");
  const mean = knock.reduce((a, b) => a + b, 0) / knock.length;
  assert.ok(Math.abs(mean) < 0.01, "no offset that would thump the speaker");
});

check("a knock sits where a phone's speaker plays: almost none of it below 500 Hz", () => {
  const low = [100, 200, 300, 400].reduce((sum, f) => sum + energyAt(knock, f), 0);
  const body = [1000, 1180, 1400, 2230, 3460].reduce((sum, f) => sum + energyAt(knock, f), 0);
  assert.ok(body > low * 50, `body ${body.toExponential(2)} against lows ${low.toExponential(2)}`);
});

check("the ball landing in the hole is lower and heavier than a knock", () => {
  const pitch = (samples) => {
    let best = 0;
    let at = 0;
    for (let f = 300; f < 3000; f += 10) {
      const e = energyAt(samples, f);
      if (e > best) {
        best = e;
        at = f;
      }
    }
    return at;
  };
  assert.ok(pitch(clonk) < pitch(knock) * 0.7, `clonk ${pitch(clonk)} Hz, knock ${pitch(knock)} Hz`);
  assert.ok(clonk.length > knock.length);
});

check("the roll's noise is noise: level, centred, and not silent", () => {
  const noise = S.noiseBuffer(context, 1, seededRandom(3)).getChannelData(0);
  const level = rms(noise);
  assert.ok(level > 0.05 && level < 0.5, `rms ${level.toFixed(3)}`);
  const mean = noise.reduce((a, b) => a + b, 0) / noise.length;
  assert.ok(Math.abs(mean) < 0.05);
});

check("the silent clip is a valid WAV of silence, a tenth of a second long", () => {
  const wav = S.silentWav();
  const text = (at, n) => String.fromCharCode(...wav.slice(at, at + n));
  const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
  assert.equal(text(0, 4), "RIFF");
  assert.equal(text(8, 4), "WAVE");
  assert.equal(text(12, 4), "fmt ");
  assert.equal(view.getUint16(20, true), 1, "PCM");
  assert.equal(view.getUint16(22, true), 1, "mono");
  assert.equal(view.getUint32(24, true), 8000);
  assert.equal(view.getUint16(34, true), 16);
  assert.equal(text(36, 4), "data");
  assert.equal(view.getUint32(40, true), 1600);
  assert.equal(view.getUint32(4, true), wav.length - 8);
  assert.ok(wav.slice(44).every((b) => b === 0), "silence");
});

if (failures) {
  console.log(`\n${failures} failed`);
  process.exit(1);
}
