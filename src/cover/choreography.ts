import type { V3, Quat } from "@/components/amaze-ball/vec";
import type { Level } from "@/components/amaze-ball/levels";
import type { Course } from "@/components/amaze-ball/physics";
import type { Maze } from "@/components/amaze-ball/maze";
import { across, cellAt, generateMaze } from "@/components/amaze-ball/maze";
import { buildCourse, nearestOnArc, radii, step } from "@/components/amaze-ball/physics";
import { GRAVITY, LEVELS } from "@/components/amaze-ball/levels";
import {
  add,
  angleBetween,
  applyQuat,
  axisAngleQuat,
  conjugate,
  cross,
  dot,
  multiplyQuat,
  normalize,
  normalizeQuat,
  scale,
  sub,
} from "@/components/amaze-ball/vec";

/**
 * The project cover, as numbers: for every frame, where each of the four
 * maze balls stands on the table, how it is turned, and where its steel
 * ball is. Pure, so the loop can be checked frame for frame in Node.
 *
 * The four balls stand in a line and roll along a table one place at a
 * time, right to left, like a lineup on a counter. Rolling is rolling: a
 * ball turns by exactly the distance it travels over its radius. As each
 * one comes to rest in the middle, the maze turns under its steel ball, the
 * way it does in the hand, carrying the ball along the maze's own corridors
 * until the hole comes round beneath it and it drops in. Then the line
 * moves on. After the green ball, the red one rolls in again, and because
 * its roll is the same simulation that made the first frame, the loop
 * closes exactly.
 *
 * On the way in, the steel ball is left to the page's own physics, so it
 * tumbles in its channels as the sphere rolls; where it comes to rest picks
 * the hole, a few cells on along the maze. From there its path is set
 * rather than simulated, along the corridor centres, so the solve takes
 * the same time on every level.
 */

export const FPS = 60;
/** One ball's turn in the middle, from arriving to the next arriving. */
export const BEAT = 228;
/** Of which the roll from one place to the next, the line moving. */
export const ROLL = 72;
/** And the rest: settling, the solve, the drop, a breath. */
export const SOLVE = BEAT - ROLL;
export const FRAMES = BEAT * LEVELS.length;

const SETTLE = 21;
const MOVE = 90;
const DROP = 24;

/** Distance between the balls in the line, in shell radii. */
export const SPACING = 3.05;
/** The shell's outer radius: what rolls on the table. */
export const RADIUS = 1.032;

/** Cells the steel ball travels on each level: about the same distance on each. */
const PATH_CELLS: Record<string, number> = { easy: 5, medium: 7, hard: 9, expert: 11 };

/** Where on the sphere the steel ball is held while the maze turns under it. */
const HOLD: V3 = normalize([0, -0.1, 1]);

/** An ease with no jolt at either end (zero speed and zero acceleration). */
export function smootherstep(t: number): number {
  const u = Math.min(1, Math.max(0, t));
  return u * u * u * (u * (u * 6 - 15) + 10);
}

/** The shortest turn taking unit vector `a` to unit vector `b`. */
export function turnBetween(a: V3, b: V3): Quat {
  const c = dot(a, b);
  if (c > 1 - 1e-12) return [0, 0, 0, 1];
  if (c < -1 + 1e-12) {
    const side = Math.abs(a[0]) < 0.9 ? cross(a, [1, 0, 0]) : cross(a, [0, 1, 0]);
    return axisAngleQuat(normalize(side), Math.PI);
  }
  const axis = cross(a, b);
  return normalizeQuat([axis[0], axis[1], axis[2], 1 + c]);
}

/** The turn from rolling along the table to `x`: about the line of sight, x over the radius. */
export function rolled(x: number): Quat {
  return axisAngleQuat([0, 0, 1], -x / RADIUS);
}

/** How far along the line has moved at frame `f`, in places. */
export function lineAt(f: number): number {
  const k = Math.floor(f / BEAT);
  const t = f - k * BEAT;
  return k + (t < SOLVE ? 0 : smootherstep((t - SOLVE) / ROLL));
}

