import type { Maze } from "@/components/amaze-ball/maze";
import type { Course } from "@/components/amaze-ball/physics";
import { occlusionMap } from "@/components/amaze-ball/maze";

/**
 * The core's shading: how much light reaches each point of it, darker where
 * the walls meet it. Pure and free of three.js, so the occlusion worker can
 * run it without loading a renderer.
 */

/** Size of the shading map, equirectangular. */
export const SHADING_SIZE = { width: 768, height: 384 } as const;

/** How far a wall's shade spreads across the core, as a share of a cell. */
const REACH = 0.16;

export function coreShading(maze: Maze, course: Course): Uint8Array {
  const cell = Math.PI / 2 / maze.grid.n;
  return occlusionMap(maze, course.wall, cell * REACH, SHADING_SIZE.width, SHADING_SIZE.height);
}
