import * as THREE from "three";
import type { V3 } from "@/components/amaze-ball/vec";
import type { Level } from "@/components/amaze-ball/levels";
import type { Ball, Course } from "@/components/amaze-ball/physics";
import type { Dimensions } from "@/components/amaze-ball/meshes";
import type { Controls } from "@/components/amaze-ball/controls";
import type { Sound } from "@/components/amaze-ball/sound";
import type { Theme } from "@/components/amaze-ball/theme";
import { generateMaze, occlusionMap, wallPosts } from "@/components/amaze-ball/maze";
import { buildCourse, DROP_PRESS, newBall, step } from "@/components/amaze-ball/physics";
import { DOWN, GRAVITY } from "@/components/amaze-ball/levels";
import {
  alongY,
  contactShadowTexture,
  lightPoolTexture,
  coreMaterial,
  dimensions,
  postGeometry,
  seamMaterial,
  shellMaterial,
  steelMaterial,
  wallGeometry,
  xrayMaterial,
  occlusionTexture,
  holeDepthMaterial,
  PLASTIC,
} from "@/components/amaze-ball/meshes";
import { createControls } from "@/components/amaze-ball/controls";
import { createSound } from "@/components/amaze-ball/sound";
import { studioEnvironment } from "@/components/amaze-ball/studio";
import { knockLevel, rollLevel } from "@/components/amaze-ball/sound-cues";

/**
 * The scene and its loop: the sphere, the ball, the light, and the hand
 * turning it.
 *
 * The page is lit like a product photograph, by a softbox room reflected in
 * everything and one key light from above casting real shadows, so the
 * walls shade the core and the ball shades the maze under it. The steel
 * ball reflects the actual maze around it, rendered from where it sits.
 */
export type GameEvents = {
  /** The first time the sphere is turned on this maze. */
  onStart(): void;
  /** The ball has fallen in and settled. */
  onSolved(): void;
  /** Whether the ball sits over the hole with the hole facing down. */
  onHoleHint(show: boolean): void;
  /**
   * Whether the sound is on but still silent, because the sphere has only
   * been scrolled or twisted, and a browser starts sound only on a click,
   * a tap or a key.
   */
  onSoundLocked(locked: boolean): void;
  /** Once a frame while the clock runs: seconds since the start. */
  onTick(seconds: number): void;
};

export type Game = {
  load(level: Level, seed: number): void;
  setTheme(theme: Theme): void;
  restart(): void;
  setMuted(muted: boolean): void;
  dispose(): void;
};

/** How quickly the sphere follows the hand: a time constant, in seconds. */
const FOLLOW = 0.045;
const CAMERA_TILT = THREE.MathUtils.degToRad(12);
/**
 * Room kept clear of the sphere for the title and clock above it and the
 * level picker and buttons below, in CSS pixels.
 */
const CLEAR_TOP = 72;
const CLEAR_BOTTOM = 166;

type Build = {
  level: Level;
  course: Course;
  d: Dimensions;
  objects: THREE.Object3D[];
  textures: THREE.Texture[];
  ballMesh: THREE.Mesh;
  ghost: THREE.Mesh;
  holeGhost: THREE.Mesh;
  holeDepth: number;
  start: THREE.Quaternion;
};

