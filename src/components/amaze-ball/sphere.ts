import * as THREE from "three";
import type { Level } from "@/components/amaze-ball/levels";
import type { Maze } from "@/components/amaze-ball/maze";
import type { Course } from "@/components/amaze-ball/physics";
import type { Dimensions } from "@/components/amaze-ball/meshes";
import { generateMaze, wallPosts } from "@/components/amaze-ball/maze";
import { coreShading, SHADING_SIZE } from "@/components/amaze-ball/shading";
import { buildCourse, radii } from "@/components/amaze-ball/physics";
import {
  aimCore,
  alongY,
  coreMaterial,
  dimensions,
  holeDepthMaterial,
  occlusionTexture,
  PLASTIC,
  postGeometry,
  seamMaterial,
  SHELL_RADIUS,
  shellMaterial,
  steelMaterial,
  toVector3,
  wallGeometry,
  xrayMaterial,
} from "@/components/amaze-ball/meshes";

/**
 * One maze ball, everything inside the clear shell: the core with its hole,
 * the walls and posts, the start ring, the steel ball, and the see-through
 * marks for the ball and the hole. The shell is apart (`buildShell`), since
 * the game keeps one shell while the maze inside it changes.
 *
 * Materials and geometry are made apart too. A maze's geometry is its own,
 * but its materials outlive it (`createSphereMaterials`): a level switch
 * repaints them, changing a colour and a few uniforms, and compiles
 * nothing. Disposing them with each maze had three.js link fourteen shader
 * programs again on every switch.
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
  /** Frees the maze's geometry and shading, never the materials. */
  dispose(): void;
};

/** The materials one maze ball is drawn with, repainted for each maze. */
export type SphereMaterials = {
  core: THREE.MeshPhysicalMaterial;
  coreShadow: THREE.MeshDepthMaterial;
  walls: THREE.MeshPhysicalMaterial;
  inside: THREE.MeshPhysicalMaterial;
  bottom: THREE.MeshPhysicalMaterial;
  grommet: THREE.MeshPhysicalMaterial;
  startRing: THREE.MeshPhysicalMaterial;
  holeGhost: THREE.MeshBasicMaterial;
  ballGhost: THREE.MeshBasicMaterial;
  /** The ball's, shared with whatever renders its reflection; not disposed here. */
  steel: THREE.Material;
  dispose(): void;
};

export type SphereOptions = {
  /** Put the start and the hole in other cells of the same maze (the project cover does). */
  start?: number;
  end?: number;
  /** Leave out the ring marking the start. */
  startRing?: boolean;
  /** The core's shading, if it has been computed already (a worker does). */
  occlusion?: Uint8Array;
};

/** Materials for one maze ball, painted for no level yet. */
export function createSphereMaterials(steel: THREE.Material): SphereMaterials {
  const blank = new THREE.DataTexture(new Uint8Array([255]), 1, 1, THREE.RedFormat);
  blank.needsUpdate = true;
  const up = new THREE.Vector3(0, 1, 0);
  const materials: SphereMaterials = {
    core: coreMaterial(new THREE.Color(), up, 0.1, blank),
    coreShadow: holeDepthMaterial(up, 0.1),
    walls: new THREE.MeshPhysicalMaterial({ ...PLASTIC, vertexColors: true }),
    // Inside the hole the light has to get in past the rim, so it is dark.
    inside: new THREE.MeshPhysicalMaterial({ roughness: 0.6, envMapIntensity: 0.35, side: THREE.BackSide }),
    bottom: new THREE.MeshPhysicalMaterial({ roughness: 0.7, envMapIntensity: 0.2 }),
    grommet: steelMaterial(0.18),
    startRing: new THREE.MeshPhysicalMaterial({ roughness: 0.35, clearcoat: 0.4 }),
    holeGhost: xrayMaterial("#ffffff", 0.3),
    ballGhost: xrayMaterial("#ffffff", 0.42),
    steel,
    dispose() {
      for (const m of [materials.core, materials.coreShadow, materials.walls, materials.inside, materials.bottom, materials.grommet, materials.startRing, materials.holeGhost, materials.ballGhost]) m.dispose();
      blank.dispose();
    },
  };
  return materials;
}

const WHITE = new THREE.Color("#ffffff");

/** Repaint the materials for a level and its hole. */
function paint(materials: SphereMaterials, level: Level, course: Course, occlusion: THREE.Texture) {
  const color = new THREE.Color(level.color);
  const hole = toVector3(course.hole);
  materials.core.color.copy(color);
  aimCore(materials.core, hole, course.holeAngle, occlusion);
  aimCore(materials.coreShadow, hole, course.holeAngle);
  materials.walls.color.copy(color);
  materials.inside.color.copy(color).multiplyScalar(0.22);
  materials.bottom.color.copy(color).multiplyScalar(0.12);
  materials.startRing.color.copy(color).lerp(WHITE, 0.6);
}

/**
 * Build a level's maze ball, and paint `materials` for it. The materials
 * are shared with whatever maze was built with them before, so put these
 * parts in the scene in place of that one straight away.
 */
