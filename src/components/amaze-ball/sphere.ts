import * as THREE from "three";
import type { V3 } from "@/components/amaze-ball/vec";
import type { Level } from "@/components/amaze-ball/levels";
import type { Maze } from "@/components/amaze-ball/maze";
import type { Course } from "@/components/amaze-ball/physics";
import type { Dimensions } from "@/components/amaze-ball/meshes";
import { generateMaze, occlusionMap, wallPosts } from "@/components/amaze-ball/maze";
import { buildCourse } from "@/components/amaze-ball/physics";
import {
  alongY,
  coreMaterial,
  dimensions,
  holeDepthMaterial,
  occlusionTexture,
  PLASTIC,
  postGeometry,
  seamMaterial,
  shellMaterial,
  steelMaterial,
  wallGeometry,
  xrayMaterial,
} from "@/components/amaze-ball/meshes";

/**
 * One maze ball, everything inside the clear shell: the core with its hole,
 * the walls and posts, the start ring, the steel ball, and the see-through
 * marks for the ball and the hole. The game builds one per level; the
 * project cover builds all four. The shell is apart (`buildShell`), since
 * the game keeps one shell while the maze inside it changes.
 */
export type SphereParts = {
  level: Level;
  maze: Maze;
  course: Course;
  d: Dimensions;
  group: THREE.Group;
  ballMesh: THREE.Mesh;
  ghost: THREE.Mesh;
  holeGhost: THREE.Mesh;
  holeDepth: number;
  dispose(): void;
};

const vec = (v: V3) => new THREE.Vector3(v[0], v[1], v[2]);

export type SphereOptions = {
  /** Put the start and the hole in other cells of the same maze (the project cover does). */
  start?: number;
  end?: number;
  /** Leave out the ring marking the start. */
  startRing?: boolean;
};

/**
 * Build a level's maze ball. `steel` is the ball's material, shared, since
 * it carries the reflection the scene renders for it; it is not disposed
 * with the rest.
 */