/** Where ball `i` stands at frame `f`, in shell radii from the middle. */
export function standAt(i: number, f: number): number {
  const n = LEVELS.length;
  let p = (((i - lineAt(f)) % n) + n) % n;
  if (p > n / 2) p -= n;
  return p * SPACING;
}

export type BallFrame = {
  /** Along the table from the middle; off the frame beyond about ±2.4. */
  x: number;
  /** The sphere's turn, as a three.js quaternion [x, y, z, w]. */
  q: Quat;
  /** The steel ball's position inside the sphere, in shell radii, in the sphere's frame. */
  ball: V3;
  /** How much of the level's name to show under it, 0 to 1. */
  label: number;
};

export type BallTrack = {
  level: Level;
  seed: number;
  maze: Maze;
  course: Course;
  /** Frames of the roll in (ROLL + 1, the last arriving) and of the solve (SOLVE). */
  rollIn: { u: V3 }[];
  solve: { m: Quat; ball: V3 }[];
  /** The turn it arrives in and the turn it leaves in. */
  start: Quat;
  end: Quat;
};

/** The quaternion taking the frame before to this one, as angular velocity in the sphere's frame. */
function spin(before: Quat, after: Quat, dt: number): V3 {
  let delta = multiplyQuat(after, conjugate(before));
  if (delta[3] < 0) delta = [-delta[0], -delta[1], -delta[2], -delta[3]];
  const s = Math.sqrt(Math.max(0, 1 - delta[3] * delta[3]));
  if (s < 1e-10) return [0, 0, 0];
  const angle = 2 * Math.acos(Math.min(1, delta[3]));
  const world: V3 = scale([delta[0] / s, delta[1] / s, delta[2] / s], angle / dt);
  return applyQuat(world, conjugate(after));
}

/**
 * The corridor from cell `from` to the cell `cells` steps on, choosing the
 * way with the fewest turns beyond two (a straight run is dull, a zigzag
 * unreadable), then the lowest cell number.
 */
function corridor(maze: Maze, from: number, cells: number): number[] {
  const { grid } = maze;
  const paths: number[][] = [];
  const walk = (path: number[]) => {
    if (path.length === cells + 1) {
      paths.push(path);
      return;
    }
    const here = path[path.length - 1];
    for (const e of grid.cells[here].edges) {
      if (!maze.open[e]) continue;
      const next = across(grid, e, here);
      if (path.includes(next)) continue;
      walk([...path, next]);
    }
  };
  walk([from]);
  const turns = (path: number[]) => {
    let count = 0;
    for (let i = 2; i < path.length; i++) {
      const a = sub(grid.cells[path[i - 1]].center, grid.cells[path[i - 2]].center);
      const b = sub(grid.cells[path[i]].center, grid.cells[path[i - 1]].center);
      if (angleBetween(normalize(a), normalize(b)) > 0.5) count++;
    }
    return count;
  };
  paths.sort((a, b) => Math.abs(turns(a) - 2) - Math.abs(turns(b) - 2) || a[a.length - 1] - b[b.length - 1]);
  return paths[0] ?? [from];
}

/** A smooth curve through points on the unit sphere (Catmull-Rom, then back onto the sphere). */
function throughPoints(points: V3[], samples: number): V3[] {
  const out: V3[] = [];
  const p = (i: number) => points[Math.min(points.length - 1, Math.max(0, i))];
  for (let s = 0; s < points.length - 1; s++) {
    for (let k = 0; k < samples; k++) {
      const t = k / samples;
      const [p0, p1, p2, p3] = [p(s - 1), p(s), p(s + 1), p(s + 2)];
      const t2 = t * t;
      const t3 = t2 * t;
      const v: V3 = [0, 1, 2].map(
        (c) => 0.5 * (2 * p1[c] + (-p0[c] + p2[c]) * t + (2 * p0[c] - 5 * p1[c] + 4 * p2[c] - p3[c]) * t2 + (-p0[c] + 3 * p1[c] - 3 * p2[c] + p3[c]) * t3),
      ) as V3;
      out.push(normalize(v));
    }
  }
  out.push(points[points.length - 1]);
  return out;
}