export function buildSphere(level: Level, seed: number, materials: SphereMaterials, options: SphereOptions = {}): SphereParts {
  const generated = generateMaze(level.n, seed);
  const maze: Maze = { ...generated, start: options.start ?? generated.start, end: options.end ?? generated.end };
  const course = buildCourse(maze);
  const d = dimensions(course);
  const hole = toVector3(course.hole);
  const group = new THREE.Group();
  const add = <T extends THREE.Object3D>(object: T) => {
    group.add(object);
    return object;
  };

  const occlusion = occlusionTexture(options.occlusion ?? coreShading(maze, course), SHADING_SIZE.width, SHADING_SIZE.height);
  paint(materials, level, course, occlusion);

  const core = add(new THREE.Mesh(new THREE.SphereGeometry(d.core, 192, 128), materials.core));
  core.customDepthMaterial = materials.coreShadow;
  core.castShadow = true;
  core.receiveShadow = true;

  const walls = add(new THREE.Mesh(wallGeometry(course.arcs, d), materials.walls));
  walls.castShadow = true;
  walls.receiveShadow = true;

  const postPoints = wallPosts(maze);
  const posts = add(new THREE.InstancedMesh(postGeometry(d), materials.walls, postPoints.length));
  const matrix = new THREE.Matrix4();
  postPoints.forEach((p, i) => posts.setMatrixAt(i, matrix.makeRotationFromQuaternion(alongY(toVector3(p)))));
  posts.instanceMatrix.needsUpdate = true;
  posts.castShadow = true;
  posts.receiveShadow = true;

  // The hole: a short tube into the core, closed at the bottom, and a steel
  // grommet round its rim so it reads as the goal from anywhere.
  const rimRadius = d.core * Math.sin(course.holeAngle);
  const rimHeight = d.core * Math.cos(course.holeAngle);
  const { holeDepth } = radii(course);
  const tube = new THREE.Mesh(new THREE.CylinderGeometry(rimRadius, rimRadius * 0.97, holeDepth, 48, 1, true), materials.inside);
  tube.position.y = rimHeight - holeDepth / 2;
  tube.receiveShadow = true;
  const bottom = new THREE.Mesh(new THREE.CircleGeometry(rimRadius * 0.97, 48), materials.bottom);
  bottom.rotation.x = -Math.PI / 2;
  bottom.position.y = rimHeight - holeDepth;
  bottom.receiveShadow = true;
  const grommet = new THREE.Mesh(new THREE.TorusGeometry(rimRadius + d.ball * 0.12, d.ball * 0.14, 16, 72), materials.grommet);
  grommet.rotation.x = Math.PI / 2;
  grommet.position.y = rimHeight;
  grommet.castShadow = true;
  const holeGroup = add(new THREE.Group());
  holeGroup.add(tube, bottom, grommet);
  holeGroup.quaternion.copy(alongY(hole));

  // The goal seen through the core when it is round the back: a ring across
  // the mouth of the hole, drawn only where the core hides it.
  const holeGhost = new THREE.Mesh(new THREE.RingGeometry(rimRadius * 0.55, rimRadius * 1.05, 48), materials.holeGhost);
  holeGhost.rotation.x = -Math.PI / 2;
  holeGhost.position.y = rimHeight + 0.003;
  holeGhost.renderOrder = 5;
  holeGhost.layers.set(2);
  holeGhost.userData.opacity = 0.3;
  const holeGhostGroup = add(new THREE.Group());
  holeGhostGroup.add(holeGhost);
  holeGhostGroup.quaternion.copy(alongY(hole));

  // Where the ball starts: a ring moulded into the core, a shade lighter.
  if (options.startRing !== false) {
    const startRing = new THREE.Mesh(new THREE.TorusGeometry(d.core * Math.sin(course.holeAngle * 0.95), d.ball * 0.07, 10, 64), materials.startRing);
    startRing.rotation.x = Math.PI / 2;
    startRing.position.y = d.core * Math.cos(course.holeAngle * 0.95);
    const startGroup = add(new THREE.Group());
    startGroup.add(startRing);
    startGroup.quaternion.copy(alongY(toVector3(course.start)));
  }

  const ballMesh = add(new THREE.Mesh(new THREE.SphereGeometry(d.ball, 64, 48), materials.steel));
  ballMesh.castShadow = true;
  // A shade larger than the ball, so wherever the ball itself is in view the
  // ghost is in front of it and not drawn.
  const ghost = add(new THREE.Mesh(new THREE.SphereGeometry(d.ball * 1.12, 24, 16), materials.ballGhost));
  ghost.renderOrder = 6;
  ghost.layers.set(2);
  ghost.userData.opacity = 0.42;

  const dispose = () => {
    group.traverse((child) => {
      if (child instanceof THREE.InstancedMesh) child.dispose();
      (child as THREE.Mesh).geometry?.dispose();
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
  const shell = new THREE.Mesh(new THREE.SphereGeometry(SHELL_RADIUS, 128, 96), shellMaterial(refractive));
  shell.renderOrder = 2;
  shell.layers.set(1);
  const seam = new THREE.Mesh(new THREE.TorusGeometry(SHELL_RADIUS, 0.0065, 12, 256), seamMaterial(refractive));
  seam.rotation.x = Math.PI / 2;
  seam.layers.set(1);
  group.add(shell, seam);
  return group;
}
