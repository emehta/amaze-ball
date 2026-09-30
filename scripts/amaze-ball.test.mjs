/**
 * The maze and the ball, checked where being wrong leaves no trace on screen:
 * a maze with an unreachable end, a gap too narrow for the ball, a ball that
 * slips through a wall at speed, or a level no one could finish.
 *
 *   npm test
 */
import assert from "node:assert/strict";

const { buildGrid, generateMaze, cellAt, across, wallArcs, seededRandom } = await import("@/components/amaze-ball/maze");
const { buildCourse, newBall, step, nearestOnArc, radii } = await import("@/components/amaze-ball/physics");
const { knockLevel, rollLevel } = await import("@/components/amaze-ball/sound-cues");
const { LEVELS, GRAVITY, DOWN } = await import("@/components/amaze-ball/levels");
const V = await import("@/components/amaze-ball/vec");

let failures = 0;
const pending = [];
function check(name, fn) {
  const done = (error) => {
    if (error) {
      failures++;
      console.log(`FAIL ${name}\n     ${error.message}`);
    } else console.log(`ok   ${name}`);
  };
  try {
    const result = fn();
    if (result instanceof Promise) pending.push(result.then(() => done(), done));
    else done();
  } catch (error) {
    done(error);
  }
}

check("the grid is a closed cube-sphere: 6n² cells, 12n² edges, 6n²+2 points, each cell with four neighbours", () => {
  for (const n of [1, 2, 3, 4, 7, 10]) {
    const grid = buildGrid(n);
    assert.equal(grid.cells.length, 6 * n * n);
    assert.equal(grid.edges.length, 12 * n * n);
    assert.equal(grid.points.length, 6 * n * n + 2);
    for (const edge of grid.edges) assert.ok(edge.cells[0] >= 0 && edge.cells[1] >= 0 && edge.cells[0] !== edge.cells[1]);
    grid.cells.forEach((cell, id) => {
      const neighbours = new Set(cell.edges.map((e) => across(grid, e, id)));
      assert.equal(neighbours.size, 4, `cell ${id} of n=${n}`);
    });
  }
});

check("every cell's middle is found back in that cell", () => {
  for (const n of [3, 8, 10]) {
    const grid = buildGrid(n);
    grid.cells.forEach((cell, id) => assert.equal(cellAt(grid, cell.center), id));
  }
});

check("no cell is much smaller than another, so no channel pinches the ball", () => {
  for (const n of [4, 10]) {
    const grid = buildGrid(n);
    const widths = grid.edges.map((e) => V.angleBetween(grid.points[e.a], grid.points[e.b]));
    const ratio = Math.max(...widths) / Math.min(...widths);
    assert.ok(ratio < 1.45, `edge lengths vary ${ratio.toFixed(2)}x at n=${n}`);
  }
});

check("each level is a perfect maze: every cell reached, one route between any two", () => {
  for (const level of LEVELS) {
    for (const seed of [level.seed, 1, 2, 3, 99]) {
      const maze = generateMaze(level.n, seed);
      const cells = maze.grid.cells.length;
      assert.equal(maze.open.filter(Boolean).length, cells - 1, `${level.id}#${seed} is not a tree`);
      const seen = new Set([maze.start]);
      const queue = [maze.start];
      while (queue.length) {
        const cell = queue.pop();
        for (const e of maze.grid.cells[cell].edges) {
          if (!maze.open[e]) continue;
          const next = across(maze.grid, e, cell);
          if (!seen.has(next)) {
            seen.add(next);
            queue.push(next);
          }
        }
      }
      assert.equal(seen.size, cells, `${level.id}#${seed}: ${cells - seen.size} cells cut off`);
    }
  }
});

check("the same seed builds the same maze, and another seed another", () => {
  const a = generateMaze(6, 23);
  const b = generateMaze(6, 23);
  const c = generateMaze(6, 24);
  assert.deepEqual(a.open, b.open);
  assert.equal(a.start, b.start);
  assert.notDeepEqual(a.open, c.open);
});