export function createGame(canvas: HTMLCanvasElement, events: GameEvents): Game {
  const phone = typeof window !== "undefined" && window.matchMedia("(pointer: coarse)").matches;
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: "high-performance" });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.toneMappingExposure = 1.0;
  renderer.setClearColor(0x000000, 0);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.shadowMap.autoUpdate = false;

  const scene = new THREE.Scene();
  const studios = { light: studioEnvironment(renderer, false), dark: studioEnvironment(renderer, true) };
  let environment = studios.light.texture;
  scene.environment = environment;
  scene.environmentIntensity = 0.85;

  const camera = new THREE.PerspectiveCamera(28, 1, 0.1, 50);
  const towardCamera = new THREE.Vector3();

  const key = new THREE.DirectionalLight(0xffffff, 1.9);
  key.position.set(-1.6, 4.2, 2.4);
  key.castShadow = true;
  key.shadow.mapSize.set(phone ? 1024 : 2048, phone ? 1024 : 2048);
  key.shadow.camera.left = -1.15;
  key.shadow.camera.right = 1.15;
  key.shadow.camera.top = 1.15;
  key.shadow.camera.bottom = -1.15;
  key.shadow.camera.near = 2;
  key.shadow.camera.far = 8;
  key.shadow.bias = -0.0003;
  key.shadow.normalBias = 0.012;
  key.shadow.radius = 3;
  scene.add(key);
  const fill = new THREE.HemisphereLight(0xffffff, 0xd8d4cc, 0.15);
  scene.add(fill);

  // The floor's shadow. It stays put while the sphere turns above it.
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(3.4, 3.4),
    new THREE.MeshBasicMaterial({ map: contactShadowTexture(), transparent: true, depthWrite: false, toneMapped: false }),
  );
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = -1.2;
  floor.renderOrder = -1;
  scene.add(floor);
  const pool = new THREE.Mesh(
    new THREE.PlaneGeometry(4.6, 4.6),
    new THREE.MeshBasicMaterial({ map: lightPoolTexture(), transparent: true, depthWrite: false, toneMapped: false }),
  );
  pool.rotation.x = -Math.PI / 2;
  pool.position.y = -1.21;
  pool.renderOrder = -2;
  pool.visible = false;
  scene.add(pool);

  // Everything that turns with the sphere.
  const sphere = new THREE.Group();
  scene.add(sphere);

  const shell = new THREE.Mesh(new THREE.SphereGeometry(1.032, 128, 96), shellMaterial());
  shell.renderOrder = 2;
  shell.layers.set(1);
  sphere.add(shell);
  const seam = new THREE.Mesh(new THREE.TorusGeometry(1.032, 0.0065, 12, 256), seamMaterial());
  seam.rotation.x = Math.PI / 2;
  seam.layers.set(1);
  sphere.add(seam);

  // The ball's reflection of its surroundings: a small cube map rendered
  // from the ball's centre, the shell hidden from it.
  const reflection = new THREE.WebGLCubeRenderTarget(phone ? 96 : 160, {
    type: THREE.HalfFloatType,
    generateMipmaps: true,
    minFilter: THREE.LinearMipmapLinearFilter,
  });
  const cubeCamera = new THREE.CubeCamera(0.004, 6, reflection);
  scene.add(cubeCamera);
  const steel = steelMaterial();
  steel.envMap = reflection.texture;

  camera.layers.enable(1);
  camera.layers.enable(2);

  const orientation = new THREE.Quaternion();
  const target = new THREE.Quaternion();
  const previous = new THREE.Quaternion();
  const omega = new THREE.Vector3();
  const omegaBefore = new THREE.Vector3();
  const alpha = new THREE.Vector3();

  let build: Build | null = null;
  let ball: Ball | null = null;
  let radial = 0;
  let phase: "ready" | "playing" | "sinking" | "solved" = "ready";
  let started = 0;
  let sinkStart = 0;
  let sinkFrom = new THREE.Vector3();
  let hintShown = false;
  let hintSince = 0;
  let frame = 0;
  let raf = 0;
  let lastTime = 0;
  let disposed = false;
  let visible = true;
  let muted = false;
  let lockedSince = 0;
  let lockShown = false;

  const sound: Sound = createSound();

  const sphereOnScreen = () => {
    const rect = canvas.getBoundingClientRect();
    const centre = new THREE.Vector3(0, 0, 0).project(camera);
    const distance = camera.position.length();
    const fovY = THREE.MathUtils.degToRad(camera.fov);
    const r = (Math.tan(Math.asin(1.032 / distance)) / Math.tan(fovY / 2)) * (rect.height / 2);
    return {
      x: rect.left + ((centre.x + 1) / 2) * rect.width,
      y: rect.top + ((1 - centre.y) / 2) * rect.height,
      r,
    };
  };

  const controls: Controls = createControls({
    element: canvas,
    camera,
    target,
    sphere: sphereOnScreen,
    onGrab() {
      sound.wake();
      if (phase === "ready" && build) {
        phase = "playing";
        started = performance.now();
        events.onStart();
      }
    },
  });

  // iOS unlocks sound on the end of a touch or a click, not on its start.
  const wakeSound = () => sound.wake();
  window.addEventListener("pointerup", wakeSound);
  window.addEventListener("touchend", wakeSound);
  window.addEventListener("click", wakeSound);

  const resize = () => {
    const width = canvas.clientWidth || window.innerWidth;
    const height = canvas.clientHeight || window.innerHeight;
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    // Fit the sphere into the space between the controls, with air round
    // it: filling that space edge to edge made it loom.
    const room = Math.max(160, height - CLEAR_TOP - CLEAR_BOTTOM);
    const radius = Math.min(room * 0.42, (width - 64) / 2, 320);
    const fovY = THREE.MathUtils.degToRad(camera.fov);
    const spread = (radius / (height / 2)) * Math.tan(fovY / 2);
    const distance = 1.032 / Math.sin(Math.atan(spread));
    camera.position.set(0, Math.sin(CAMERA_TILT) * distance, Math.cos(CAMERA_TILT) * distance);
    camera.lookAt(0, 0, 0);
    towardCamera.copy(camera.position).normalize();
    // Then move the picture so its middle is the middle of that space.
    const middle = CLEAR_TOP + room / 2;
    camera.setViewOffset(width, height, 0, height / 2 - middle, width, height);
    camera.updateProjectionMatrix();
  };
  resize();
  const observer = new ResizeObserver(resize);
  observer.observe(canvas);

  const disposeBuild = () => {
    if (!build) return;
    for (const object of build.objects) {
      sphere.remove(object);
      if (object instanceof THREE.InstancedMesh) object.dispose();
      object.traverse((child) => {
        const mesh = child as THREE.Mesh;
        if (mesh.geometry) mesh.geometry.dispose();
        mesh.customDepthMaterial?.dispose();
        const material = mesh.material as THREE.Material | THREE.Material[] | undefined;
        if (Array.isArray(material)) material.forEach((m) => m !== steel && m.dispose());
        else if (material && material !== steel) material.dispose();
      });
    }
    for (const texture of build.textures) texture.dispose();
    build = null;
  };

  const vec = (v: V3) => new THREE.Vector3(v[0], v[1], v[2]);

  const load = (level: Level, seed: number) => {
    disposeBuild();
    const maze = generateMaze(level.n, seed);
    const course = buildCourse(maze);
    const d = dimensions(course);
    const color = new THREE.Color(level.color);
    const hole = vec(course.hole);
    const objects: THREE.Object3D[] = [];
    const add = (object: THREE.Object3D) => {
      objects.push(object);
      sphere.add(object);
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

    // The hole: a short tube into the core, closed at the bottom, and a
    // steel grommet round its rim so it reads as the goal from anywhere.
    const rimRadius = d.core * Math.sin(course.holeAngle);
    const rimHeight = d.core * Math.cos(course.holeAngle);
    const holeDepth = Math.min(0.32, d.core * 0.4);
    // Inside the hole the light has to get in past the rim, so it is dark.
    const inside = new THREE.MeshPhysicalMaterial({ color: color.clone().multiplyScalar(0.22), roughness: 0.6, envMapIntensity: 0.35, side: THREE.BackSide });
    const tube = new THREE.Mesh(new THREE.CylinderGeometry(rimRadius, rimRadius * 0.97, holeDepth, 48, 1, true), inside);
    tube.position.y = rimHeight - holeDepth / 2;
    const bottom = new THREE.Mesh(new THREE.CircleGeometry(rimRadius * 0.97, 48), new THREE.MeshPhysicalMaterial({ color: color.clone().multiplyScalar(0.12), roughness: 0.7, envMapIntensity: 0.2 }));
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

    // The goal seen through the core when it is round the back: a ring
    // across the mouth of the hole, drawn only where the core hides it.
    const holeGhost = new THREE.Mesh(new THREE.RingGeometry(rimRadius * 0.55, rimRadius * 1.05, 48), xrayMaterial("#ffffff", 0.3));
    holeGhost.rotation.x = -Math.PI / 2;
    holeGhost.position.y = rimHeight + 0.003;
    holeGhost.renderOrder = 5;
    holeGhost.layers.set(2);
    const holeGhostGroup = new THREE.Group();
    holeGhostGroup.add(holeGhost);
    holeGhostGroup.quaternion.copy(alongY(hole));
    add(holeGhostGroup);

    // Where the ball starts: a ring moulded into the core, a shade lighter.
    const start = vec(course.start);
    const startRing = new THREE.Mesh(
      new THREE.TorusGeometry(d.core * Math.sin(course.holeAngle * 0.95), d.ball * 0.07, 10, 64),
      new THREE.MeshPhysicalMaterial({ color: color.clone().lerp(new THREE.Color("#ffffff"), 0.6), roughness: 0.35, clearcoat: 0.4 }),
    );
    startRing.rotation.x = Math.PI / 2;
    startRing.position.y = d.core * Math.cos(course.holeAngle * 0.95);
    const startGroup = new THREE.Group();
    startGroup.add(startRing);
    startGroup.quaternion.copy(alongY(start));
    add(startGroup);

    const ballMesh = new THREE.Mesh(new THREE.SphereGeometry(d.ball, 64, 48), steel);
    ballMesh.castShadow = true;
    add(ballMesh);
    // A shade larger than the ball, so wherever the ball itself is in view
    // the ghost is in front of it and not drawn.
    const ghost = new THREE.Mesh(new THREE.SphereGeometry(d.ball * 1.12, 24, 16), xrayMaterial("#ffffff", 0.42));
    ghost.renderOrder = 6;
    ghost.layers.set(2);
    add(ghost);

    // Begin with the start facing the viewer, a little below the middle,
    // the ball held there until the sphere is first turned.
    const facing = new THREE.Vector3(0, Math.sin(CAMERA_TILT - 0.3), Math.cos(CAMERA_TILT - 0.3));
    const startOrientation = new THREE.Quaternion().setFromUnitVectors(start, facing);

    ghost.userData.opacity = 0.42;
    holeGhost.userData.opacity = 0.3;
    build = { level, course, d, objects, textures: [occlusion], ballMesh, ghost, holeGhost, holeDepth, start: startOrientation };
    sound.roll(0);
    controls.reset();
    ball = newBall(course);
    radial = d.shellInner - d.ball * (1 + 0.06);
    phase = "ready";
    hintShown = false;
    events.onHoleHint(false);
    orientation.copy(startOrientation);
    target.copy(startOrientation);
    omega.set(0, 0, 0);
    omegaBefore.set(0, 0, 0);
  };

  const restart = () => {
    if (!build) return;
    sound.roll(0);
    controls.reset();
    radial = build.d.shellInner - build.d.ball * 1.06;
    ball = newBall(build.course);
    phase = "ready";
    hintShown = false;
    events.onHoleHint(false);
    target.copy(build.start);
    orientation.copy(build.start);
    omega.set(0, 0, 0);
    omegaBefore.set(0, 0, 0);
    build.ballMesh.visible = true;
  };

  const gravityWorld = vec(DOWN).normalize().multiplyScalar(GRAVITY);
  const inverse = new THREE.Quaternion();
  const facingScratch = new THREE.Vector3();
  const holeScratch = new THREE.Vector3();
  const delta = new THREE.Quaternion();
  const temp = new THREE.Vector3();

  const tick = (time: number) => {
    raf = requestAnimationFrame(tick);
    if (!visible) {
      lastTime = time;
      return;
    }
    const dt = Math.min(1 / 30, Math.max(1 / 240, (time - (lastTime || time)) / 1000 || 1 / 60));
    lastTime = time;
    frame++;
    if (!build || !ball) return;

    controls.update(dt);
    previous.copy(orientation);
    orientation.slerp(target, 1 - Math.exp(-dt / FOLLOW));
    sphere.quaternion.copy(orientation);

    // How the sphere turned this frame, in its own frame.
    delta.copy(orientation).multiply(inverse.copy(previous).invert());
    if (delta.w < 0) delta.set(-delta.x, -delta.y, -delta.z, -delta.w);
    const angle = 2 * Math.acos(Math.min(1, delta.w));
    const s = Math.sqrt(Math.max(0, 1 - delta.w * delta.w));
    omegaBefore.copy(omega);
    if (s > 1e-8) omega.set(delta.x / s, delta.y / s, delta.z / s).multiplyScalar(angle / dt);
    else omega.set(0, 0, 0);
    inverse.copy(orientation).invert();
    omega.applyQuaternion(inverse);
    alpha.copy(omega).sub(omegaBefore).divideScalar(dt);

    const gravity = temp.copy(gravityWorld).applyQuaternion(inverse);
    const { course, d } = build;

    // Sound on, the game begun, and still no sound after a moment: say why.
    const locked = !muted && phase !== "ready" && sound.locked();
    if (!locked) lockedSince = 0;
    else if (!lockedSince) lockedSince = time;
    const showLock = locked && time - lockedSince > 1200;
    if (showLock !== lockShown) {
      lockShown = showLock;
      events.onSoundLocked(showLock);
    }

    if (phase === "ready") {
      const u = ball.u;
      build.ballMesh.position.set(u[0], u[1], u[2]).multiplyScalar(radial);
    } else if (phase === "playing") {
      const report = step(
        ball,
        course,
        {
          gravity: [gravity.x, gravity.y, gravity.z],
          omega: [omega.x, omega.y, omega.z],
          alpha: [alpha.x, alpha.y, alpha.z],
        },
        dt,
      );
      // On the core above the equator of gravity, against the shell below it.
      const onCore = THREE.MathUtils.smoothstep(report.onCore, -0.08, 0.08);
      const want = THREE.MathUtils.lerp(d.shellInner - d.ball * 1.06, d.core + d.ball * 1.02, onCore);
      radial += (want - radial) * (1 - Math.exp(-dt / 0.05));
      const u = ball.u;
      build.ballMesh.position.set(u[0], u[1], u[2]).multiplyScalar(radial);

      const speed = Math.hypot(ball.v[0], ball.v[1], ball.v[2]) * d.mid;
      sound.roll(rollLevel(speed));
      const knock = knockLevel(report.impact * d.mid);
      if (knock > 0) {
        sound.knock(knock);
        if (knock > 0.45 && phone && "vibrate" in navigator) navigator.vibrate?.(Math.round(6 + knock * 12));
      }

      const nearHole = Math.acos(Math.min(1, u[0] * course.hole[0] + u[1] * course.hole[1] + u[2] * course.hole[2])) < course.holeAngle * 1.1;
      const wantHint = nearHole && report.onCore <= DROP_PRESS;
      if (wantHint !== hintShown) {
        if (!wantHint || time - hintSince > 700) {
          hintShown = wantHint;
          events.onHoleHint(wantHint);
        }
      }
      if (!wantHint) hintSince = time;

      if (phase === "playing") events.onTick((performance.now() - started) / 1000);

      if (report.dropped) {
        phase = "sinking";
        sinkStart = time;
        sinkFrom = build.ballMesh.position.clone();
        sound.roll(0);
        sound.drop();
        if (phone && "vibrate" in navigator) navigator.vibrate?.([14, 40, 8]);
        if (hintShown) {
          hintShown = false;
          events.onHoleHint(false);
        }
        events.onTick((performance.now() - started) / 1000);
      }
    } else if (phase === "sinking") {
      const t = Math.min(1, (time - sinkStart) / 520);
      const hole = new THREE.Vector3(...course.hole);
      const rest = hole.clone().multiplyScalar(d.core * Math.cos(course.holeAngle) - build.holeDepth + d.ball * 1.02);
      // It slides to the middle as it falls, and falls faster as it goes.
      const eased = t * t;
      build.ballMesh.position.copy(sinkFrom).lerp(rest, eased);
      if (t >= 1) {
        phase = "solved";
        events.onSolved();
      }
    }

    // The see-through marks only for what is round the back of the core:
    // in front, walls may hide the ball for a moment, and that is the maze.
    build.ghost.position.copy(build.ballMesh.position);
    const facing = (local: THREE.Vector3, mesh: THREE.Object3D) => {
      facingScratch.copy(local).applyQuaternion(orientation).normalize();
      const away = THREE.MathUtils.smoothstep(-facingScratch.dot(towardCamera), -0.1, 0.15);
      (mesh as THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>).material.opacity = away * mesh.userData.opacity;
      mesh.visible = away > 0.01;
    };
    facing(build.ballMesh.position, build.ghost);
    if (phase === "sinking" || phase === "solved") build.ghost.visible = false;
    facing(holeScratch.set(...course.hole), build.holeGhost);

    // The ball's reflection, lit by last frame's shadows (it is drawn with
    // the ball hidden, and the ball must shade the maze), then the frame
    // with this frame's. Not before a first frame has made a shadow map to
    // read: until then the shaders would sample a texture that is not one.
    const reflectEvery = phone ? 2 : 1;
    if (frame > 2 && frame % reflectEvery === 0) {
      build.ballMesh.visible = false;
      // The ball reflects the lit studio in either theme: in the black one a
      // mirror sees almost nothing, and the ball read as a black marble.
      const background = scene.background;
      scene.background = studios.light.texture;
      sphere.updateMatrixWorld();
      cubeCamera.position.copy(build.ballMesh.position).applyMatrix4(sphere.matrixWorld);
      cubeCamera.update(renderer, scene);
      scene.background = background;
      build.ballMesh.visible = true;
    }
    renderer.shadowMap.needsUpdate = true;
    renderer.render(scene, camera);
  };
  raf = requestAnimationFrame(tick);

  // Away from the tab the game stops: no rumble playing to nobody, and the
  // time away is not added to the run.
  let hiddenAt = 0;
  const onVisibility = () => {
    visible = document.visibilityState === "visible";
    if (!visible) {
      hiddenAt = performance.now();
      sound.roll(0);
    } else if (hiddenAt) {
      started += performance.now() - hiddenAt;
      hiddenAt = 0;
    }
  };
  document.addEventListener("visibilitychange", onVisibility);

  const setTheme = (theme: Theme) => {
    const dark = theme === "dark";
    environment = studios[theme].texture;
    scene.environment = environment;
    pool.visible = dark;
    (floor.material as THREE.MeshBasicMaterial).opacity = dark ? 0.85 : 1;
    fill.intensity = dark ? 0.3 : 0.15;
  };

  return {
    load,
    setTheme,
    restart,
    setMuted(value) {
      muted = value;
      sound.setMuted(value);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      cancelAnimationFrame(raf);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pointerup", wakeSound);
      window.removeEventListener("touchend", wakeSound);
      window.removeEventListener("click", wakeSound);
      observer.disconnect();
      controls.dispose();
      sound.dispose();
      disposeBuild();
      scene.traverse((child) => {
        const mesh = child as THREE.Mesh;
        mesh.geometry?.dispose();
        const material = mesh.material as THREE.MeshBasicMaterial | THREE.MeshBasicMaterial[] | undefined;
        for (const m of Array.isArray(material) ? material : material ? [material] : []) {
          m.map?.dispose();
          m.dispose();
        }
      });
      steel.dispose();
      reflection.dispose();
      studios.light.dispose();
      studios.dark.dispose();
      renderer.dispose();
    },
  };
}