/** The point `d` of the way along a polyline, by arc length. */
function along(line: V3[], lengths: number[], d: number): V3 {
  const total = lengths[lengths.length - 1];
  const target = Math.min(total, Math.max(0, d));
  let i = 1;
  while (i < lengths.length - 1 && lengths[i] < target) i++;
  const span = lengths[i] - lengths[i - 1] || 1;
  const t = (target - lengths[i - 1]) / span;
  const a = line[i - 1];
  const b = line[i];
  return normalize(add(scale(a, 1 - t), scale(b, t)));
}

/**
 * Down, for the steel balls. Leaned further toward the camera than the
 * game's (levels.ts DOWN), because the cover's camera is lower: with the
 * game's lean, a ball at rest sat on the very bottom edge of its sphere.
 * Nothing in the frame shows which way gravity points, only where the ball
 * rests, which is now on the lower front, in view.
 */
const GRAVITY_WORLD: V3 = scale(normalize([0, -0.62, 0.78]), GRAVITY);

/** A sphere turned so a given cell of its maze faces a given way. */
function facing(u: V3, toward: V3): Quat {
  return turnBetween(u, toward);
}

/**
 * Build one ball's part of the film. `startTurn` is how the sphere is
 * turned when it arrives; its steel ball starts wherever it has settled
 * waiting off the table, and the roll in moves it on.
 */
export function buildTrack(level: Level, startTurn: Quat): BallTrack {
  const seed = level.seed;
  const base = generateMaze(level.n, seed);
  const dt = 1 / FPS;

  // Waiting off to the right, before its roll in, the steel ball settles.
  const course0 = buildCourse(base);
  const waitTurn = multiplyQuat(rolled(SPACING), startTurn);
  const ball = { u: base.grid.cells[base.start].center, v: [0, 0, 0] as V3 };
  const rest = { gravity: applyQuat(GRAVITY_WORLD, conjugate(waitTurn)), omega: [0, 0, 0] as V3, alpha: [0, 0, 0] as V3 };
  for (let k = 0; k < FPS * 3; k++) step(ball, course0, rest, dt);

  // The roll in, through the page's own physics.
  const rollIn: { u: V3 }[] = [{ u: ball.u }];
  let before = waitTurn;
  let omegaBefore: V3 = [0, 0, 0];
  for (let j = 1; j <= ROLL; j++) {
    const x = SPACING * (1 - smootherstep(j / ROLL));
    const q = multiplyQuat(rolled(x), startTurn);
    const omega = spin(before, q, dt);
    const alpha = scale(sub(omega, omegaBefore), 1 / dt);
    step(ball, course0, { gravity: applyQuat(GRAVITY_WORLD, conjugate(q)), omega, alpha }, dt);
    rollIn.push({ u: ball.u });
    before = q;
    omegaBefore = omega;
  }

  // Settling in the middle, still under the physics.
  const solveBall: V3[] = [];
  const still = { gravity: applyQuat(GRAVITY_WORLD, conjugate(startTurn)), omega: [0, 0, 0] as V3, alpha: [0, 0, 0] as V3 };
  for (let j = 0; j < SETTLE; j++) {
    step(ball, course0, j === 0 ? { ...still, alpha: scale(omegaBefore, -1 / dt) } : still, dt);
    solveBall.push(ball.u);
  }

  // Where it came to rest picks the hole, a corridor's length on.
  const from = cellAt(base.grid, ball.u);
  const path = corridor(base, from, PATH_CELLS[level.id] ?? 6);
  const maze: Maze = { ...base, start: from, end: path[path.length - 1], path };
  const course = buildCourse(maze);

  // The corridor's centre line: from where the ball is, through each cell
  // middle and each gap between cells, to the middle of the hole.
  const { grid } = maze;
  const points: V3[] = [ball.u, grid.cells[path[0]].center];
  for (let i = 1; i < path.length; i++) {
    const e = grid.cells[path[i - 1]].edges.find((edge) => across(grid, edge, path[i - 1]) === path[i]);
    const edge = grid.edges[e ?? 0];
    points.push(normalize(add(grid.points[edge.a], grid.points[edge.b])));
    points.push(grid.cells[path[i]].center);
  }
  const line = throughPoints(points, 24);
  const lengths = [0];
  for (let i = 1; i < line.length; i++) lengths.push(lengths[i - 1] + angleBetween(line[i - 1], line[i]));
  const total = lengths[lengths.length - 1];

  // The maze turns under the ball, which is held where it can be seen.
  const solve: { m: Quat; ball: V3 }[] = solveBall.map((u) => ({ m: startTurn, ball: u }));
  let m = startTurn;
  const from0 = normalize(applyQuat(ball.u, startTurn));
  for (let j = 0; j < MOVE; j++) {
    const t = (j + 1) / MOVE;
    const u = along(line, lengths, total * smootherstep(t));
    const hold = normalize(add(scale(from0, 1 - smootherstep(t * 2.2)), scale(HOLD, smootherstep(t * 2.2))));
    m = normalizeQuat(multiplyQuat(turnBetween(normalize(applyQuat(u, m)), hold), m));
    solve.push({ m, ball: u });
  }
  const end = m;
  const top = solve[solve.length - 1].ball;
  const { core } = radii(course);
  const holeDepth = Math.min(0.32, core * 0.4);
  const d = course.ball * ((core + 1) / 2);
  const running = 1 - d * 1.06;
  const bottom = core * Math.cos(course.holeAngle) - holeDepth + d * 1.02;
  // The drop: into the hole, faster as it goes, as in the game.
  for (let j = 0; j < DROP; j++) {
    const t = (j + 1) / DROP;
    const r = running + (bottom - running) * t * t;
    solve.push({ m: end, ball: scale(normalize(top), r) });
  }
  while (solve.length < SOLVE) solve.push({ m: end, ball: scale(normalize(top), bottom) });

  // Positions so far are directions; before the drop the ball runs at the shell.
  for (const frame of solve.slice(0, SETTLE + MOVE)) frame.ball = scale(normalize(frame.ball), running);
  for (const frame of rollIn) frame.u = scale(normalize(frame.u), running);

  return { level, seed, maze, course, rollIn, solve, start: startTurn, end };
}