check("the route runs start to end through open edges, and is long", () => {
  for (const level of LEVELS) {
    const maze = generateMaze(level.n, level.seed);
    assert.equal(maze.path[0], maze.start);
    assert.equal(maze.path[maze.path.length - 1], maze.end);
    for (let i = 1; i < maze.path.length; i++) {
      const edge = maze.grid.cells[maze.path[i - 1]].edges.find((e) => across(maze.grid, e, maze.path[i - 1]) === maze.path[i]);
      assert.ok(edge !== undefined && maze.open[edge], `${level.id}: step ${i} crosses a wall`);
    }
    assert.ok(maze.path.length >= maze.grid.cells.length * 0.12, `${level.id}: a route of ${maze.path.length} is too short`);
  }
});

check("the joined walls stand exactly on every wall edge and on no open one", () => {
  for (const level of LEVELS) {
    const maze = generateMaze(level.n, level.seed);
    const arcs = wallArcs(maze);
    const course = buildCourse(maze);
    const distance = (u) => Math.min(...arcs.map((arc) => V.angleBetween(u, nearestOnArc(arc, u))));
    maze.grid.edges.forEach((edge, e) => {
      const mid = V.normalize(V.add(maze.grid.points[edge.a], maze.grid.points[edge.b]));
      if (!maze.open[e]) {
        assert.ok(distance(mid) < 1e-9, `${level.id}: wall ${e} has no arc`);
      } else {
        // An open edge must be wide enough for the ball to roll through.
        assert.ok(distance(mid) > course.ball + course.wall, `${level.id}: passage ${e} is too narrow for the ball`);
      }
    });
    assert.ok(arcs.length < maze.grid.edges.length - maze.open.filter(Boolean).length, `${level.id}: no walls were joined`);
  }
});

check("the ball starts clear of every wall, and the hole is wider than the ball", () => {
  for (const level of LEVELS) {
    const course = buildCourse(generateMaze(level.n, level.seed));
    for (const arc of course.arcs) {
      assert.ok(V.angleBetween(course.start, nearestOnArc(arc, course.start)) > course.ball + course.wall);
    }
    assert.ok(course.holeAngle > course.ball);
  }
});

// ---- the simulation ----------------------------------------------------

const { autoplay } = await import("./autoplay.mjs");
const G = V.scale(V.normalize(DOWN), GRAVITY);
const DT = 1 / 60;

/** Which cells the ball may legitimately move between in one frame. */
function reachable(maze, from, to) {
  if (from === to) return true;
  for (const e of maze.grid.cells[from].edges) {
    if (!maze.open[e]) continue;
    const mid = across(maze.grid, e, from);
    if (mid === to) return true;
    // Cutting the corner of an open junction lands on a diagonal cell.
    for (const f of maze.grid.cells[mid].edges) if (maze.open[f] && across(maze.grid, f, mid) === to) return true;
  }
  return false;
}

check("shaken hard for a simulated ten minutes, the ball never passes through a wall", () => {
  for (const level of LEVELS) {
    const maze = generateMaze(level.n, level.seed);
    const course = buildCourse(maze);
    const ball = newBall(course);
    const random = seededRandom(level.seed);
    let q = [0, 0, 0, 1];
    let omega = [0, 0, 0];
    let cell = cellAt(maze.grid, ball.u);
    for (let t = 0; t < 600 / LEVELS.length; t += DT) {
      // A new, often violent, spin every so often.
      if (random() < 0.03) omega = [random() - 0.5, random() - 0.5, random() - 0.5].map((x) => x * 24);
      const prev = omega;
      const rate = V.length(omega);
      if (rate > 0) q = V.normalizeQuat(V.multiplyQuat(q, V.axisAngleQuat(V.normalize(omega), rate * DT)));
      const gravity = V.applyQuat(G, V.conjugate(q));
      step(ball, course, { gravity, omega, alpha: V.scale(V.sub(omega, prev), 1 / DT) }, DT);
      const now = cellAt(maze.grid, ball.u);
      assert.ok(reachable(maze, cell, now), `${level.id}: jumped from cell ${cell} to ${now} at ${t.toFixed(2)}s`);
      cell = now;
      assert.ok(Math.abs(V.length(ball.u) - 1) < 1e-9);
    }
  }
});

