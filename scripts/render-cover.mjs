/**
 * Render the project cover frame by frame from the /cover stage.
 *
 *   npm run dev                      (in another terminal)
 *   node scripts/render-cover.mjs <out-dir> [--dpr 2] [--every 1] [--url http://localhost:3000/cover]
 *   node scripts/render-cover.mjs <master.mkv> --master [--dpr 2]
 *
 * With --master, frames are not written out: each is piped to ffmpeg,
 * scaled down to the card's 800 by 1000 with Lanczos, and kept losslessly
 * (FFV1), since 912 PNGs at twice that size come to several gigabytes.
 *
 * Headless Chrome on the GPU (Metal on a Mac; SwiftShader managed under one
 * frame a second), sRGB forced so the frames do not depend on the display.
 * The stage draws each frame from its number alone, so frames can be
 * rendered in any order and the loop is seamless: frame FRAMES is frame 0.
 * Then scripts/encode-cover.sh.
 */
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const args = process.argv.slice(2);
const out = args[0];
if (!out) throw new Error("usage: node scripts/render-cover.mjs <out-dir> [--dpr 2] [--every 1] [--url …]");
const option = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : fallback;
};
const dpr = Number(option("dpr", 2));
const every = Number(option("every", 1));
const url = option("url", "http://localhost:3000/cover");
const master = args.includes("--master");
if (!master) mkdirSync(out, { recursive: true });
const encoder = master
  ? spawn(
      "ffmpeg",
      ["-y", "-loglevel", "error", "-f", "image2pipe", "-framerate", "60", "-c:v", "png", "-i", "-", "-vf", "scale=800:1000:flags=lanczos", "-c:v", "ffv1", "-level", "3", "-pix_fmt", "bgr0", out],
      { stdio: ["pipe", "inherit", "inherit"] },
    )
  : null;

const port = 9400 + Math.floor(Math.random() * 500);
const profile = join(tmpdir(), `amaze-cover-${port}`);
const chrome = spawn(
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  [
    "--headless=new",
    "--hide-scrollbars",
    "--no-first-run",
    "--use-mock-keychain",
    "--use-angle=metal",
    "--enable-gpu",
    "--force-color-profile=srgb",
    "--font-render-hinting=none",
    "--disable-lcd-text",
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${profile}`,
    "about:blank",
  ],
  { stdio: "ignore" },
);
const cleanup = () => {
  try {
    chrome.kill("SIGKILL");
  } catch {}
  rmSync(profile, { recursive: true, force: true });
};
process.on("exit", cleanup);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let target;
for (let i = 0; i < 150 && !target; i++) {
  try {
    target = await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: "PUT" })).json();
  } catch {
    await sleep(200);
  }
}
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener("open", r, { once: true }));
let id = 0;
const pending = new Map();
ws.addEventListener("message", (e) => {
  const m = JSON.parse(e.data);
  if (m.id && pending.has(m.id)) {
    pending.get(m.id)(m);
    pending.delete(m.id);
  }
});
const send = (method, params = {}) =>
  new Promise((r) => {
    const i = ++id;
    pending.set(i, r);
    ws.send(JSON.stringify({ id: i, method, params }));
  });
const evaluate = async (expression) => (await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true })).result?.result?.value;

await send("Page.enable");
await send("Emulation.setDeviceMetricsOverride", { width: 800, height: 1000, deviceScaleFactor: dpr, mobile: false });
await send("Page.navigate", { url: `${url}?t=${Date.now()}` });
for (let i = 0; i < 120; i++) {
  if (await evaluate("Boolean(window.STAGE && window.STAGE.ready)")) break;
  await sleep(250);
}
const frames = await evaluate("window.STAGE.frames");
if (!frames) throw new Error("the stage never became ready");
console.log(`${frames} frames at ${dpr}x into ${out}`);

const started = Date.now();
let n = 0;
for (let f = 0; f < frames; f += every) {
  // Seek, then wait for the frame to reach the screen before capturing it.
  await evaluate(`new Promise((r) => { window.STAGE.seek(${f}); requestAnimationFrame(() => requestAnimationFrame(r)); })`);
  const shot = await send("Page.captureScreenshot", { format: "png" });
  const png = Buffer.from(shot.result.data, "base64");
  if (encoder) {
    if (!encoder.stdin.write(png)) await new Promise((r) => encoder.stdin.once("drain", r));
  } else {
    writeFileSync(join(out, `f${String(n).padStart(4, "0")}.png`), png);
  }
  n++;
  if (n % 60 === 0) console.log(`  ${n} frames, ${((Date.now() - started) / n).toFixed(0)} ms each`);
}
console.log(`done: ${n} frames in ${((Date.now() - started) / 1000).toFixed(1)}s`);
ws.close();
if (encoder) {
  encoder.stdin.end();
  await new Promise((r) => encoder.on("close", r));
}
cleanup();
process.exit(0);
