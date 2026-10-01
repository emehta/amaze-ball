import * as THREE from "three";
import type { Maze } from "@/components/amaze-ball/maze";
import { DOWN } from "@/components/amaze-ball/levels";
import { toVector3 } from "@/components/amaze-ball/meshes";
import { CAMERA_TILT } from "@/components/amaze-ball/stage";

/** Where the start faces as a maze begins: the viewer, a little below the middle. */
export const START_FACING = new THREE.Vector3(0, Math.sin(CAMERA_TILT - 0.3), Math.cos(CAMERA_TILT - 0.3));
/** Which way the ball falls, in the scene. */
const FALL = toVector3(DOWN).normalize();

/**
 * How far above level the way out of the start is turned. Exactly level,
 * a ball in a skewed cell (near a cube's corner) slid along the floor of
 * the start and out of it in about one maze in five; from 20 degrees up,
 * in none of 600.
 */
const WAY_OUT_RISE = THREE.MathUtils.degToRad(30);

/**
 * How the sphere is turned as a maze begins: the start toward the viewer,
 * twisted about it so the way out of the start runs off to the side and a
 * little uphill. The ball then waits at the ring, in the start's lower
 * corner, for the first turn of the hand, rather than rolling off down the
 * first corridor by itself.
 */
export function turnToStart(maze: Maze, out: THREE.Quaternion): THREE.Quaternion {
  const start = toVector3(maze.grid.cells[maze.start].center);
  out.setFromUnitVectors(start, START_FACING);
  if (maze.path.length < 2) return out;
  // The way out, as the viewer sees it once the start faces them.
  const way = toVector3(maze.grid.cells[maze.path[1]].center).sub(start).applyQuaternion(out);
  way.addScaledVector(START_FACING, -way.dot(START_FACING)).normalize();
  // Across the way the ball would fall, on the side the way out is already on, and tipped up.
  const fall = FALL.clone().addScaledVector(START_FACING, -FALL.dot(START_FACING)).normalize();
  const level = new THREE.Vector3().crossVectors(START_FACING, fall);
  if (way.dot(level) < 0) level.negate();
  const aim = level.multiplyScalar(Math.cos(WAY_OUT_RISE)).addScaledVector(fall, -Math.sin(WAY_OUT_RISE));
  const angle = Math.atan2(new THREE.Vector3().crossVectors(way, aim).dot(START_FACING), way.dot(aim));
  return out.premultiply(new THREE.Quaternion().setFromAxisAngle(START_FACING, angle));
}