check("a ball at rest against any wall stays on its side when the sphere is spun hard", () => {
  // Found in review: steps were sized from the speed at the start of a
  // frame, so a ball at rest got one, and a sudden spin carried it through.
  for (const level of LEVELS) {
    const maze = generateMaze(level.n, level.seed);
    const course = buildCourse(maze);
    let crossed = 0;
    let tested = 0;
    for (const arc of course.arcs) {
      const along = V.cross(arc.normal, arc.middle);
      for (const sideOf of [1, -1]) {
        const toward = V.scale(arc.normal, sideOf);
        const spot = V.normalize(V.addScaled(arc.middle, toward, Math.sin(course.ball + course.wall + 0.002)));
        // Where two walls meet, that spot is inside the other one: no ball can be there.
        const clear = course.arcs.every((other) => other === arc || V.angleBetween(spot, nearestOnArc(other, spot)) > course.ball + course.wall);
        if (!clear) continue;
        tested++;
        for (const axis of [V.add(toward, along), V.sub(toward, along), V.add(toward, arc.middle), V.sub(along, arc.middle)].map(V.normalize)) {
          for (const [rate, dt] of [[25, 1 / 30], [45, 1 / 60]]) {
            const ball = { u: spot, v: [0, 0, 0] };
            const omega = V.scale(axis, rate);
            let cell = cellAt(maze.grid, ball.u);
            for (let f = 0; f < 4; f++) {
              step(ball, course, { gravity: V.scale(toward, GRAVITY), omega, alpha: f === 0 ? V.scale(omega, 1 / dt) : [0, 0, 0] }, dt);
              const now = cellAt(maze.grid, ball.u);
              if (!reachable(maze, cell, now)) crossed++;
              cell = now;
            }
          }
        }
      }
    }
    assert.ok(tested > course.arcs.length / 2, `${level.id}: only ${tested} wall sides had room beside them`);
    assert.equal(crossed, 0, `${level.id}: ${crossed} spins carried the ball through a wall`);
  }
});

check("every level can be finished through the page's own physics", () => {
  for (const level of LEVELS) {
    const maze = generateMaze(level.n, level.seed);
    const result = autoplay(maze, buildCourse(maze), 900);
    assert.ok(result.solved, `${level.id}: stuck at step ${result.reached} of ${result.of}`);
    console.log(`     ${level.name}: ${maze.path.length} cells, finished in ${result.time.toFixed(1)}s by the autoplayer`);
  }
});

check("new mazes can be finished too", () => {
  for (const level of LEVELS) {
    for (const seed of [1000, 1001, 1002]) {
      const maze = generateMaze(level.n, seed);
      const result = autoplay(maze, buildCourse(maze), 900);
      assert.ok(result.solved, `${level.id}#${seed}: stuck at step ${result.reached} of ${result.of}`);
    }
  }
});

check("the ball only drops with the hole turned up, not rolling past it underneath", () => {
  const maze = generateMaze(4, 11);
  const course = buildCourse(maze);
  const ball = { u: course.hole, v: [0, 0, 0] };
  // Gravity straight out through the hole: the ball rests on the shell over it.
  const out = step(ball, course, { gravity: V.scale(course.hole, GRAVITY), omega: [0, 0, 0], alpha: [0, 0, 0] }, DT);
  assert.equal(out.dropped, false);
  const into = step(ball, course, { gravity: V.scale(course.hole, -GRAVITY), omega: [0, 0, 0], alpha: [0, 0, 0] }, DT);
  assert.equal(into.dropped, true);
});