/** How each ball is turned as it arrives: its maze's first corridor toward the viewer. */
export function arrivalTurn(level: Level): Quat {
  const maze = generateMaze(level.n, level.seed);
  // Tipped a little, so the seam runs at an angle, as it would in a hand.
  const tilt = axisAngleQuat(normalize([1, 0.35, 0]), 0.35);
  return multiplyQuat(tilt, facing(maze.grid.cells[maze.start].center, [0, 0, 1]));
}

export function buildTracks(): BallTrack[] {
  return LEVELS.map((level) => buildTrack(level, arrivalTurn(level)));
}

/** Every ball at frame `f` (0 to FRAMES - 1; FRAMES is frame 0 again). */
export function frameAt(tracks: BallTrack[], f: number): BallFrame[] {
  const frame = ((Math.round(f) % FRAMES) + FRAMES) % FRAMES;
  return tracks.map((track, i) => {
    const g = (((frame - i * BEAT) % FRAMES) + FRAMES) % FRAMES;
    const x = standAt(i, frame);
    if (g < SOLVE) {
      const s = track.solve[g];
      const label = smootherstep((g - 6) / 24);
      return { x, q: s.m, ball: s.ball, label };
    }
    if (g < BEAT) {
      const j = g - SOLVE;
      return { x, q: multiplyQuat(rolled(x), track.end), ball: track.solve[SOLVE - 1].ball, label: 1 - smootherstep(j / 16) };
    }
    const j = g - (FRAMES - ROLL);
    if (j >= 0) return { x, q: multiplyQuat(rolled(x), track.start), ball: track.rollIn[j].u, label: 0 };
    // Waiting off the table: nowhere near the frame.
    return { x, q: multiplyQuat(rolled(x), track.start), ball: track.rollIn[0].u, label: 0 };
  });
}

/** How far the steel ball's centre is from the nearest wall's face, as an angle. */
export function clearance(course: Course, u: V3): number {
  const dir = normalize(u);
  let best = Infinity;
  for (const arc of course.arcs) best = Math.min(best, angleBetween(dir, nearestOnArc(arc, dir)) - course.wall);
  return best;
}
