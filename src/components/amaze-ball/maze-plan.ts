import type { Difficulty, Maze } from "@/components/amaze-ball/maze";
import { buildGrid, generateMaze, routeBetween } from "@/components/amaze-ball/maze";
import { coreShading } from "@/components/amaze-ball/shading";

/**
 * A maze's whole making, on whatever thread runs it (the maze worker, or the
 * page where there is none), and how it crosses between threads. Kept apart
 * from maze-source.ts so the worker's bundle has no worker in it.
 */
export type ReadyMaze = {
  maze: Maze;
  /** The core's shading (see shading.ts). */
  shading: Uint8Array;
};

/**
 * A maze as the worker sends it: plain numbers, which cross between threads
 * cheaply, one byte for each edge of the grid, 1 where it is open.
 */
export type MazePlan = {
  open: Uint8Array;
  start: number;
  end: number;
  shading: Uint8Array;
};

export type PlanRequest = { id: number; n: number; seed: number; difficulty: Difficulty };
export type PlanReply = { id: number; plan: MazePlan } | { id: number; error: string };

/** All the work of a maze, on whatever thread runs it. */
export function planMaze(n: number, seed: number, difficulty: Difficulty): MazePlan {
  const maze = generateMaze(n, seed, difficulty);
  return { open: Uint8Array.from(maze.open, Number), start: maze.start, end: maze.end, shading: coreShading(maze) };
}

/** A plan back into the maze it was made from. */
export function readyMaze(n: number, plan: MazePlan): ReadyMaze {
  const grid = buildGrid(n);
  if (plan.open.length !== grid.edges.length) throw new Error(`a plan for ${plan.open.length} edges, not ${grid.edges.length}`);
  const walls = { grid, open: Array.from(plan.open, Boolean) };
  return {
    maze: { ...walls, start: plan.start, end: plan.end, path: routeBetween(walls, plan.start, plan.end) },
    shading: plan.shading,
  };
}
