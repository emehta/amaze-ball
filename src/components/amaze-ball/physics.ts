import type { V3 } from "@/components/amaze-ball/vec";
import type { Arc, Maze } from "@/components/amaze-ball/maze";
import {
  addScaled,
  angleBetween,
  cross,
  dot,
  length,
  normalize,
  scale,
  tangent,
} from "@/components/amaze-ball/vec";
import { wallArcs } from "@/components/amaze-ball/maze";

/**
 * The steel ball, rolling in the gap between the maze's core and the clear
 * shell around it.
 *
 * The gap is barely wider than the ball, so the ball can only move across
 * the sphere, never in or out: its position is a unit vector `u`, and its
 * velocity `v` an angular one, tangent to the sphere at `u`. Everything is
 * worked in the sphere's own frame, where the walls stand still. Turning the
 * sphere shows up here the way it would to a passenger on it: gravity swings
 * round, and the turning itself pushes the ball (the Euler, Coriolis and
 * centrifugal terms), which is what makes the maze slide under a ball that
 * wants to stay where it is.
 *
 * A solid ball rolling without slipping accelerates at 5/7 of what a
 * sliding one would, because part of every push goes into its spin.
 */

export type Course = {
  arcs: Arc[];
  /** How far the cull test reaches for each arc, as a cosine. */
  cull: number[];
  /** The ball's radius, as an angle seen from the centre. */
  ball: number;
  /** Half a wall's thickness, as an angle. */
  wall: number;
  /** Where the hole is, and its radius as an angle. */
  hole: V3;
  holeAngle: number;
  start: V3;
};

/** How big the ball, the walls and the hole are, as fractions of a cell. */
export const PROPORTIONS = { ball: 0.25, wall: 0.085, hole: 0.34 };

/** How much wider the gap between core and shell is than the ball. */
export const GAP = 1.12;

/** The clear shell's outer radius. Its inner radius is 1, the unit of every length here. */
export const SHELL_RADIUS = 1.032;

/** How close the ball's centre comes to the shell and to the core, in ball radii. */
const CLEAR_OF_SHELL = 1.06;
const CLEAR_OF_CORE = 1.02;

export type Radii = {
  /** The core's radius: sized so the gap is just wider than the ball. */
  core: number;
  /** The radius the ball's centre runs at, midway across the gap. */
  mid: number;
  /** The ball's own radius. */
  ball: number;
  /** How deep the hole goes into the core. */
  holeDepth: number;
};

export function radii(course: Course): Radii {
  const k = GAP * course.ball;
  const core = (1 - k) / (1 + k);
  const mid = (core + 1) / 2;
  return { core, mid, ball: course.ball * mid, holeDepth: Math.min(0.32, core * 0.4) };
}

/** Where the ball's centre is as it rests on the shell (gravity outward) or on the core (inward). */
export function restingRadius(r: Radii, against: "shell" | "core"): number {
  return against === "shell" ? 1 - r.ball * CLEAR_OF_SHELL : r.core + r.ball * CLEAR_OF_CORE;
}

/** Where the ball's centre is at the bottom of the hole, along the hole's axis. */
export function holeFloor(r: Radii, course: Course): number {
  return r.core * Math.cos(course.holeAngle) - r.holeDepth + r.ball * CLEAR_OF_CORE;
}

export function buildCourse(maze: Maze): Course {
  const cell = Math.PI / 2 / maze.grid.n;
  const ball = PROPORTIONS.ball * cell;
  const wall = PROPORTIONS.wall * cell;
  const arcs = wallArcs(maze);
  return {
    arcs,
    cull: arcs.map((arc) => Math.cos(Math.min(Math.PI, arc.reach + ball + wall + 0.02))),
    ball,
    wall,
    hole: maze.grid.cells[maze.end].center,
    holeAngle: PROPORTIONS.hole * cell,
    start: maze.grid.cells[maze.start].center,
  };
}

export type Ball = {
  u: V3;
  v: V3;
};

/** What the sphere is doing this step, all in the sphere's own frame. */
export type Forces = {
  /** Gravity, in radians per second squared at the ball's radius. */
  gravity: V3;
  /** The sphere's spin, radians per second. */
  omega: V3;
  /** How fast that spin is changing, radians per second squared. */
  alpha: V3;
};

export type StepReport = {
  /** The hardest the ball struck a wall, as the speed it lost (rad/s). */
  impact: number;
  /** How hard gravity presses the ball onto the core, from -1 to 1; below 0 it rests on the shell. */
  onCore: number;
  /** Whether the ball has fallen into the hole. */
  dropped: boolean;
};

export const ROLLING = 5 / 7;
/** Rolling resistance, per second. Steel on plastic rolls a long way. */
const DAMPING = 0.8;
/** How much of its speed into a wall the ball keeps as it bounces off. */
const RESTITUTION = 0.32;
/**
 * Slower than this into a wall, radians per second, and the ball is resting
 * on it rather than striking it: it stops dead and nothing is reported.
 * Without this, a ball leaning on a wall under gravity bounced off it by a
 * hair every frame, and each of those counted as a knock, which played as a
 * constant faint ticking from a ball that was not moving.
 */
export const REST_SPEED = 0.25;
/**
 * How much of the turning sphere's pull reaches the ball. A ball rolling on
 * a turning surface is carried along by it far more than a sliding one
 * would be, and the ball here rolls between two surfaces at once, so it is
 * mostly carried: the sphere turns under it only when turned sharply.
 */
const FRAME_PULL = 0.3;
/** The sharpest change of spin the ball feels, radians per second squared. */
const MAX_ALPHA = 40;
/** The ball drops once gravity presses it onto the core at least this hard. */
export const DROP_PRESS = 0.12;

