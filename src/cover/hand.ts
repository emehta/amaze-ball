import type { Quat, V3 } from "@/components/amaze-ball/vec";
import type { Course, Radii } from "@/components/amaze-ball/physics";
import { restingRadius, step } from "@/components/amaze-ball/physics";
import { applyQuat, axisAngleQuat, conjugate, multiplyQuat, normalizeQuat, scale, sub } from "@/components/amaze-ball/vec";

/**
 * The hand that holds a maze ball in the cover film: how it turns the
 * sphere, and what the steel ball inside does about it, worked out by the
 * game's own physics. Pure, so the film can be planned and checked in Node.
 *
 * A move turns the sphere about one of the camera's axes, eased in and out
 * with no jolt at either end, and then holds it still a moment while the
 * ball rolls on, the way a person tilts a toy and watches.
 */
export const FPS = 60;
const DT = 1 / FPS;

/** Which way a move turns the sphere: tipping its top away, turning it on its upright, or twisting it face on. */
export type Axis = "tip" | "turn" | "twist";
export const AXES: Record<Axis, V3> = { tip: [1, 0, 0], turn: [0, 1, 0], twist: [0, 0, 1] };

export type Move = { axis: Axis; degrees: number };

/** Frames a hand takes over a turn: a quarter turn in about 0.65 s, a small one in 0.4. */
export function turnFrames(degrees: number): number {
  return Math.round(16 + Math.abs(degrees) * 0.3);
}

/** Frames the sphere is held still after a move, the ball rolling on. */
export const HOLD_FRAMES = 18;

/** How quickly the ball moves between resting on the shell and on the core, as in the game. */
const SETTLE_SECONDS = 0.05;

/** An ease with no jolt at either end (zero speed and zero acceleration). */
export function smootherstep(t: number): number {
  const u = Math.min(1, Math.max(0, t));
  return u * u * u * (u * (u * 6 - 15) + 10);
}

/** Everything the film carries from one frame to the next. */
export type Moment = {
  /** The sphere's turn, as a three.js quaternion [x, y, z, w]. */
  q: Quat;
  /** The steel ball's direction and angular velocity, in the sphere's frame. */
  u: V3;
  v: V3;
  /** The sphere's spin in its own frame, for the next frame's change of spin. */
  omega: V3;
  /** How far out the ball's centre is, between resting on the core and on the shell. */
  radial: number;
};

/** One frame of the film for one ball. */
export type Frame = {
  q: Quat;
  /** The ball's centre, in the sphere's frame, in shell radii. */
  ball: V3;
  /** Pressed onto the core (above 0) or the shell (below), as physics.ts reports it. */
  press: number;
  dropped: boolean;
};

/** The spin taking turn `before` to turn `after` in one frame, in the sphere's own frame. */
export function spinBetween(before: Quat, after: Quat): V3 {
  let delta = multiplyQuat(after, conjugate(before));
  if (delta[3] < 0) delta = [-delta[0], -delta[1], -delta[2], -delta[3]];
  const s = Math.sqrt(Math.max(0, 1 - delta[3] * delta[3]));
  if (s < 1e-10) return [0, 0, 0];
  const angle = 2 * Math.acos(Math.min(1, delta[3]));
  return applyQuat(scale([delta[0] / s, delta[1] / s, delta[2] / s], angle / DT), conjugate(after));
}

/** A ball at rest at `u`, the sphere held at `q`, resting against the shell. */
export function momentAt(q: Quat, u: V3, r: Radii): Moment {
  return { q, u, v: [0, 0, 0], omega: [0, 0, 0], radial: restingRadius(r, "shell") };
}

/**
 * Advance the film one frame: the sphere to `q`, and the ball through the
 * physics, under `gravity` (in the scene).
 */
