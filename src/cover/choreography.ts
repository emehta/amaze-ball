import type { Quat, V3 } from "@/components/amaze-ball/vec";
import type { Level, LevelId } from "@/components/amaze-ball/levels";
import type { Course, Radii } from "@/components/amaze-ball/physics";
import type { Maze } from "@/components/amaze-ball/maze";
import type { Frame, Moment, Move } from "@/cover/hand";
import { cellAt, generateMaze, routeBetween } from "@/components/amaze-ball/maze";
import { buildCourse, DROP_PRESS, holeFloor, nearestOnArc, radii, SHELL_RADIUS } from "@/components/amaze-ball/physics";
import { GRAVITY, LEVELS } from "@/components/amaze-ball/levels";
import { angleBetween, applyQuat, axisAngleQuat, cross, dot, length, multiplyQuat, normalize, normalizeQuat, scale } from "@/components/amaze-ball/vec";
import { advance, FPS, momentAt, perform, read, smootherstep, turn, turnFrames } from "@/cover/hand";
import { HANDS } from "@/cover/hands";

/**
 * The project cover, as numbers: for every frame, where each of the four
 * maze balls stands on the table, how it is turned, and where its steel
 * ball is. Pure, so the loop can be checked frame for frame in Node.
 *
 * The four balls stand in a line and roll along a table one place at a
 * time, right to left, like a lineup on a counter. Rolling is rolling: a
 * ball turns by exactly the distance it travels over its radius. As each
 * one comes to rest in the middle, a hand takes it: a few tilts and twists
 * (hands.ts), and the steel ball inside rolls through the maze by itself,
 * carried up in a pocket here, running down a corridor there, all of it
 * the game's own physics under gravity straight down. It ends in a dead
 * end, which is its hole: the hand turns the hole up to face the camera,
 * the ball drops in, and the line moves on. After the green ball the red
 * one rolls in again, and because its roll is the same simulation that
 * made the first frame, the loop closes exactly.
 */

export { FPS, smootherstep };

/** Of each ball's turn in the middle, the roll from one place to the next, the line moving. */
export const ROLL = 66;
/** And the rest: settling, the hand's moves, the drop, a breath. */
export const SOLVE = 246;
/** One ball's turn in the middle, from arriving to the next arriving. */
export const BEAT = ROLL + SOLVE;
export const FRAMES = BEAT * LEVELS.length;

/** Frames held still as a ball arrives, before the hand moves it. */
export const SETTLE = 12;
/** Frames the ball takes to fall into the hole once it drops: the game's 0.52 s. */
export const SINK = 31;
/** The fewest frames the ball rests in its hole before the line moves on. */
export const REST = 12;
/** What the hand's moves and the drop may take between them. */
export const MOVES_BUDGET = SOLVE - SETTLE - SINK - REST;

/** Distance between the balls in the line, in shell radii. */
export const SPACING = 3.05;
/** The shell's outer radius: what rolls on the table. */
export const RADIUS = SHELL_RADIUS;

/** How far above the table's level the camera looks from, in degrees. */
export const CAMERA_TILT = 7;
/** Toward the camera from the middle ball, in the scene. */
export const TOWARD_CAMERA: V3 = [0, Math.sin((CAMERA_TILT * Math.PI) / 180), Math.cos((CAMERA_TILT * Math.PI) / 180)];

/** Down, for the steel balls: straight down, as the table says it is. */
export const GRAVITY_WORLD: V3 = [0, -GRAVITY, 0];

/**
 * Where the hand turns the hole to, to drop the ball in: toward the camera
 * and 22 degrees above the middle, so it faces up, and the ball is seen as
 * it falls.
 */
export const DROP_POSE: V3 = normalize([0, Math.sin((22 * Math.PI) / 180), Math.cos((22 * Math.PI) / 180)]);

/** How one ball is played: the turn it arrives in, the hand's moves, and the dead end the ball ends in. */
export type Hand = {
  /** How the sphere is turned as it rolls in, from `arrivalTurn`'s: degrees on its upright, then tipped. */
  arrival: { turn: number; tip: number };
  moves: Move[];
  /** The cell the ball is played into, which is the maze's hole. */
  hole: number;
};

export type Hands = Record<LevelId, Hand>;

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
  hand: Hand;
  /** The level's maze, its hole where the hand plays the ball to. */
  maze: Maze;
  course: Course;
  /** The ball through the roll in: ROLL + 1 positions, the last as it arrives. */
  rollIn: V3[];
  /** Every frame in the middle, SOLVE of them. */
  solve: Frame[];
  /** The frame of `solve` the ball drops at. */
  dropAt: number;
  /** The turn it arrives in and the turn it leaves in. */
  start: Quat;
  end: Quat;
};

/**
 * How a ball is turned as it arrives: its maze's start toward the viewer,
 * tipped a little so the seam runs at an angle as it would in a hand, then
 * turned on its upright and tipped by `arrival` (degrees).
 */