// ---- sound ------------------------------------------------------------

/** A spot just clear of a wall, and the direction from the wall to it. */
function besideWalls(course, count) {
  const spots = [];
  for (const arc of course.arcs) {
    for (const sideOf of [1, -1]) {
      const toward = V.scale(arc.normal, sideOf);
      const spot = V.normalize(V.addScaled(arc.middle, toward, Math.sin(course.ball + course.wall + 0.001)));
      const clear = course.arcs.every((other) => other === arc || V.angleBetween(spot, nearestOnArc(other, spot)) > course.ball + course.wall);
      if (clear) spots.push({ spot, toward });
      if (spots.length >= count) return spots;
    }
  }
  return spots;
}

/** Run the ball under constant forces, counting what it would sound like. */
function listen(course, ball, forces, seconds, dt) {
  const { mid } = radii(course);
  let knocks = 0;
  let loudestRoll = 0;
  for (let t = 0; t < seconds; t += dt) {
    const report = step(ball, course, forces, dt);
    if (knockLevel(report.impact * mid) > 0) knocks++;
    loudestRoll = Math.max(loudestRoll, rollLevel(V.length(ball.v) * mid));
  }
  return { knocks, loudestRoll };
}

check("a ball leaning on a wall under gravity is silent, at 60 and 30 frames a second", () => {
  // The bug: resting on a wall, the ball bounced off it by a hair every
  // frame, and each bounce played as a knock: constant ticking from a ball
  // that was not moving.
  for (const level of LEVELS) {
    const course = buildCourse(generateMaze(level.n, level.seed));
    for (const { spot, toward } of besideWalls(course, 12)) {
      for (const dt of [1 / 60, 1 / 30]) {
        const ball = { u: spot, v: [0, 0, 0] };
        // Gravity straight at the wall, as hard as it can be across the sphere.
        const heard = listen(course, ball, { gravity: V.scale(toward, -GRAVITY), omega: [0, 0, 0], alpha: [0, 0, 0] }, 5, dt);
        assert.equal(heard.knocks, 0, `${level.id}: ${heard.knocks} knocks from a ball leaning on a wall at ${Math.round(1 / dt)} fps`);
        const settled = listen(course, ball, { gravity: V.scale(toward, -GRAVITY), omega: [0, 0, 0], alpha: [0, 0, 0] }, 1, dt);
        assert.equal(settled.loudestRoll, 0, `${level.id}: a ball leaning on a wall still rolls audibly`);
      }
    }
  }
});

check("a ball wedged in a corner, pushed in by gravity, is silent", () => {
  const maze = generateMaze(6, 23);
  const course = buildCourse(maze);
  const ball = newBall(course);
  // Let it find a corner: gravity along the sphere from the start, long enough to settle.
  const pull = V.scale(V.normalize(V.tangent([0.3, -1, 0.2], ball.u)), GRAVITY);
  listen(course, ball, { gravity: pull, omega: [0, 0, 0], alpha: [0, 0, 0] }, 6, 1 / 60);
  const heard = listen(course, ball, { gravity: pull, omega: [0, 0, 0], alpha: [0, 0, 0] }, 4, 1 / 60);
  assert.equal(heard.knocks, 0, `${heard.knocks} knocks once settled`);
  assert.equal(heard.loudestRoll, 0, "still rolling once settled");
});