export function advance(course: Course, r: Radii, gravity: V3, moment: Moment, q: Quat): { moment: Moment; frame: Frame } {
  const omega = spinBetween(moment.q, q);
  const alpha = scale(sub(omega, moment.omega), 1 / DT);
  const ball = { u: moment.u, v: moment.v };
  const report = step(ball, course, { gravity: applyQuat(gravity, conjugate(q)), omega, alpha }, DT);
  // On the core above the equator of gravity, against the shell below it, as the game draws it.
  const t = Math.min(1, Math.max(0, (report.onCore + 0.08) / 0.16));
  const onCore = t * t * (3 - 2 * t);
  const want = restingRadius(r, "shell") + (restingRadius(r, "core") - restingRadius(r, "shell")) * onCore;
  const radial = moment.radial + (want - moment.radial) * (1 - Math.exp(-DT / SETTLE_SECONDS));
  return {
    moment: { q, u: ball.u, v: ball.v, omega, radial },
    frame: { q, ball: scale(ball.u, radial), press: report.onCore, dropped: report.dropped },
  };
}

/**
 * A turn of the sphere by `angle` about the scene axis `axis` over `frames`,
 * then held for `hold`, recording every frame; it stops early, the frame
 * after the ball drops.
 */
export function turn(course: Course, r: Radii, gravity: V3, moment: Moment, axis: V3, angle: number, frames: number, hold: number, out: Frame[]): Moment {
  const from = moment.q;
  let now = moment;
  for (let j = 1; j <= frames + hold; j++) {
    const q = normalizeQuat(multiplyQuat(axisAngleQuat(axis, angle * smootherstep(j / frames)), from));
    const next = advance(course, r, gravity, now, q);
    now = next.moment;
    out.push(next.frame);
    if (next.frame.dropped) break;
  }
  return now;
}

/** How a stretch of film reads: what the ball does in view, and how much the hand turns the sphere. */
export type Reading = {
  /** How far the ball rolls through the maze while in view, as an angle at the centre. */
  rolled: number;
  /** How far it moves across the picture while in view, in shell radii. */
  travel: number;
  /**
   * How far it moves both through the maze and across the picture at once:
   * a ball rolling down a corridor, not the maze sliding under a ball that
   * stays put, nor the ball carried in a pocket.
   */
  natural: number;
  /** Frames it spends out of view. */
  hidden: number;
  /** How far the hand turns the sphere, in all, in radians. */
  turned: number;
};

/** The ball is in view within this angle of the line of sight. */
export const IN_VIEW = (55 * Math.PI) / 180;

export function read(frames: Frame[], toward: V3): Reading {
  const reading: Reading = { rolled: 0, travel: 0, natural: 0, hidden: 0, turned: 0 };
  const seen = Math.cos(IN_VIEW);
  for (let i = 1; i < frames.length; i++) {
    const a = frames[i - 1];
    const b = frames[i];
    const before = applyQuat(a.ball, a.q);
    const after = applyQuat(b.ball, b.q);
    reading.turned += 2 * Math.acos(Math.min(1, Math.abs(multiplyQuat(b.q, conjugate(a.q))[3])));
    if ((after[0] * toward[0] + after[1] * toward[1] + after[2] * toward[2]) / Math.hypot(...after) < seen) {
      reading.hidden++;
      continue;
    }
    const rolled = angleOf(a.ball, b.ball);
    const travel = Math.hypot(after[0] - before[0], after[1] - before[1], after[2] - before[2]);
    reading.rolled += rolled;
    reading.travel += travel;
    reading.natural += Math.min(rolled, travel);
  }
  return reading;
}

function angleOf(a: V3, b: V3): number {
  const la = Math.hypot(...a);
  const lb = Math.hypot(...b);
  return Math.acos(Math.min(1, Math.max(-1, (a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) / (la * lb))));
}

/** A move from a plan, as a turn. */
export function perform(course: Course, r: Radii, gravity: V3, moment: Moment, move: Move, out: Frame[]): Moment {
  return turn(course, r, gravity, moment, AXES[move.axis], (move.degrees * Math.PI) / 180, turnFrames(move.degrees), HOLD_FRAMES, out);
}