export function arrivalTurn(level: Level, arrival: Hand["arrival"] = { turn: 0, tip: 0 }): Quat {
  const maze = generateMaze(level.n, level.seed, level.difficulty);
  const tilt = axisAngleQuat(normalize([1, 0.35, 0]), 0.35);
  const facing = multiplyQuat(tilt, turnBetween(maze.grid.cells[maze.start].center, [0, 0, 1]));
  const turned = multiplyQuat(axisAngleQuat([0, 1, 0], (arrival.turn * Math.PI) / 180), facing);
  return normalizeQuat(multiplyQuat(axisAngleQuat([1, 0, 0], (arrival.tip * Math.PI) / 180), turned));
}

/** A level's maze with its hole moved to `hole`, and its course. The walls are the level's own. */
export function mazeWithHole(level: Level, hole: number): { maze: Maze; course: Course; r: Radii } {
  const base = generateMaze(level.n, level.seed, level.difficulty);
  const maze: Maze = { ...base, end: hole, path: routeBetween(base, base.start, hole) };
  const course = buildCourse(maze);
  return { maze, course, r: radii(course) };
}

/**
 * The roll in: the sphere waits off the table to the right while its steel
 * ball settles, then rolls into the middle, the ball tumbling in its
 * channels through the physics. The ball's positions on the way, how things
 * stand as it arrives, and that last frame, which begins its turn in the
 * middle.
 */
export function arrive(maze: Maze, course: Course, r: Radii, startTurn: Quat): { rollIn: V3[]; moment: Moment; arrival: Frame } {
  const waitTurn = multiplyQuat(rolled(SPACING), startTurn);
  let moment = momentAt(waitTurn, maze.grid.cells[maze.start].center, r);
  for (let k = 0; k < FPS * 3; k++) moment = advance(course, r, GRAVITY_WORLD, moment, waitTurn).moment;
  const rollIn: V3[] = [scale(moment.u, moment.radial)];
  let arrival: Frame = { q: waitTurn, ball: rollIn[0], press: 0, dropped: false };
  for (let j = 1; j <= ROLL; j++) {
    const q = multiplyQuat(rolled(SPACING * (1 - smootherstep(j / ROLL))), startTurn);
    const next = advance(course, r, GRAVITY_WORLD, moment, q);
    moment = next.moment;
    arrival = next.frame;
    rollIn.push(next.frame.ball);
  }
  return { rollIn, moment, arrival };
}

/**
 * The first SETTLE frames in the middle: the frame the ball arrives in,
 * then the sphere held still. The roll in shows its frames up to the one
 * before, so no frame of the physics is skipped and none is shown twice.
 */
export function settle(course: Course, r: Radii, arrived: Moment, arrival: Frame): { moment: Moment; frames: Frame[] } {
  const frames: Frame[] = [arrival];
  const moment = turn(course, r, GRAVITY_WORLD, arrived, [1, 0, 0], 0, 1, SETTLE - 2, frames);
  return { moment, frames };
}

/** The turn bringing the hole round to the drop pose the shortest way, or null if it is there. */
export function dropTurn(q: Quat, hole: V3): { axis: V3; angle: number } | null {
  const at = applyQuat(hole, q);
  const axis = cross(at, DROP_POSE);
  const size = length(axis);
  if (size < 1e-9) return null;
  return { axis: scale(axis, 1 / size), angle: Math.atan2(size, dot(at, DROP_POSE)) };
}

/**
 * Turn the hole up until the ball drops, then let it fall into the hole as
 * it does in the game while the hand finishes the turn. Appends to `solve`
 * up to SOLVE frames, and returns the frame it dropped at, or -1 if it
 * never did.
 */
export function playDrop(course: Course, r: Radii, moment: Moment, hole: V3, solve: Frame[]): number {
  const drop = dropTurn(moment.q, hole);
  if (!drop) return -1;
  const frames = turnFrames((drop.angle * 180) / Math.PI);
  const from = moment.q;
  const at = (j: number) => normalizeQuat(multiplyQuat(axisAngleQuat(drop.axis, drop.angle * smootherstep(j / frames)), from));
  let now = moment;
  let j = 1;
  for (; j <= frames && solve.length < SOLVE; j++) {
    const next = advance(course, r, GRAVITY_WORLD, now, at(j));
    now = next.moment;
    solve.push(next.frame);
    if (next.frame.dropped) break;
  }
  const dropAt = solve.length - 1;
  if (!solve[dropAt]?.dropped) return -1;
  const sinkFrom = solve[dropAt].ball;
  const sinkTo = scale(hole, holeFloor(r, course));
  for (let k = 1; solve.length < SOLVE; k++) {
    const t = Math.min(1, k / SINK);
    solve.push({
      q: at(Math.min(frames, j + k)),
      ball: [0, 1, 2].map((c) => sinkFrom[c] + (sinkTo[c] - sinkFrom[c]) * t * t) as V3,
      press: 1,
      dropped: true,
    });
  }
  return dropAt;
}

