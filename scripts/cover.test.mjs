/**
 * The project cover's choreography: that the loop closes without a jump,
 * that the balls roll rather than slide and never touch, and that each
 * steel ball is played by gravity: rolling through its maze by itself, in
 * view, never through a wall, and into its hole only once the hand turns
 * the hole up.
 *
 *   npm test
 */
import assert from "node:assert/strict";

const C = await import("../src/cover/choreography.ts");
const H = await import("../src/cover/hand.ts");
const V = await import("@/components/amaze-ball/vec");
const { cellAt, routeBetween } = await import("@/components/amaze-ball/maze");
const { DROP_PRESS } = await import("@/components/amaze-ball/physics");
const { GRAVITY } = await import("@/components/amaze-ball/levels");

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

// Built afresh: a plan (hands.ts) that no longer drops its ball, after a
// change to a maze or to the physics, throws here.
let tracks;
try {
  tracks = C.buildTracks();
} catch (error) {
  console.log(`FAIL the film builds from its plans\n     ${error.message}\n     (run scripts/plan-cover.mjs --write)`);
  process.exit(1);
}
const frames = Array.from({ length: C.FRAMES + 1 }, (_, f) => C.frameAt(tracks, f));
const visible = (b) => Math.abs(b.x) < 2.6;
const quatAngle = (a, b) => 2 * Math.acos(Math.min(1, Math.abs(V.multiplyQuat(a, V.conjugate(b))[3])));

check("the film is a whole number of 60 fps frames, one beat per level", () => {
  assert.equal(C.FRAMES, C.BEAT * 4);
  assert.ok(C.FRAMES / C.FPS > 12 && C.FRAMES / C.FPS < 24, `${C.FRAMES / C.FPS}s`);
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
  for (const track of tracks) {
    const limit = track.course.ball - 1e-3;
    for (const [j, ball] of track.rollIn.entries()) assert.ok(C.clearance(track.course, ball) > limit, `${track.level.id} roll in ${j}`);
    // Up to the drop; in the drop it goes down into the hole, under the walls.
    for (let j = 0; j <= track.dropAt; j++) {
      const c = C.clearance(track.course, track.solve[j].ball);
      assert.ok(c > limit, `${track.level.id} frame ${j}: ${c.toFixed(4)} from a wall, ball ${track.course.ball.toFixed(4)}`);
    }
  }
});

check("gravity is straight down, as the table shows", () => {
  assert.deepEqual(C.GRAVITY_WORLD, [0, -GRAVITY, 0]);
});

check("each ball rolls through its maze by itself, and in view", () => {
  // Not the maze turning under a ball held still: the ball moving through
  // the maze and across the picture at once, for at least three cells' width.
  for (const track of tracks) {
    const reading = H.read(track.solve.slice(0, track.dropAt + 1), C.TOWARD_CAMERA);
    const cell = Math.PI / 2 / track.level.n;
    assert.ok(reading.natural > 3 * cell, `${track.level.id}: rolls ${reading.natural.toFixed(2)} by itself, under three cells (${(3 * cell).toFixed(2)})`);
    assert.ok(reading.hidden <= track.dropAt * 0.1, `${track.level.id}: out of view for ${reading.hidden} of ${track.dropAt} frames`);
  }
});

check("each ball drops only once the hand has turned its hole up, as in the game", () => {
  for (const track of tracks) {
    const before = track.solve.slice(0, track.dropAt);
    assert.ok(before.every((f) => !f.dropped), `${track.level.id}: dropped before its hole was turned up`);
    assert.ok(track.solve[track.dropAt].press > DROP_PRESS, `${track.level.id}: dropped with its hole facing down`);
    assert.ok(track.dropAt + C.SINK + C.REST <= C.SOLVE, `${track.level.id}: no time left to rest in the hole`);
  }
});

check("each hole is a dead end a few cells on from where the ball came to rest", () => {
  for (const track of tracks) {
    const { maze } = track;
    const ways = maze.grid.cells[maze.end].edges.filter((e) => maze.open[e]).length;
    assert.equal(ways, 1, `${track.level.id}: the hole is not a dead end`);
    const from = cellAt(maze.grid, V.normalize(track.solve[0].ball));
    assert.ok(routeBetween(maze, from, maze.end).length - 1 >= 3, `${track.level.id}: the hole is under three cells on`);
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
