/**
 * The autoplayer the tests finish every level with, kept apart so a stuck
 * maze can be traced on its own:
 *
 *   TRACE=1 node --import ./scripts/alias-loader.mjs scripts/autoplay.mjs hard 1000
 */
const { cellAt, across, generateMaze } = await import("@/components/amaze-ball/maze");
const { buildCourse, newBall, step } = await import("@/components/amaze-ball/physics");
const { GRAVITY, DOWN, levelById } = await import("@/components/amaze-ball/levels");
const V = await import("@/components/amaze-ball/vec");

const G = V.scale(V.normalize(DOWN), GRAVITY);
const DT = 1 / 60;

/**
 * A player that knows the route: it tilts the sphere so the ball rolls
 * toward the next cell on it, easing off as it arrives, and at the end turns
 * the hole upward so the ball drops. It can only turn the sphere at a
 * person's pace, and only through the same physics the page runs.
 */
export function autoplay(maze, course, limit) {
  let q = [0, 0, 0, 1];
  let omega = [0, 0, 0];
  const ball = newBall(course);
  const { grid } = maze;
  // Which way to go from every cell: one step along the tree toward the end.
  const hop = new Map([[maze.end, -1]]);
  const through = new Map();
  const queue = [maze.end];
  while (queue.length) {
    const cell = queue.shift();
    for (const e of grid.cells[cell].edges) {
      if (!maze.open[e]) continue;
      const next = across(grid, e, cell);
      if (hop.has(next)) continue;
      hop.set(next, cell);
      through.set(next, e);
      queue.push(next);
    }
  }
  const gHat = V.normalize(G);
  // Like a person, when it is getting nowhere it slows down and jiggles.
  let random = 0x9e3779b9;
  const jitter = () => ((random = (Math.imul(random, 1664525) + 1013904223) >>> 0) / 4294967296) * 2 - 1;
  let closest = Infinity;
  let progressAt = 0;
  let nudge = [0, 0, 0];
  for (let t = 0; t < limit; t += DT) {
    const cell = cellAt(grid, ball.u);
    const left = maze.path.length - 1 - Math.max(0, maze.path.indexOf(cell));
    if (left < closest) {
      closest = left;
      progressAt = t;
    }
    const stuck = t - progressAt > 5;
    if (stuck && Math.round(t * 60) % 45 === 0) nudge = [jitter(), jitter(), jitter()];
    if (!stuck) nudge = [0, 0, 0];
    let target = course.hole;
    if (cell !== maze.end) {
      // Aim through the middle of the gap into the next cell, not at the
      // cell's middle, so the ball is not steered into the gap's corner.
      const edge = grid.edges[through.get(cell)];
      const gap = V.normalize(V.add(grid.points[edge.a], grid.points[edge.b]));
      target = V.normalize(V.add(gap, V.scale(V.sub(grid.cells[hop.get(cell)].center, gap), 0.6)));
    }
    const toward = V.tangent(V.sub(target, ball.u), ball.u);
    const dist = V.angleBetween(ball.u, target);
    const gain = stuck ? 0.6 : 1;
    const want = V.add(
      V.sub(V.scale(V.normalize(toward), dist * 24 * gain), V.scale(ball.v, 8)),
      V.scale(V.tangent(nudge, ball.u), 2.5),
    );
    const tilt = Math.asin(Math.min(Math.sin(0.4), V.length(want) / (GRAVITY * (5 / 7))));
    const desired = V.normalize(V.addScaled(V.scale(ball.u, -Math.cos(tilt)), V.normalize(want), Math.sin(tilt)));
    const now = V.applyQuat(gHat, V.conjugate(q));
    const angle = V.angleBetween(desired, now);
    const prev = omega;
    // A hand speeds up and slows down; it does not snap from one spin to another.
    const aim = angle > 1e-6 ? V.scale(V.normalize(V.cross(desired, now)), Math.min(angle / DT, 6)) : [0, 0, 0];
    omega = V.add(V.scale(omega, 0.75), V.scale(aim, 0.25));
    const rate = V.length(omega);
    if (rate > 1e-9) q = V.normalizeQuat(V.multiplyQuat(q, V.axisAngleQuat(V.scale(omega, 1 / rate), rate * DT)));
    const gravity = V.applyQuat(G, V.conjugate(q));
    const report = step(ball, course, { gravity, omega, alpha: V.scale(V.sub(omega, prev), 1 / DT) }, DT);
    if (process.env.TRACE && Math.round(t * 60) % 20 === 0) {
      console.log(t.toFixed(2), "cell", cell, "at", maze.path.indexOf(cell), "dist", dist.toFixed(3), "speed", V.length(ball.v).toFixed(2), "press", report.onCore.toFixed(2), "err", angle.toFixed(2), "hit", report.impact.toFixed(2));
    }
    if (report.dropped) return { solved: true, time: t };
  }
  const at = maze.path.indexOf(cellAt(grid, ball.u));
  return { solved: false, reached: at, of: maze.path.length };
}


if (process.argv[1]?.endsWith("autoplay.mjs")) {
  const [id, seed, limit] = process.argv.slice(2);
  const level = levelById(id);
  const maze = generateMaze(level.n, Number(seed ?? level.seed), level.difficulty);
  console.log(autoplay(maze, buildCourse(maze), Number(limit ?? 900)));
}
