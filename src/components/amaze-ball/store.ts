import type { LevelId } from "@/components/amaze-ball/levels";
import { LEVELS } from "@/components/amaze-ball/levels";

/**
 * What the game remembers between visits, in this browser only: the level
 * last played, the maze each level is on, the best time on each maze, and
 * whether the sound is off. Any of it may be missing or unreadable (a private
 * window, storage blocked), and the game then starts fresh.
 */
export type Stored = {
  level: LevelId;
  seeds: Record<LevelId, number>;
  /** Best time in seconds, by `level:seed`. */
  best: Record<string, number>;
  muted: boolean;
  /** Whether the sphere has ever been turned here, which retires the hint. */
  played: boolean;
};

const KEY = "amaze-ball:v1";

export function defaults(): Stored {
  return {
    level: "easy",
    seeds: Object.fromEntries(LEVELS.map((level) => [level.id, level.seed])) as Record<LevelId, number>,
    best: {},
    muted: false,
    played: false,
  };
}

export function readStored(): Stored {
  const base = defaults();
  try {
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return base;
    const parsed = JSON.parse(raw) as Partial<Stored>;
    const level = LEVELS.some((l) => l.id === parsed.level) ? (parsed.level as LevelId) : base.level;
    const seeds = { ...base.seeds };
    for (const l of LEVELS) {
      const seed = parsed.seeds?.[l.id];
      if (Number.isInteger(seed) && (seed as number) >= 0) seeds[l.id] = seed as number;
    }
    const best: Record<string, number> = {};
    for (const [key, value] of Object.entries(parsed.best ?? {})) {
      if (typeof value === "number" && Number.isFinite(value) && value > 0) best[key] = value;
    }
    return { level, seeds, best, muted: parsed.muted === true, played: parsed.played === true };
  } catch {
    return base;
  }
}

export function writeStored(value: Stored): void {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(value));
  } catch {
    // Storage full or blocked: the game still plays, it just forgets.
  }
}

export function bestKey(level: LevelId, seed: number): string {
  return `${level}:${seed}`;
}

/** 83.46 seconds as "1:23.4". */
export function formatTime(seconds: number): string {
  const tenths = Math.floor(seconds * 10);
  const m = Math.floor(tenths / 600);
  const s = Math.floor((tenths % 600) / 10);
  return `${m}:${String(s).padStart(2, "0")}.${tenths % 10}`;
}