check("a ball thrown at a wall knocks once, and a still one makes no sound", () => {
  const course = buildCourse(generateMaze(4, 11));
  const [{ spot, toward }] = besideWalls(course, 1);
  // Back off a little from the wall and throw it straight at it.
  const start = V.normalize(V.addScaled(spot, toward, 0.05));
  const ball = { u: start, v: V.scale(V.normalize(V.tangent(V.scale(toward, -1), start)), 1.5) };
  const thrown = listen(course, ball, { gravity: [0, 0, 0], omega: [0, 0, 0], alpha: [0, 0, 0] }, 0.25, 1 / 60);
  assert.equal(thrown.knocks, 1);
  assert.ok(thrown.loudestRoll > 0, "a moving ball is heard rolling");
  const still = listen(course, newBall(course), { gravity: V.scale(course.start, -GRAVITY), omega: [0, 0, 0], alpha: [0, 0, 0] }, 2, 1 / 60);
  assert.deepEqual(still, { knocks: 0, loudestRoll: 0 });
});

check("a gentle knock is heard on a slow frame, with gravity along the wall", () => {
  // Found in review: the resting threshold grew with all of gravity, not
  // just its push into the wall, so at 30 fps soft knocks went unheard.
  const course = buildCourse(generateMaze(4, 11));
  let heard = 0;
  let tried = 0;
  for (const { spot, toward } of besideWalls(course, 8)) {
    const start = V.normalize(V.addScaled(spot, toward, 0.04));
    const along = V.normalize(V.cross(toward, start));
    for (const dt of [1 / 60, 1 / 30]) {
      const ball = { u: start, v: V.scale(V.normalize(V.tangent(V.scale(toward, -1), start)), 0.45) };
      tried++;
      if (listen(course, ball, { gravity: V.scale(along, GRAVITY), omega: [0, 0, 0], alpha: [0, 0, 0] }, 0.3, dt).knocks > 0) heard++;
    }
  }
  assert.equal(heard, tried, `${tried - heard} of ${tried} gentle knocks went unheard`);
});

check("a knock is as loud as it is hard, and soft ones are not heard", () => {
  assert.equal(knockLevel(0), 0);
  assert.equal(knockLevel(0.15), 0);
  assert.equal(knockLevel(NaN), 0);
  assert.ok(knockLevel(0.5) > 0 && knockLevel(0.5) < knockLevel(1));
  assert.equal(knockLevel(5), 1);
  assert.equal(rollLevel(0.02), 0);
  assert.equal(rollLevel(3), 1);
});

// ---- the core's shading --------------------------------------------------

const { createShadingSource } = await import("@/components/amaze-ball/shading-source");
const { coreShading } = await import("@/components/amaze-ball/shading");

check("the shading source answers with the maze's own shading, baking each maze once", async () => {
  // Node has no Web Worker, so this is the path an old browser takes too.
  const source = createShadingSource();
  const first = source.get(6, 23);
  assert.equal(source.get(6, 23), first, "asked again, the same bake");
  const maze = generateMaze(6, 23);
  assert.deepEqual(await first, coreShading(maze, buildCourse(maze)));
  source.dispose();
});

// ---- the clock --------------------------------------------------------

const W = await import("@/components/amaze-ball/stopwatch");

check("the clock counts only while running: a pause is never part of a time", () => {
  let w = W.started(1000);
  assert.equal(W.elapsed(w, 3500), 2.5);
  w = W.paused(w, 3500);
  assert.equal(W.elapsed(w, 90_000), 2.5, "paused for a minute and a half, still 2.5 s");
  w = W.resumed(w, 90_000);
  assert.equal(W.elapsed(w, 91_000), 3.5);
  w = W.paused(W.paused(w, 92_000), 95_000);
  assert.equal(W.elapsed(w, 99_000), 4.5, "pausing twice changes nothing");
  assert.equal(W.resumed(W.resumed(w, 100_000), 120_000).since, 100_000, "resuming twice changes nothing");
  assert.equal(W.elapsed(W.STOPPED, 5000), 0);
});

check("the clock never runs backwards, even if the time it is told does", () => {
  const w = W.started(1000);
  assert.equal(W.elapsed(w, 900), 0);
  assert.equal(W.paused(w, 900).banked, 0);
});

await Promise.all(pending);
if (failures) {
  console.log(`\n${failures} failed`);
  process.exit(1);
}