export function buildSphere(level: Level, seed: number, steel: THREE.Material, options: SphereOptions = {}): SphereParts {
  const generated = generateMaze(level.n, seed);
  const maze: Maze = { ...generated, start: options.start ?? generated.start, end: options.end ?? generated.end };
  const course = buildCourse(maze);
  const d = dimensions(course);
  const color = new THREE.Color(level.color);
  const hole = vec(course.hole);
  const group = new THREE.Group();
  const add = <T extends THREE.Object3D>(object: T) => {
    group.add(object);
    return object;
  };

  const cell = Math.PI / 2 / level.n;
  const occlusion = occlusionTexture(occlusionMap(maze, course.wall, cell * 0.16, 768, 384), 768, 384);
  const plastic = coreMaterial(color, hole, course.holeAngle, occlusion);
  const core = new THREE.Mesh(new THREE.SphereGeometry(d.core, 192, 128), plastic);
  core.customDepthMaterial = holeDepthMaterial(hole, course.holeAngle);
  core.castShadow = true;
  core.receiveShadow = true;
  add(core);

  const wallMaterial = new THREE.MeshPhysicalMaterial({ ...PLASTIC, color, vertexColors: true });
  const walls = new THREE.Mesh(wallGeometry(course.arcs, d), wallMaterial);
  walls.castShadow = true;
  walls.receiveShadow = true;
  add(walls);

  const postPoints = wallPosts(maze);
  const posts = new THREE.InstancedMesh(postGeometry(d), wallMaterial, postPoints.length);
  const matrix = new THREE.Matrix4();
  postPoints.forEach((p, i) => {
    posts.setMatrixAt(i, matrix.makeRotationFromQuaternion(alongY(vec(p))));
  });
  posts.instanceMatrix.needsUpdate = true;
  posts.castShadow = true;
  posts.receiveShadow = true;
  add(posts);

  // The hole: a short tube into the core, closed at the bottom, and a steel
  // grommet round its rim so it reads as the goal from anywhere.
  const rimRadius = d.core * Math.sin(course.holeAngle);
  const rimHeight = d.core * Math.cos(course.holeAngle);
  const holeDepth = Math.min(0.32, d.core * 0.4);
  // Inside the hole the light has to get in past the rim, so it is dark.
  const inside = new THREE.MeshPhysicalMaterial({ color: color.clone().multiplyScalar(0.22), roughness: 0.6, envMapIntensity: 0.35, side: THREE.BackSide });
  const tube = new THREE.Mesh(new THREE.CylinderGeometry(rimRadius, rimRadius * 0.97, holeDepth, 48, 1, true), inside);
  tube.position.y = rimHeight - holeDepth / 2;
  const bottom = new THREE.Mesh(
    new THREE.CircleGeometry(rimRadius * 0.97, 48),
    new THREE.MeshPhysicalMaterial({ color: color.clone().multiplyScalar(0.12), roughness: 0.7, envMapIntensity: 0.2 }),
  );
  bottom.rotation.x = -Math.PI / 2;
  bottom.position.y = rimHeight - holeDepth;
  const grommet = new THREE.Mesh(new THREE.TorusGeometry(rimRadius + d.ball * 0.12, d.ball * 0.14, 16, 72), steelMaterial(0.18));
  grommet.rotation.x = Math.PI / 2;
  grommet.position.y = rimHeight;
  grommet.castShadow = true;
  const holeGroup = new THREE.Group();
  holeGroup.add(tube, bottom, grommet);
  tube.receiveShadow = true;
  bottom.receiveShadow = true;
  holeGroup.quaternion.copy(alongY(hole));
  add(holeGroup);

  // The goal seen through the core when it is round the back: a ring across
  // the mouth of the hole, drawn only where the core hides it.
  const holeGhost = new THREE.Mesh(new THREE.RingGeometry(rimRadius * 0.55, rimRadius * 1.05, 48), xrayMaterial("#ffffff", 0.3));
  holeGhost.rotation.x = -Math.PI / 2;
  holeGhost.position.y = rimHeight + 0.003;
  holeGhost.renderOrder = 5;
  holeGhost.layers.set(2);
  holeGhost.userData.opacity = 0.3;
  const holeGhostGroup = new THREE.Group();
  holeGhostGroup.add(holeGhost);
  holeGhostGroup.quaternion.copy(alongY(hole));
  add(holeGhostGroup);

  // Where the ball starts: a ring moulded into the core, a shade lighter.
  const startRing = new THREE.Mesh(
    new THREE.TorusGeometry(d.core * Math.sin(course.holeAngle * 0.95), d.ball * 0.07, 10, 64),
    new THREE.MeshPhysicalMaterial({ color: color.clone().lerp(new THREE.Color("#ffffff"), 0.6), roughness: 0.35, clearcoat: 0.4 }),
  );
  startRing.rotation.x = Math.PI / 2;
  startRing.position.y = d.core * Math.cos(course.holeAngle * 0.95);
  const startGroup = new THREE.Group();
  startGroup.add(startRing);
  startGroup.quaternion.copy(alongY(vec(course.start)));
  if (options.startRing !== false) add(startGroup);
  else {
    startRing.geometry.dispose();
    (startRing.material as THREE.Material).dispose();
  }

  const ballMesh = add(new THREE.Mesh(new THREE.SphereGeometry(d.ball, 64, 48), steel));
  ballMesh.castShadow = true;
  // A shade larger than the ball, so wherever the ball itself is in view the
  // ghost is in front of it and not drawn.
  const ghost = add(new THREE.Mesh(new THREE.SphereGeometry(d.ball * 1.12, 24, 16), xrayMaterial("#ffffff", 0.42)));
  ghost.renderOrder = 6;
  ghost.layers.set(2);
  ghost.userData.opacity = 0.42;

  const dispose = () => {
    group.traverse((child) => {
      if (child instanceof THREE.InstancedMesh) child.dispose();
      const mesh = child as THREE.Mesh;
      mesh.geometry?.dispose();
      mesh.customDepthMaterial?.dispose();
      const material = mesh.material as THREE.Material | THREE.Material[] | undefined;
      for (const m of Array.isArray(material) ? material : material ? [material] : []) {
        if (m !== steel) m.dispose();
      }
    });
    occlusion.dispose();
  };

  return { level, maze, course, d, group, ballMesh, ghost, holeGhost, holeDepth, dispose };
}

/**
 * The clear shell and the seam where its two halves were welded.
 * `refractive` for the offline cover only (see shellMaterial).
 */
export function buildShell(refractive = false): THREE.Group {
  const group = new THREE.Group();
  const shell = new THREE.Mesh(new THREE.SphereGeometry(1.032, 128, 96), shellMaterial(refractive));
  shell.renderOrder = 2;
  shell.layers.set(1);
  const seam = new THREE.Mesh(new THREE.TorusGeometry(1.032, 0.0065, 12, 256), seamMaterial(refractive));
  seam.rotation.x = Math.PI / 2;
  seam.layers.set(1);
  group.add(shell, seam);
  return group;
}
