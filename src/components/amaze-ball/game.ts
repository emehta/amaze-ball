import * as THREE from "three";
import type { V3 } from "@/components/amaze-ball/vec";
import type { Level } from "@/components/amaze-ball/levels";
import type { Ball } from "@/components/amaze-ball/physics";
import type { Controls } from "@/components/amaze-ball/controls";
import type { Sound } from "@/components/amaze-ball/sound";
import type { Theme } from "@/components/amaze-ball/theme";
import type { SphereParts } from "@/components/amaze-ball/sphere";
import type { Stopwatch } from "@/components/amaze-ball/stopwatch";
import { DROP_PRESS, newBall, step } from "@/components/amaze-ball/physics";
import { DOWN, GRAVITY } from "@/components/amaze-ball/levels";
import { contactShadowTexture, lightPoolTexture, mirrorMaterial } from "@/components/amaze-ball/meshes";
import { buildShell, buildSphere } from "@/components/amaze-ball/sphere";
import { createControls } from "@/components/amaze-ball/controls";
import { createSound } from "@/components/amaze-ball/sound";
import { studioEnvironment } from "@/components/amaze-ball/studio";
import { knockLevel, rollLevel } from "@/components/amaze-ball/sound-cues";
import { elapsed, paused, resumed, started, STOPPED } from "@/components/amaze-ball/stopwatch";

/**
 * The scene and its loop: the sphere, the ball, the light, and the hand
 * turning it.
 *
 * Lit like a product photograph, by a studio reflected in everything and
 * one key light from above casting real shadows, so the walls shade the
 * core and the ball shades the maze under it. The steel ball reflects the
 * actual maze around it, rendered from where it sits.
 *
 * The loop is the usual one for a game with physics ("fix your timestep"):
 * the simulation advances in fixed steps of 1/120 s, as many as the time
 * since the last frame holds, and each frame draws the state between the
 * last two steps, so the ball moves the same way on a 60, 120 or 144 Hz
 * screen and never judders. A frame in which nothing on screen moved is not
 * drawn at all: a paused game, a ball at rest or a solved maze costs almost
 * nothing, which on a phone is battery.
 */
export type GameEvents = {
  /** The first time the sphere is turned on this maze: the clock starts. */
  onStart(): void;
  /** The game paused itself, because the page was hidden mid-run. */
  onPaused(): void;
  /** The ball has fallen in and settled. */
  onSolved(seconds: number): void;
  /** Whether the ball sits over the hole with the hole facing down. */
  onHoleHint(show: boolean): void;
  /**
   * Whether the sound is on but still silent, because the sphere has only
   * been scrolled or twisted, and a browser starts sound only on a click,
   * a tap or a key.
   */
  onSoundLocked(locked: boolean): void;
  /** The clock, whenever the tenth of a second it shows changes. */
  onTick(seconds: number): void;
};

export type Game = {
  load(level: Level, seed: number): void;
  setTheme(theme: Theme): void;
  /** Stop the clock and freeze the sphere, mid-run. */
  pause(): void;
  resume(): void;
  /** The ball back at the start and the clock at nothing. */
  restart(): void;
  setMuted(muted: boolean): void;
  dispose(): void;
};

type Phase = "ready" | "playing" | "paused" | "sinking" | "solved";

/** One step of the simulation, in seconds. */
const STEP = 1 / 120;
/** The longest gap between frames that is caught up; a longer stall is dropped. */
const MAX_FRAME = 0.1;
/** How quickly the sphere follows the hand: a time constant, in seconds. */
const FOLLOW = 0.045;
/** The furthest the hand may lead the sphere, in radians: well short of half a turn. */
const MAX_LEAD = 2;
/** How long the ball takes to fall into the hole, in seconds. */
const SINK_SECONDS = 0.52;
/** How long the ball must sit over a hole turned the wrong way before it is pointed out. */
const HINT_DELAY = 0.7;
/** How long sound may wait on a click or tap before that is pointed out, in ms. */
const LOCK_DELAY = 1200;
const CAMERA_TILT = THREE.MathUtils.degToRad(12);
/**
 * Room kept clear of the sphere for the title and clock above it and the
 * level picker and buttons below, in CSS pixels.
 */
