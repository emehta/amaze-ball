/**
 * The project cover's choreography: that the loop closes without a jump,
 * that the balls roll rather than slide, never touch, and that no steel
 * ball ever passes through a wall on the way to its hole.
 *
 *   npm test
 */
import assert from "node:assert/strict";

const C = await import("../src/cover/choreography.ts");
const V = await import("@/components/amaze-ball/vec");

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

const tracks = C.buildTracks();
const frames = Array.from({ length: C.FRAMES + 1 }, (_, f) => C.frameAt(tracks, f));
const visible = (b) => Math.abs(b.x) < 2.6;
const quatAngle = (a, b) => 2 * Math.acos(Math.min(1, Math.abs(V.multiplyQuat(a, V.conjugate(b))[3])));

check("the film is a whole number of 60 fps frames, one beat per level", () => {
  assert.equal(C.FRAMES, C.BEAT * 4);
  assert.ok(C.FRAMES / C.FPS > 12 && C.FRAMES / C.FPS < 18, `${C.FRAMES / C.FPS}s`);
});

check("the last frame leads into the first as smoothly as any two frames", () => {
  // Frame FRAMES is frame 0 again; the step into it must be an ordinary step.
  let largest = 0;
  for (let f = 1; f < C.FRAMES; f++) {
    for (let i = 0; i < 4; i++) {
      if (!visible(frames[f][i])) continue;
      largest = Math.max(largest, quatAngle(frames[f][i].q, frames[f - 1][i].q), V.length(V.sub(frames[f][i].ball, frames[f - 1][i].ball)));
    }
  }
  for (let i = 0; i < 4; i++) {
    const a = frames[C.FRAMES - 1][i];
    const b = frames[C.FRAMES][i];
    if (!visible(a)) continue;
    assert.ok(quatAngle(a.q, b.q) <= largest + 1e-9, `ball ${i} turns ${quatAngle(a.q, b.q)} across the seam`);
    assert.ok(Math.abs(a.x - b.x) < 0.2, `ball ${i} jumps along the table across the seam`);
  }
  assert.deepEqual(frames[C.FRAMES], frames[0]);
});

check("on the table the balls roll: each turns by the distance it moves over its radius", () => {
  for (let f = 1; f <= C.FRAMES; f++) {
    for (let i = 0; i < 4; i++) {
      const a = frames[f - 1][i];
      const b = frames[f][i];
      const dx = b.x - a.x;
      if (Math.abs(dx) < 1e-9 || Math.abs(dx) > 1 || !visible(a)) continue;
      const turned = quatAngle(b.q, a.q);
      assert.ok(Math.abs(turned - Math.abs(dx) / C.RADIUS) < 1e-6, `ball ${i} at frame ${f} slides`);
    }
  }
});

check("no two balls ever touch", () => {
  for (const frame of frames) {
    for (let i = 0; i < 4; i++) {
      for (let j = i + 1; j < 4; j++) {
        if (!visible(frame[i]) && !visible(frame[j])) continue;
        assert.ok(Math.abs(frame[i].x - frame[j].x) > 2 * C.RADIUS + 0.2);
      }
    }
  }
});

check("one ball rests in the middle at a time, and each is shown for a whole beat", () => {
  for (let k = 0; k < 4; k++) {
    const f = k * C.BEAT + 10;
    assert.equal(frames[f][k].x, 0);
    assert.ok(frames[f].every((b, i) => i === k || Math.abs(b.x) >= C.SPACING - 1e-9));
  }
});

check("no steel ball passes through a wall, rolling in or on its way to the hole", () => {
  for (const [i, track] of tracks.entries()) {
    const limit = track.course.ball - 1e-3;
    for (const [j, frame] of track.rollIn.entries()) assert.ok(C.clearance(track.course, frame.u) > limit, `${track.level.id} roll in ${j}`);
    // Up to the drop; in the drop it goes down into the hole, under the walls.
    for (let j = 0; j < 21 + 90; j++) {
      const c = C.clearance(track.course, track.solve[j].ball);
      assert.ok(c > limit, `${track.level.id} solve frame ${j}: ${c.toFixed(4)} from a wall, ball ${track.course.ball.toFixed(4)} (ball ${i})`);
    }
  }
});

check("each steel ball ends at the bottom of its own hole", () => {
  for (const track of tracks) {
    const last = track.solve[track.solve.length - 1].ball;
    assert.ok(V.angleBetween(V.normalize(last), track.course.hole) < 1e-6, track.level.id);
    assert.ok(V.length(last) < 1 - track.course.ball, `${track.level.id} is still up in the gap`);
  }
});

check("each ball's name shows while it rests, and not while it rolls", () => {
  for (let k = 0; k < 4; k++) {
    assert.equal(frames[k * C.BEAT + 60][k].label, 1);
    assert.equal(frames[k * C.BEAT + C.SOLVE + 30][k].label, 0);
  }
});

if (failures) {
  console.log(`\n${failures} failed`);
  process.exit(1);
}
