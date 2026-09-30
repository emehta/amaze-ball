/**
 * The four balls, from the classic toy's colours: the harder the maze, the
 * finer its grid, so the channels narrow and the ball shrinks with them.
 *
 * Each level is one fixed maze, the same for everyone, until a player asks
 * for a new one; `seed` is the maze it starts on.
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
};

export const LEVELS: Level[] = [
  { id: "easy", name: "Easy", n: 4, seed: 11, color: "#b8001f" },
  { id: "medium", name: "Medium", n: 6, seed: 23, color: "#f26207" },
  { id: "hard", name: "Hard", n: 8, seed: 37, color: "#0284c7" },
  { id: "expert", name: "Expert", n: 10, seed: 41, color: "#15924a" },
];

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