/**
 * Build one ball's part of the film from its hand: arrive, settle, the
 * moves, then the hole turned up and the drop, and a breath.
 */
export function buildTrack(level: Level, hand: Hand = HANDS[level.id]): BallTrack {
  const { maze, course, r } = mazeWithHole(level, hand.hole);
  const start = arrivalTurn(level, hand.arrival);
  const { rollIn, moment: arrived, arrival } = arrive(maze, course, r, start);
  const settled = settle(course, r, arrived, arrival);
  const solve = settled.frames;
  let moment = settled.moment;
  for (const move of hand.moves) moment = perform(course, r, GRAVITY_WORLD, moment, move, solve);
  const dropAt = playDrop(course, r, moment, maze.grid.cells[maze.end].center, solve);
  if (dropAt < 0) throw new Error(`${level.id}: the ball never drops into cell ${hand.hole}`);
  if (dropAt + SINK + REST > SOLVE) throw new Error(`${level.id}: the hand takes ${dropAt + SINK + REST} frames, more than ${SOLVE}`);
  return { level, hand, maze, course, rollIn, solve, dropAt, start, end: solve[SOLVE - 1].q };
}

/** The fewest cells' width a ball must roll by itself, in view, before it drops. */
export const NATURAL_CELLS = 3;
/** The most of its time in the middle a ball may spend out of view before it drops. */
export const MOST_HIDDEN = 0.1;
/** The fewest cells along the maze from where the ball comes to rest to its hole. */
export const HOLE_AWAY = 3;

/**
 * What is wrong with a ball's part of the film, if anything, against what
 * the cover is for: the steel ball rolling through its maze by itself (not
 * the maze turning under a ball held still), in view, into a dead end a few
 * cells on, dropping in only once the hand has turned the hole up, and
 * resting there a moment. The planner keeps only plans with none of these,
 * and the cover's test fails on any.
 */
export function faults(track: BallTrack): string[] {
  const found: string[] = [];
  const { maze, solve, dropAt, level } = track;
  const reading = read(solve.slice(0, dropAt + 1), TOWARD_CAMERA);
  const cell = Math.PI / 2 / level.n;
  if (reading.natural <= NATURAL_CELLS * cell) found.push(`rolls ${reading.natural.toFixed(2)} by itself, under ${NATURAL_CELLS} cells' width (${(NATURAL_CELLS * cell).toFixed(2)})`);
  if (reading.hidden > dropAt * MOST_HIDDEN) found.push(`out of view for ${reading.hidden} of ${dropAt} frames`);
  if (solve.slice(0, dropAt).some((f) => f.dropped)) found.push("drops before its hole is turned up");
  if (!(solve[dropAt]?.press > DROP_PRESS)) found.push("drops with its hole facing down");
  if (dropAt + SINK + REST > SOLVE) found.push(`no time left to rest in the hole (drops at ${dropAt})`);
  const ways = maze.grid.cells[maze.end].edges.filter((e) => maze.open[e]).length;
  if (ways !== 1) found.push(`its hole, cell ${maze.end}, is not a dead end`);
  const from = cellAt(maze.grid, normalize(solve[0].ball));
  const away = routeBetween(maze, from, maze.end).length - 1;
  if (away < HOLE_AWAY) found.push(`its hole is ${away} cells on, under ${HOLE_AWAY}`);
  return found;
}

export function buildTracks(): BallTrack[] {
  return LEVELS.map((level) => buildTrack(level));
}

/** Every ball at frame `f` (0 to FRAMES - 1; FRAMES is frame 0 again). */
export function frameAt(tracks: BallTrack[], f: number): BallFrame[] {
  const frame = ((Math.round(f) % FRAMES) + FRAMES) % FRAMES;
  return tracks.map((track, i) => {
    const g = (((frame - i * BEAT) % FRAMES) + FRAMES) % FRAMES;
    const x = standAt(i, frame);
    if (g < SOLVE) {
      const s = track.solve[g];
      return { x, q: s.q, ball: s.ball, label: smootherstep((g - 6) / 24) };
    }
    if (g < BEAT) {
      const j = g - SOLVE;
      return { x, q: multiplyQuat(rolled(x), track.end), ball: track.solve[SOLVE - 1].ball, label: 1 - smootherstep(j / 16) };
    }
    const j = g - (FRAMES - ROLL);
    if (j >= 0) return { x, q: multiplyQuat(rolled(x), track.start), ball: track.rollIn[j], label: 0 };
    // Waiting off the table: nowhere near the frame.
    return { x, q: multiplyQuat(rolled(x), track.start), ball: track.rollIn[0], label: 0 };
  });
}

/** How far the steel ball's centre is from the nearest wall's face, as an angle. */
export function clearance(course: Course, u: V3): number {
  const dir = normalize(u);
  let best = Infinity;
  for (const arc of course.arcs) best = Math.min(best, angleBetween(dir, nearestOnArc(arc, dir)) - course.wall);
  return best;
}
