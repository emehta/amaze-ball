/**
 * When the ball makes a sound, and how loud: kept apart from the audio so
 * it can be tested, because the failure it guards against (a still ball
 * ticking) is heard, never seen.
 *
 * Speeds are in shell radii per second: the physics' angular speeds times
 * the radius the ball runs at.
 */

/** A knock softer than this is not heard. */
export const TICK_FLOOR = 0.2;
/** A knock this hard or harder is as loud as a knock gets. */
export const TICK_FULL = 1.6;
/** Rolling slower than this is silent. */
export const ROLL_FLOOR = 0.035;
/** Rolling this fast or faster is as loud as rolling gets. */
export const ROLL_FULL = 1.4;

/** How loud a knock at this speed into a wall is, from 0 (silent) to 1. */
export function knockLevel(speed: number): number {
  if (!(speed > TICK_FLOOR)) return 0;
  return Math.min(1, Math.sqrt((speed - TICK_FLOOR) / (TICK_FULL - TICK_FLOOR)));
}

/** How loud the roll at this speed is, from 0 (silent) to 1. */
export function rollLevel(speed: number): number {
  if (!(speed > ROLL_FLOOR)) return 0;
  const t = Math.min(1, (speed - ROLL_FLOOR) / (ROLL_FULL - ROLL_FLOOR));
  return t * t * (3 - 2 * t);
}
