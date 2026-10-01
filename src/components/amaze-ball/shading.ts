import type { Walls } from "@/components/amaze-ball/maze";
import { occlusionMap } from "@/components/amaze-ball/maze";
import { PROPORTIONS } from "@/components/amaze-ball/physics";

/**
 * The core's shading: how much light reaches each point of it, darker where
 * the walls meet it. It depends on the walls alone, never on where the
 * start and the hole are. Pure and free of three.js, so the maze worker
 * can run it without loading a renderer.
 */

/** Size of the shading map, equirectangular. */
export const SHADING_SIZE = { width: 768, height: 384 } as const;

/** How far a wall's shade spreads across the core, as a share of a cell. */
const REACH = 0.16;

export function coreShading(walls: Walls): Uint8Array {
  const cell = Math.PI / 2 / walls.grid.n;
  return occlusionMap(walls, PROPORTIONS.wall * cell, cell * REACH, SHADING_SIZE.width, SHADING_SIZE.height);
}