export function newBall(course: Course): Ball {
  return { u: course.start, v: [0, 0, 0] };
}

/** The point of `arc` nearest the unit vector `u`. */
export function nearestOnArc(arc: Arc, u: V3): V3 {
  const q = addScaled(u, arc.normal, -dot(u, arc.normal));
  const along = cross(arc.normal, arc.from);
  const t = Math.atan2(dot(q, along), dot(q, arc.from));
  if (t >= 0 && t <= arc.angle && length(q) > 1e-9) return normalize(q);
  return dot(u, arc.from) > dot(u, arc.to) ? arc.from : arc.to;
}

/**
 * Advance the ball by `dt` seconds. Steps are split so the ball never moves
 * more than a fraction of its own radius in one, which is what keeps it from
 * passing through a wall at speed.
 */
export function step(ball: Ball, course: Course, forces: Forces, dt: number): StepReport {
  const report: StepReport = { impact: 0, onCore: 0, dropped: false };
  const speed = length(ball.v);
  const steps = Math.min(24, Math.max(1, Math.ceil((speed * dt) / (course.ball * 0.3))));
  const h = dt / steps;
  for (let s = 0; s < steps; s++) {
    substep(ball, course, forces, h, report);
    if (report.dropped) break;
  }
  return report;
}

/**
 * Fastest the ball may go: what 24 steps can carry without any one moving
 * more than 0.3 of its radius, over the longest frame the scene passes in
 * (a thirtieth of a second).
 */
function maxSpeed(course: Course): number {
  return course.ball * 0.3 * 24 * 30;
}

function substep(ball: Ball, course: Course, forces: Forces, h: number, report: StepReport) {
  const { gravity, omega, alpha } = forces;
  let { u, v } = ball;

  const g = length(gravity);
  const press = g > 0 ? -dot(gravity, u) / g : 0;
  report.onCore = press;

  // The turning sphere's pull on a ball riding it.
  const coriolis = scale(cross(omega, v), -2 * FRAME_PULL);
  const centrifugal = scale(cross(omega, cross(omega, u)), -FRAME_PULL);
  // A hand cannot stop a sphere dead, so a jolt in the input is not a jolt here.
  const a = length(alpha);
  const euler = scale(cross(a > MAX_ALPHA ? scale(alpha, MAX_ALPHA / a) : alpha, u), -FRAME_PULL);
  let push = tangent(
    [
      gravity[0] + coriolis[0] + centrifugal[0] + euler[0],
      gravity[1] + coriolis[1] + centrifugal[1] + euler[1],
      gravity[2] + coriolis[2] + centrifugal[2] + euler[2],
    ],
    u,
  );

  // Over the hole with the core underneath, the ball tips into it.
  const fromHole = angleBetween(u, course.hole);
  if (press > 0 && fromHole < course.holeAngle) {
    const inward = normalize(tangent(course.hole, u));
    push = addScaled(push, inward, g * press * 1.5);
  }

  v = addScaled(v, push, ROLLING * h);
  v = scale(v, Math.exp(-DAMPING * h));
  const sp = length(v);
  const cap = maxSpeed(course);
  if (sp > cap) v = scale(v, cap / sp);

  // Move in pieces no longer than 0.3 of the ball's radius, meeting the
  // walls after each. The steps were sized from the speed at the start of
  // the frame, and a hard spin of the sphere can add several radians a
  // second within one, so the move is split again here if it has to be.
  const pieces = Math.min(64, Math.max(1, Math.ceil((length(v) * h) / (course.ball * 0.3))));
  for (let k = 0; k < pieces; k++) {
    u = normalize(addScaled(u, v, h / pieces));
    v = scale(normalize(tangent(v, u)), length(v));
    ({ u, v } = collide(course, u, v, report, push, h));
  }

  ball.u = u;
  ball.v = v;

  if (press > DROP_PRESS && angleBetween(u, course.hole) < course.holeAngle - course.ball * 0.55) {
    report.dropped = true;
  }
}

/** Push the ball out of any wall it overlaps and bounce it off. */
function collide(course: Course, u: V3, v: V3, report: StepReport, push: V3, h: number): Ball {
  // Twice, so a ball wedged in a corner settles against both walls.
  const limit = course.ball + course.wall;
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < course.arcs.length; i++) {
      if (dot(u, course.arcs[i].middle) < course.cull[i]) continue;
      const near = nearestOnArc(course.arcs[i], u);
      const d = angleBetween(u, near);
      if (d >= limit) continue;
      let away = tangent(scale(near, -1), u);
      if (length(away) < 1e-12) away = scale(v, -1);
      if (length(away) < 1e-12) continue;
      away = normalize(away);
      const depth = limit - d;
      u = normalize(addScaled(scale(u, Math.cos(depth)), away, Math.sin(depth)));
      const into = dot(v, away);
      // What one step of the push into this wall adds, and a little over, is
      // resting on it. Only the push into the wall counts: gravity along the
      // wall, or a slow frame, must not turn a real knock into a rest.
      const rest = Math.max(REST_SPEED, 1.5 * Math.max(0, -dot(push, away)) * ROLLING * h);
      if (into < 0 && -into <= rest) {
        v = addScaled(v, away, -into);
      } else if (into < 0) {
        report.impact = Math.max(report.impact, -into);
        v = addScaled(v, away, -(1 + RESTITUTION) * into);
        // A little of the sideways speed is lost to the rub against the wall.
        const along = addScaled(v, away, -dot(v, away));
        v = addScaled(scale(along, 0.97), away, dot(v, away));
      }
      v = tangent(v, u);
    }
  }
  return { u, v };
}