const CLEAR_TOP = 72;
const CLEAR_BOTTOM = 166;

const vec = (v: V3) => new THREE.Vector3(v[0], v[1], v[2]);

export function createGame(canvas: HTMLCanvasElement, events: GameEvents): Game {
  const phone = window.matchMedia("(pointer: coarse)").matches;
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: "high-performance" });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.setClearColor(0x000000, 0);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.shadowMap.autoUpdate = false;

  const scene = new THREE.Scene();
  // One generator for every studio, and the dark one made only when first
  // shown: each is a 6 MB target, and each generator compiles its shaders.
  const generator = new THREE.PMREMGenerator(renderer);
  let studios: Partial<Record<Theme, THREE.WebGLRenderTarget>> = {};
  const studio = (which: Theme) => (studios[which] ??= studioEnvironment(renderer, which === "dark", generator));
  let theme: Theme = "light";
  scene.environment = studio("light").texture;
  scene.environmentIntensity = 0.85;

  const camera = new THREE.PerspectiveCamera(28, 1, 0.1, 50);
  camera.layers.enable(1);
  camera.layers.enable(2);
  const towardCamera = new THREE.Vector3();

  const key = new THREE.DirectionalLight(0xffffff, 1.9);
  key.position.set(-1.6, 4.2, 2.4);
  key.castShadow = true;
  key.shadow.mapSize.setScalar(phone ? 1024 : 2048);
  key.shadow.camera.left = -1.15;
  key.shadow.camera.right = 1.15;
  key.shadow.camera.top = 1.15;
  key.shadow.camera.bottom = -1.15;
  key.shadow.camera.near = 2;
  key.shadow.camera.far = 8;
  key.shadow.bias = -0.0003;
  key.shadow.normalBias = 0.012;
  scene.add(key);
  const fill = new THREE.HemisphereLight(0xffffff, 0xd8d4cc, 0.15);
  scene.add(fill);

  // Under the sphere, which stays put while the sphere turns above it: a
  // shadow on the light backdrop, a pool of light on the dark one.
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
  sphere.add(buildShell());
  scene.add(sphere);

  // The ball's reflection of its surroundings: a small cube map rendered
  // from the ball's centre, the shell hidden from it.
  const reflection = new THREE.WebGLCubeRenderTarget(phone ? 96 : 160, {
    type: THREE.HalfFloatType,
    generateMipmaps: true,
    minFilter: THREE.LinearMipmapLinearFilter,
  });
  const cubeCamera = new THREE.CubeCamera(0.004, 6, reflection);
  scene.add(cubeCamera);
  const steel = mirrorMaterial(reflection.texture);

  // The state of the run.
  let parts: SphereParts | null = null;
  let ball: Ball | null = null;
  const startTurn = new THREE.Quaternion();
  let phase: Phase = "ready";
  let watch: Stopwatch = STOPPED;
  let radial = 0;
  let sinkT = 0;
  const sinkFrom = new THREE.Vector3();
  const sinkTo = new THREE.Vector3();

  // The sphere: where the hand has put it, where it is, and where it was a
  // step ago, and how it is turning, in its own frame.
  const target = new THREE.Quaternion();
  const orientation = new THREE.Quaternion();
  const before = new THREE.Quaternion();
  const omega = new THREE.Vector3();
  const omegaBefore = new THREE.Vector3();
  const alpha = new THREE.Vector3();
  // The ball, in the sphere's frame, now and a step ago.
  const ballAt = new THREE.Vector3();
  const ballBefore = new THREE.Vector3();

  // The loop.
  let accumulator = 0;
  let simTime = 0;
  let lastFrame = 0;
  let raf = 0;
  let visible = document.visibilityState === "visible";
  let contextLost = false;
  let needsRender = true;
  let rendered = 0;
  const shownTurn = new THREE.Quaternion();
  const shownBall = new THREE.Vector3();

  // What the frame tells the page and the speakers.
  let muted = false;
  let hintShown = false;
  let hintSince = 0;
  let lockedSince = 0;
  let lockShown = false;
  let shownTenth = -1;
  let frameKnock = 0;
  let frameSpeed = 0;

  const sound: Sound = createSound();

  const sphereOnScreen = () => {
    const rect = canvas.getBoundingClientRect();
    const centre = scratchCentre.set(0, 0, 0).project(camera);
    const distance = camera.position.length();
    const fovY = THREE.MathUtils.degToRad(camera.fov);
    const r = (Math.tan(Math.asin(1.032 / distance)) / Math.tan(fovY / 2)) * (rect.height / 2);
    return {
      x: rect.left + ((centre.x + 1) / 2) * rect.width,
      y: rect.top + ((1 - centre.y) / 2) * rect.height,
      r,
    };
  };
  const scratchCentre = new THREE.Vector3();

  const begin = () => {
    phase = "playing";
    watch = started(performance.now());
    shownTenth = -1;
    events.onStart();
  };

  const controls: Controls = createControls({
    element: canvas,
    camera,
    target,
    sphere: sphereOnScreen,
    onGrab(activates) {
      // A scroll or a trackpad twist is not a gesture a browser starts sound
      // on; waking on one only makes a context that waits, suspended.
      if (activates) sound.wake();
      if (phase === "ready" && parts) begin();
    },
  });

  // iOS starts sound at the end of a touch or on a click, not at its start.
  const wakeSound = () => sound.wake();
  window.addEventListener("pointerup", wakeSound);
  window.addEventListener("touchend", wakeSound);
  window.addEventListener("click", wakeSound);

  const resize = () => {
    const width = canvas.clientWidth || window.innerWidth;
    const height = canvas.clientHeight || window.innerHeight;
    // The ratio changes when the window moves to another screen.
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    // Fit the sphere into the space between the controls, with air round it.
    const room = Math.max(160, height - CLEAR_TOP - CLEAR_BOTTOM);
    const radius = Math.min(room * 0.42, (width - 64) / 2, 320);
    const fovY = THREE.MathUtils.degToRad(camera.fov);
    const spread = (radius / (height / 2)) * Math.tan(fovY / 2);
    const distance = 1.032 / Math.sin(Math.atan(spread));
    camera.position.set(0, Math.sin(CAMERA_TILT) * distance, Math.cos(CAMERA_TILT) * distance);
    camera.lookAt(0, 0, 0);
    towardCamera.copy(camera.position).normalize();
    // Then move the picture so its middle is the middle of that space.
    camera.setViewOffset(width, height, 0, height / 2 - (CLEAR_TOP + room / 2), width, height);
    camera.updateProjectionMatrix();
    // Resizing clears the canvas: draw again now, not a frame later, or
    // every step of a resize flashes empty.
    if (parts && !contextLost) draw();
    else needsRender = true;
  };
  const observer = new ResizeObserver(() => resize());

  const setHint = (show: boolean) => {
    if (show === hintShown) return;
    hintShown = show;
    events.onHoleHint(show);
  };

  /** Everything back to the moment before the first touch, on the maze already built. */
  const toStart = () => {
    if (!parts) return;
    ball = newBall(parts.course);
    radial = parts.d.shellInner - parts.d.ball * 1.06;
    ballAt.set(ball.u[0], ball.u[1], ball.u[2]).multiplyScalar(radial);
    ballBefore.copy(ballAt);
    parts.ballMesh.visible = true;
    target.copy(startTurn);
    orientation.copy(startTurn);
    before.copy(startTurn);
    omega.set(0, 0, 0);
    omegaBefore.set(0, 0, 0);
    accumulator = 0;
    phase = "ready";
    watch = STOPPED;
    shownTenth = -1;
    sound.roll(0);
    controls.reset();
    controls.setEnabled(true);
    setHint(false);
    needsRender = true;
  };

  const load = (level: Level, seed: number) => {
    if (parts) {
      sphere.remove(parts.group);
      parts.dispose();
    }
    parts = buildSphere(level, seed, steel);
    sphere.add(parts.group);
    // Begin with the start facing the viewer, a little below the middle, the
    // ball held there until the sphere is first turned.
    const facing = new THREE.Vector3(0, Math.sin(CAMERA_TILT - 0.3), Math.cos(CAMERA_TILT - 0.3));
    startTurn.setFromUnitVectors(vec(parts.course.start), facing);
    toStart();
  };

  const gravityWorld = vec(DOWN).normalize().multiplyScalar(GRAVITY);
  const inverse = new THREE.Quaternion();
  const delta = new THREE.Quaternion();
  const gravity = new THREE.Vector3();
  const lead = new THREE.Quaternion();

  /** Advance everything by one fixed step. */
  const simulate = (h: number) => {
    if (!parts || !ball) return;
    const { course, d } = parts;
    before.copy(orientation);
    ballBefore.copy(ballAt);

    orientation.slerp(target, 1 - Math.exp(-h / FOLLOW));

    // How the sphere turned this step, in its own frame.
    delta.copy(orientation).multiply(inverse.copy(before).invert());
    if (delta.w < 0) delta.set(-delta.x, -delta.y, -delta.z, -delta.w);
    const s = Math.sqrt(Math.max(0, 1 - delta.w * delta.w));
    omegaBefore.copy(omega);
    if (s > 1e-9) omega.set(delta.x / s, delta.y / s, delta.z / s).multiplyScalar((2 * Math.acos(Math.min(1, delta.w))) / h);
    else omega.set(0, 0, 0);
    inverse.copy(orientation).invert();
    omega.applyQuaternion(inverse);
    alpha.copy(omega).sub(omegaBefore).divideScalar(h);

    if (phase === "playing") {
      gravity.copy(gravityWorld).applyQuaternion(inverse);
      const report = step(
        ball,
        course,
        {
          gravity: [gravity.x, gravity.y, gravity.z],
          omega: [omega.x, omega.y, omega.z],
          alpha: [alpha.x, alpha.y, alpha.z],
        },
        h,
      );
      // On the core above the equator of gravity, against the shell below it.
      const onCore = THREE.MathUtils.smoothstep(report.onCore, -0.08, 0.08);
      const want = THREE.MathUtils.lerp(d.shellInner - d.ball * 1.06, d.core + d.ball * 1.02, onCore);
      radial += (want - radial) * (1 - Math.exp(-h / 0.05));
      const u = ball.u;
      ballAt.set(u[0], u[1], u[2]).multiplyScalar(radial);

      frameSpeed = Math.hypot(ball.v[0], ball.v[1], ball.v[2]) * d.mid;
      frameKnock = Math.max(frameKnock, knockLevel(report.impact * d.mid));

      // Over the hole with the hole facing down: say so, after a moment.
      const cos = u[0] * course.hole[0] + u[1] * course.hole[1] + u[2] * course.hole[2];
      const wantHint = Math.acos(Math.min(1, cos)) < course.holeAngle * 1.1 && report.onCore <= DROP_PRESS;
      if (!wantHint) {
        hintSince = simTime;
        setHint(false);
      } else if (simTime - hintSince > HINT_DELAY) {
        setHint(true);
      }

      if (report.dropped) {
        phase = "sinking";
        sinkT = 0;
        sinkFrom.copy(ballAt);
        sinkTo.set(course.hole[0], course.hole[1], course.hole[2]).multiplyScalar(d.core * Math.cos(course.holeAngle) - parts.holeDepth + d.ball * 1.02);
        watch = paused(watch, performance.now());
        sound.roll(0);
        sound.drop();
        if (phone) navigator.vibrate?.([14, 40, 8]);
        setHint(false);
        events.onTick(elapsed(watch, performance.now()));
      }
    } else if (phase === "sinking") {
      // It slides to the middle as it falls, and falls faster as it goes.
      sinkT = Math.min(1, sinkT + h / SINK_SECONDS);
      ballAt.lerpVectors(sinkFrom, sinkTo, sinkT * sinkT);
      if (sinkT >= 1) {
        phase = "solved";
        controls.setEnabled(false);
        events.onSolved(elapsed(watch, performance.now()));
      }
    }
    simTime += h;
  };

  const facingScratch = new THREE.Vector3();
  /**
   * The see-through marks, only for what is round the back of the core: in
   * front, walls may hide the ball for a moment, and that is the maze.
   */
  const showIfBehind = (local: THREE.Vector3, mesh: THREE.Mesh) => {
    facingScratch.copy(local).applyQuaternion(sphere.quaternion).normalize();
    const away = THREE.MathUtils.smoothstep(-facingScratch.dot(towardCamera), -0.1, 0.15);
    (mesh.material as THREE.MeshBasicMaterial).opacity = away * mesh.userData.opacity;
    mesh.visible = away > 0.01;
  };
  const holeScratch = new THREE.Vector3();

  const draw = () => {
    if (!parts) return;
    parts.ghost.position.copy(parts.ballMesh.position);
    showIfBehind(parts.ballMesh.position, parts.ghost);
    if (phase === "sinking" || phase === "solved") parts.ghost.visible = false;
    const hole = parts.course.hole;
    showIfBehind(holeScratch.set(hole[0], hole[1], hole[2]), parts.holeGhost);

    // The ball's reflection is rendered with the ball hidden, from the last
    // shadows (the ball must shade the maze in the main frame, so it cannot
    // be in the map yet). The very first draw makes a shadow map first, or
    // the reflection would read a texture that is not there yet; after that,
    // on a phone, the reflection keeps up every other drawn frame.
    rendered++;
    if (rendered === 1) {
      renderer.shadowMap.needsUpdate = true;
      renderer.render(scene, camera);
    }
    if (rendered === 1 || !phone || rendered % 2 === 0) {
      parts.ballMesh.visible = false;
      // The ball reflects the lit studio in either theme: in the black one a
      // mirror sees almost nothing, and the ball read as a black marble.
      const background = scene.background;
      scene.background = studio("light").texture;
      sphere.updateMatrixWorld();
      cubeCamera.position.copy(parts.ballMesh.position).applyMatrix4(sphere.matrixWorld);
      cubeCamera.update(renderer, scene);
      scene.background = background;
      parts.ballMesh.visible = true;
    }
    renderer.shadowMap.needsUpdate = true;
    renderer.render(scene, camera);
  };

  const frame = (time: number) => {
    raf = requestAnimationFrame(frame);
    const dt = Math.min(MAX_FRAME, Math.max(0, (time - (lastFrame || time)) / 1000));
    lastFrame = time;
    if (!visible || contextLost || !parts || !ball) return;

    frameKnock = 0;
    if (phase !== "paused") {
      controls.update(dt);
      // The sphere eases toward the hand by the shortest way round, so it
      // must never be asked to be more than half a turn ahead.
      if (orientation.angleTo(target) > MAX_LEAD) target.copy(lead.copy(orientation).rotateTowards(target, MAX_LEAD));
      accumulator += dt;
      while (accumulator >= STEP) {
        simulate(STEP);
        accumulator -= STEP;
      }
    }

    // The frame's sounds, once each, however many steps it held.
    if (phase === "playing") {
      sound.roll(rollLevel(frameSpeed));
      if (frameKnock > 0) {
        sound.knock(frameKnock);
        if (frameKnock > 0.45 && phone) navigator.vibrate?.(Math.round(6 + frameKnock * 12));
      }
      // The clock, when the tenth it shows changes.
      const seconds = elapsed(watch, performance.now());
      const tenth = Math.floor(seconds * 10);
      if (tenth !== shownTenth) {
        shownTenth = tenth;
        events.onTick(seconds);
      }
    }

    // Sound on, the game begun, and still no sound after a moment: say why.
    const locked = !muted && phase !== "ready" && sound.locked();
    if (!locked) lockedSince = 0;
    else if (!lockedSince) lockedSince = time;
    const showLock = locked && time - lockedSince > LOCK_DELAY;
    if (showLock !== lockShown) {
      lockShown = showLock;
      events.onSoundLocked(showLock);
    }

    // What is drawn is between the last two steps, by the time left over.
    const between = accumulator / STEP;
    sphere.quaternion.copy(before).slerp(orientation, between);
    parts.ballMesh.position.lerpVectors(ballBefore, ballAt, between);

    // Nothing moved: nothing to draw.
    if (!needsRender && sphere.quaternion.angleTo(shownTurn) < 1e-6 && parts.ballMesh.position.distanceToSquared(shownBall) < 1e-12) return;
    needsRender = false;
    shownTurn.copy(sphere.quaternion);
    shownBall.copy(parts.ballMesh.position);
    draw();
  };
  resize();
  observer.observe(canvas);
  raf = requestAnimationFrame(frame);

  const pause = () => {
    if (phase !== "playing") return;
    phase = "paused";
    watch = paused(watch, performance.now());
    controls.setEnabled(false);
    sound.roll(0);
    setHint(false);
  };

  const resume = () => {
    if (phase !== "paused") return;
    phase = "playing";
    watch = resumed(watch, performance.now());
    controls.setEnabled(true);
  };

  // Away from the tab mid-run, the game pauses itself: no rumble playing to
  // nobody, and the time away is not part of the run.
  const onVisibility = () => {
    visible = document.visibilityState === "visible";
    if (!visible && phase === "playing") {
      pause();
      events.onPaused();
    }
    if (!visible) sound.roll(0);
    needsRender = true;
  };
  document.addEventListener("visibilitychange", onVisibility);

  // A phone may take the GPU back (low memory, a long time in the
  // background). three.js rebuilds what it holds a copy of; the rendered
  // studio lighting it cannot, so that is rendered again.
  const onContextLost = (event: Event) => {
    event.preventDefault();
    contextLost = true;
  };
  const onContextRestored = () => {
    for (const target of Object.values(studios)) target?.dispose();
    studios = {};
    scene.environment = studio(theme).texture;
    contextLost = false;
    rendered = 0;
    needsRender = true;
  };
  canvas.addEventListener("webglcontextlost", onContextLost);
  canvas.addEventListener("webglcontextrestored", onContextRestored);

  return {
    load,
    pause,
    resume,
    restart: toStart,
    setTheme(value) {
      theme = value;
      const dark = value === "dark";
      scene.environment = studio(value).texture;
      pool.visible = dark;
      (floor.material as THREE.MeshBasicMaterial).opacity = dark ? 0.85 : 1;
      fill.intensity = dark ? 0.3 : 0.15;
      needsRender = true;
    },
    setMuted(value) {
      muted = value;
      sound.setMuted(value);
    },
    dispose() {
      cancelAnimationFrame(raf);
      document.removeEventListener("visibilitychange", onVisibility);
      canvas.removeEventListener("webglcontextlost", onContextLost);
      canvas.removeEventListener("webglcontextrestored", onContextRestored);
      window.removeEventListener("pointerup", wakeSound);
      window.removeEventListener("touchend", wakeSound);
      window.removeEventListener("click", wakeSound);
      observer.disconnect();
      controls.dispose();
      sound.dispose();
      if (parts) {
        sphere.remove(parts.group);
        parts.dispose();
        parts = null;
      }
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
      for (const target of Object.values(studios)) target?.dispose();
      generator.dispose();
      renderer.dispose();
    },
  };
}
