/**
 * The maze and the ball, checked where being wrong leaves no trace on screen:
 * a maze with an unreachable end, a gap too narrow for the ball, a ball that
 * slips through a wall at speed, or a level no one could finish.
 *
 *   npm test
 */
import assert from "node:assert/strict";

const M = await import("@/components/amaze-ball/maze");
const { buildGrid, generateMaze, cellAt, across, wallArcs, seededRandom } = M;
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

/** A level's maze, as the game makes it. */
const mazeOf = (level, seed = level.seed) => generateMaze(level.n, seed, level.difficulty);

check("each level is a perfect maze: every cell reached, one route between any two", () => {
  for (const level of LEVELS) {
    for (const seed of [level.seed, 1, 2, 3, 99]) {
      const maze = mazeOf(level, seed);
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
  const [level] = LEVELS;
  const a = mazeOf(level, 23);
  const b = mazeOf(level, 23);
  const c = mazeOf(level, 24);
  assert.deepEqual(a.open, b.open);
  assert.equal(a.start, b.start);
  assert.equal(a.end, b.end);
  assert.notDeepEqual(a.open, c.open);
});

check("the route runs from start to end through open edges, both ends dead ends", () => {
  for (const level of LEVELS) {
    for (const seed of [level.seed, 7, 500]) {
      const maze = mazeOf(level, seed);
      assert.equal(maze.path[0], maze.start);
      assert.equal(maze.path[maze.path.length - 1], maze.end);
      assert.notEqual(maze.start, maze.end);
      for (let i = 1; i < maze.path.length; i++) {
        const edge = maze.grid.cells[maze.path[i - 1]].edges.find((e) => across(maze.grid, e, maze.path[i - 1]) === maze.path[i]);
        assert.ok(edge !== undefined && maze.open[edge], `${level.id}#${seed}: step ${i} crosses a wall`);
      }
      // The ball starts at the end of a corridor, and the hole is at the end of one.
      const ways = (cell) => maze.grid.cells[cell].edges.filter((e) => maze.open[e]).length;
      assert.equal(ways(maze.start), 1, `${level.id}#${seed}: the start is not a dead end`);
      assert.equal(ways(maze.end), 1, `${level.id}#${seed}: the hole is not a dead end`);
    }
  }
});

// ---- difficulty -------------------------------------------------------

const within = (value, [lo, hi]) => value >= lo && value <= hi;

check("every maze of a level, new ones too, is as long and as hard as the level says", () => {
  // The first version joined the two cells farthest apart: Medium asked for
  // a 79-cell route, Expert for 201, and a new maze could be anything.
  for (const level of LEVELS) {
    const seeds = [level.seed, ...Array.from({ length: 150 }, (_, i) => i * 7919 + 13), 999_999];
    for (const seed of seeds) {
      const maze = mazeOf(level, seed);
      const effort = M.effort(maze);
      assert.ok(within(maze.path.length, level.difficulty.route), `${level.id}#${seed}: a route of ${maze.path.length} cells`);
      assert.ok(within(effort, level.difficulty.effort), `${level.id}#${seed}: effort ${effort}`);
    }
  }
});

check("each level is harder than the one before, by both measures", () => {
  for (let i = 1; i < LEVELS.length; i++) {
    const [easier, harder] = [LEVELS[i - 1].difficulty, LEVELS[i].difficulty];
    assert.ok(harder.route[0] > easier.route[1], `${LEVELS[i].id}'s routes overlap ${LEVELS[i - 1].id}'s`);
    assert.ok(harder.effort[0] > easier.effort[1], `${LEVELS[i].id}'s effort overlaps ${LEVELS[i - 1].id}'s`);
    assert.ok(LEVELS[i].n > LEVELS[i - 1].n, "a finer grid for a harder level");
  }
});

check("no level asks what the first version's Medium did, which played as hard going", () => {
  // Measured: the first version's Medium came to 184, its Easy to 96.
  assert.ok(LEVELS[LEVELS.length - 1].difficulty.effort[1] < 184 * 0.75);
  assert.ok(LEVELS[0].difficulty.effort[1] < 96 * 0.3);
});

check("a seed is the same maze in every browser: the grid's last bits change nothing", () => {
  // Browsers round Math.tan differently in the last bit (V8 and
  // JavaScriptCore do), which moves every cell centre by an ulp or two.
  // Openings that mirror each other tied on those last bits, and Safari and
  // Chrome then chose different holes for about one maze in a hundred.
  const nudged = (n, salt) => {
    const grid = buildGrid(n);
    const random = seededRandom(salt);
    const nudge = (v) => v.map((x) => x * (1 + (random() - 0.5) * 8e-16));
    return { ...grid, points: grid.points.map(nudge), cells: grid.cells.map((c) => ({ ...c, center: nudge(c.center) })) };
  };
  for (const level of LEVELS) {
    for (let seed = 0; seed < 120; seed++) {
      const here = mazeOf(level, seed);
      const there = generateMaze(level.n, seed, level.difficulty, nudged(level.n, seed + 1));
      assert.deepEqual([there.start, there.end], [here.start, here.end], `${level.id}#${seed}`);
    }
  }
});

check("no turn on any level's grid comes near the 45 degrees turns are counted from", () => {
  // So no rounding, in any browser, can count a turn in one and not another.
  for (const level of LEVELS) {
    const grid = buildGrid(level.n);
    grid.cells.forEach((cell, id) => {
      const near = cell.edges.map((e) => across(grid, e, id));
      for (const a of near) {
        for (const b of near) {
          if (a === b) continue;
          const angle = V.angleBetween(
            V.normalize(V.tangent(V.sub(cell.center, grid.cells[a].center), cell.center)),
            V.normalize(V.tangent(V.sub(grid.cells[b].center, cell.center), cell.center)),
          );
          assert.ok(Math.abs(angle - Math.PI / 4) > 0.1, `${level.id}: a turn of ${angle.toFixed(3)} at cell ${id}`);
        }
      }
    });
  }
});

check("the search counts every cell rolled through, wrong turns both ways", () => {
  // One face of a coarse grid as its own little maze: a route round three
  // sides of it, and off its second cell a branch that heads straight for
  // the hole and then turns away from it, three cells deep.
  const grid = buildGrid(3);
  const open = new Array(grid.edges.length).fill(false);
  // Face 4 (+z) is cells 36 to 44: i along its first axis, j its second.
  const at = (i, j) => 36 + 3 * i + j;
  const link = ([i, j], [k, l]) => {
    const e = grid.cells[at(i, j)].edges.find((x) => across(grid, x, at(i, j)) === at(k, l));
    assert.ok(e !== undefined, `cells ${i},${j} and ${k},${l} are not neighbours`);
    open[e] = true;
  };
  const route = [[0, 0], [0, 1], [0, 2], [1, 2], [2, 2], [2, 1]];
  for (let i = 1; i < route.length; i++) link(route[i - 1], route[i]);
  link([0, 1], [1, 1]);
  link([1, 1], [1, 0]);
  link([1, 0], [2, 0]);
  const walls = { grid, open };
  const [start, end] = [at(0, 0), at(2, 1)];
  // Seeing a cell ahead, the branch looks like the way: two cells in, two back out.
  assert.equal(M.searchSteps(walls, start, end, 1), 5 + 4);
  // Seeing three, its end is in view, and it is never rolled into.
  assert.equal(M.searchSteps(walls, start, end, 3), 5);
  assert.deepEqual(M.routeBetween(walls, start, end), route.map(([i, j]) => at(i, j)));
});

check("turns are counted where the route changes direction, not along a straight run", () => {
  const grid = buildGrid(4);
  // Straight across face 4, then a right angle.
  const at = (i, j) => 4 * 16 + 4 * i + j;
  assert.equal(M.turnsAlong(grid, [at(0, 1), at(1, 1), at(2, 1), at(3, 1)]), 0);
  assert.equal(M.turnsAlong(grid, [at(0, 1), at(1, 1), at(1, 2), at(1, 3)]), 1);
  assert.equal(M.turnsAlong(grid, [at(0, 1), at(1, 1), at(1, 2), at(2, 2)]), 2);
});

check("the joined walls stand exactly on every wall edge and on no open one", () => {
  for (const level of LEVELS) {
    const maze = mazeOf(level);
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
    const course = buildCourse(mazeOf(level));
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
    const maze = mazeOf(level);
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
    const maze = mazeOf(level);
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
    const maze = mazeOf(level);
    const result = autoplay(maze, buildCourse(maze), 900);
    assert.ok(result.solved, `${level.id}: stuck at step ${result.reached} of ${result.of}`);
    console.log(`     ${level.name}: ${maze.path.length} cells, finished in ${result.time.toFixed(1)}s by the autoplayer`);
  }
});

check("new mazes can be finished too", () => {
  for (const level of LEVELS) {
    for (const seed of [1000, 1001, 1002]) {
      const maze = mazeOf(level, seed);
      const result = autoplay(maze, buildCourse(maze), 900);
      assert.ok(result.solved, `${level.id}#${seed}: stuck at step ${result.reached} of ${result.of}`);
    }
  }
});

check("the ball only drops with the hole turned up, not rolling past it underneath", () => {
  const maze = mazeOf(LEVELS[0]);
  const course = buildCourse(maze);
  const ball = { u: course.hole, v: [0, 0, 0] };
  // Gravity straight out through the hole: the ball rests on the shell over it.
  const out = step(ball, course, { gravity: V.scale(course.hole, GRAVITY), omega: [0, 0, 0], alpha: [0, 0, 0] }, DT);
  assert.equal(out.dropped, false);
  const into = step(ball, course, { gravity: V.scale(course.hole, -GRAVITY), omega: [0, 0, 0], alpha: [0, 0, 0] }, DT);
  assert.equal(into.dropped, true);
});

// ---- sound ------------------------------------------------------------

/**
 * A spot just clear of a wall, and the direction from the wall to it. Only
 * where no other wall is within half a ball of it, and not by the hole: a
 * ball put down touching a second wall at a corner is squeezed out along
 * the first and rolls off its end, and by the hole it is drawn in, both a
 * ball moving, not one leaning.
 */
function besideWalls(course, count) {
  const spots = [];
  for (const arc of course.arcs) {
    for (const sideOf of [1, -1]) {
      const toward = V.scale(arc.normal, sideOf);
      const spot = V.normalize(V.addScaled(arc.middle, toward, Math.sin(course.ball + course.wall + 0.001)));
      const clear = course.arcs.every((other) => other === arc || V.angleBetween(spot, nearestOnArc(other, spot)) > course.ball * 1.5 + course.wall);
      const byTheHole = V.angleBetween(spot, course.hole) < course.holeAngle + course.ball * 2;
      if (clear && !byTheHole) spots.push({ spot, toward });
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
    const course = buildCourse(mazeOf(level));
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
  const maze = mazeOf(LEVELS[1]);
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
  const course = buildCourse(mazeOf(LEVELS[0]));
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
  const course = buildCourse(mazeOf(LEVELS[0]));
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

// ---- where the game gets its mazes ---------------------------------------

const { createMazeSource } = await import("@/components/amaze-ball/maze-source");
const { planMaze, readyMaze } = await import("@/components/amaze-ball/maze-plan");
const { coreShading } = await import("@/components/amaze-ball/shading");

/** The parts of a maze that make it that maze. */
const essence = (maze) => ({ n: maze.grid.n, open: maze.open, start: maze.start, end: maze.end, path: maze.path });

check("the maze source answers with the level's own maze and its shading, making each once", async () => {
  // Node has no Web Worker, so this is the path an old browser takes too.
  const source = createMazeSource();
  const level = LEVELS[1];
  const first = source.get(level, 23);
  assert.equal(source.get(level, 23), first, "asked again, the same promise");
  const { maze, shading } = await first;
  const direct = mazeOf(level, 23);
  assert.deepEqual(essence(maze), essence(direct));
  assert.deepEqual(shading, coreShading(direct));
  source.dispose();
});

check("a maze that could not be made is not kept, and is tried again", async () => {
  const source = createMazeSource();
  const broken = { ...LEVELS[0], id: "broken", n: 0 };
  const first = source.get(broken, 1);
  await assert.rejects(first);
  assert.notEqual(source.get(broken, 1), first);
  await source.get(broken, 1).catch(() => {});
  source.dispose();
});

check("a maze sent between threads comes back the same maze", () => {
  for (const level of LEVELS) {
    const plan = planMaze(level.n, level.seed, level.difficulty);
    assert.ok(plan.open instanceof Uint8Array && plan.shading instanceof Uint8Array, "only typed arrays cross");
    assert.deepEqual(essence(readyMaze(level.n, plan).maze), essence(mazeOf(level)));
  }
  const plan = planMaze(4, 1, LEVELS[0].difficulty);
  assert.throws(() => readyMaze(5, plan), /edges/);
});

// ---- the start ----------------------------------------------------------

const THREE = await import("three");
const { turnToStart, START_FACING } = await import("@/components/amaze-ball/start");

check("a new maze faces the viewer at its start, and the ball waits there for the hand", () => {
  // The way out of the start runs off to the side and a little uphill, so
  // gravity holds the ball in the start's lower corner until the sphere is turned.
  const fall = V.scale(V.normalize(DOWN), GRAVITY);
  for (const level of LEVELS) {
    for (const seed of [level.seed, 3, 77, 4096]) {
      const maze = mazeOf(level, seed);
      const q = turnToStart(maze, new THREE.Quaternion());
      const start = new THREE.Vector3(...maze.grid.cells[maze.start].center).applyQuaternion(q);
      assert.ok(start.distanceTo(START_FACING) < 1e-9, `${level.id}#${seed}: the start does not face the viewer`);
      const course = buildCourse(maze);
      const ball = newBall(course);
      const local = new THREE.Vector3(...fall).applyQuaternion(q.clone().invert());
      for (let t = 0; t < 3; t += DT) {
        step(ball, course, { gravity: [local.x, local.y, local.z], omega: [0, 0, 0], alpha: [0, 0, 0] }, DT);
        assert.equal(cellAt(maze.grid, ball.u), maze.start, `${level.id}#${seed}: the ball rolled out of the start by itself at ${t.toFixed(2)}s`);
      }
    }
  }
});

// ---- what the browser remembers -------------------------------------------

const S = await import("@/components/amaze-ball/store");
const { MAZES_VERSION } = await import("@/components/amaze-ball/levels");

check("seeds and best times saved on other mazes are let go, and everything else kept", () => {
  const saved = new Map();
  globalThis.window = { localStorage: { getItem: (k) => saved.get(k) ?? null, setItem: (k, v) => saved.set(k, v) } };
  const old = { level: "hard", seeds: { easy: 11, medium: 5 }, best: { "easy:11": 40.2 }, muted: true, played: true, theme: "dark" };
  saved.set("amaze-ball:v1", JSON.stringify(old));
  const read = S.readStored();
  assert.equal(read.mazes, MAZES_VERSION);
  assert.deepEqual(read.seeds, S.defaults().seeds, "seeds of the old mazes dropped");
  assert.deepEqual(read.best, {}, "times on the old mazes dropped");
  assert.deepEqual([read.level, read.muted, read.played, read.theme], ["hard", true, true, "dark"]);
  // Saved on these mazes, they come back as they were.
  S.writeStored({ ...read, seeds: { ...read.seeds, medium: 5 }, best: { "medium:5": 12.5 } });
  const again = S.readStored();
  assert.equal(again.seeds.medium, 5);
  assert.deepEqual(again.best, { "medium:5": 12.5 });
  // Anything unreadable is a fresh start, never a crash.
  saved.set("amaze-ball:v1", "{not json");
  assert.deepEqual(S.readStored(), S.defaults());
  delete globalThis.window;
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
