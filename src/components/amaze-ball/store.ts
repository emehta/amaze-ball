import type { LevelId } from "@/components/amaze-ball/levels";
import type { Theme } from "@/components/amaze-ball/theme";
import { LEVELS, MAZES_VERSION } from "@/components/amaze-ball/levels";
import { STORAGE_KEY } from "@/components/amaze-ball/theme";

/**
 * What the game remembers between visits, in this browser only: the level
 * last played, the maze each level is on, the best time on each maze, and
 * whether the sound is off. Any of it may be missing or unreadable (a private
 * window, storage blocked), and the game then starts fresh.
 */
export type Stored = {
  /** Which mazes `seeds` and `best` belong to (levels.ts MAZES_VERSION). */
  mazes: number;
  level: LevelId;
  seeds: Record<LevelId, number>;
  /** Best time in seconds, by `level:seed`. */
  best: Record<string, number>;
  muted: boolean;
  /** Whether the sphere has ever been turned here, which retires the hint. */
  played: boolean;
  /** Light or dark as chosen, or null to follow the system. */
  theme: Theme | null;
};

const KEY = STORAGE_KEY;

export function defaults(): Stored {
  return {
    mazes: MAZES_VERSION,
    level: "easy",
    seeds: Object.fromEntries(LEVELS.map((level) => [level.id, level.seed])) as Record<LevelId, number>,
    best: {},
    muted: false,
    played: false,
    theme: null,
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
    const best: Record<string, number> = {};
    // Seeds and times saved on other mazes than these mean nothing here.
    if (parsed.mazes === MAZES_VERSION) {
      for (const l of LEVELS) {
        const seed = parsed.seeds?.[l.id];
        if (Number.isSafeInteger(seed) && (seed as number) >= 0) seeds[l.id] = seed as number;
      }
      for (const [key, value] of Object.entries(parsed.best ?? {})) {
        if (typeof value === "number" && Number.isFinite(value) && value > 0) best[key] = value;
      }
    }
    const theme = parsed.theme === "light" || parsed.theme === "dark" ? parsed.theme : null;
    return { mazes: MAZES_VERSION, level, seeds, best, muted: parsed.muted === true, played: parsed.played === true, theme };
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
