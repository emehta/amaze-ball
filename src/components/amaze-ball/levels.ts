import type { Difficulty } from "@/components/amaze-ball/maze";

/**
 * The four balls, from the classic toy's colours: the harder the maze, the
 * finer its grid, so the channels narrow and the ball shrinks with them,
 * and the longer and less direct the way from the ring to the hole.
 *
 * Each level is one fixed maze, the same for everyone, until a player asks
 * for a new one; `seed` is the maze it starts on. Every maze of a level,
 * new ones included, falls inside its `difficulty` (see maze.ts `effort`).
 * Each level asks one and a half to two times what the one before it
 * does; Expert asks about a fifth more than the first version's Easy did
 * (96), and under three quarters of its Medium (184), which was the first
 * level found hard going.
 */
export type LevelId = "easy" | "medium" | "hard" | "expert";

export type Level = {
  id: LevelId;
  name: string;
  /** Cells along each edge of each of the six cube faces. */
  n: number;
  seed: number;
  /** The moulded plastic's colour, in sRGB. */
  color: string;
  difficulty: Difficulty;
};

export const LEVELS: Level[] = [
  { id: "easy", name: "Easy", n: 4, seed: 282, color: "#b8001f", difficulty: { route: [10, 14], effort: [16, 26] } },
  { id: "medium", name: "Medium", n: 5, seed: 300, color: "#f26207", difficulty: { route: [16, 21], effort: [36, 52] } },
  { id: "hard", name: "Hard", n: 6, seed: 390, color: "#0284c7", difficulty: { route: [22, 28], effort: [62, 86] } },
  { id: "expert", name: "Expert", n: 7, seed: 298, color: "#15924a", difficulty: { route: [30, 38], effort: [100, 135] } },
];

/**
 * Which mazes the seeds make. Raise it whenever a change to the levels or
 * to the generator gives a seed a different maze: the best times and seeds
 * a browser saved belong to the mazes they were saved on, and are let go.
 */
export const MAZES_VERSION = 3;

export function levelById(id: string): Level {
  return LEVELS.find((level) => level.id === id) ?? LEVELS[0];
}

/**
 * Gravity, as the angular acceleration it gives a sliding ball at the
 * ball's radius (g / R). A real 10 cm maze ball is near 200; this plays like
 * one about half a metre across, slow enough to steer and still quick.
 */
export const GRAVITY = 16;

/**
 * Which way is down, in the scene. Leaned toward the viewer, so the ball's
 * resting place at the bottom of the shell faces the camera instead of
 * hiding under the sphere.
 */
export const DOWN: [number, number, number] = [0, -0.866, 0.5];
