/**
 * The run's clock: it counts only while the game is being played, so a
 * pause, or a trip to another tab, is never part of a time.
 *
 * Values, not an object with state: every change returns a new stopwatch,
 * and `now` is always passed in (milliseconds, from performance.now()), so
 * the clock can be tested without waiting and can never read one time
 * while another is being written.
 */
export type Stopwatch = {
  readonly running: boolean;
  /** When it last started running, in ms. */
  readonly since: number;
  /** Time run before that, in ms. */
  readonly banked: number;
};

export const STOPPED: Stopwatch = { running: false, since: 0, banked: 0 };

/** A new run, from nothing. */
export function started(now: number): Stopwatch {
  return { running: true, since: now, banked: 0 };
}

export function paused(watch: Stopwatch, now: number): Stopwatch {
  if (!watch.running) return watch;
  return { running: false, since: now, banked: watch.banked + Math.max(0, now - watch.since) };
}

export function resumed(watch: Stopwatch, now: number): Stopwatch {
  if (watch.running) return watch;
  return { running: true, since: now, banked: watch.banked };
}

/** Seconds run so far. */
export function elapsed(watch: Stopwatch, now: number): number {
  return (watch.banked + (watch.running ? Math.max(0, now - watch.since) : 0)) / 1000;
}
