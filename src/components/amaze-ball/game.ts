import * as THREE from "three";
import type { Level } from "@/components/amaze-ball/levels";
import type { Maze } from "@/components/amaze-ball/maze";
import type { Ball, Radii } from "@/components/amaze-ball/physics";
import type { Controls } from "@/components/amaze-ball/controls";
import type { Sound } from "@/components/amaze-ball/sound";
import type { Theme } from "@/components/amaze-ball/theme";
import type { SphereParts } from "@/components/amaze-ball/sphere";
import type { Stopwatch } from "@/components/amaze-ball/stopwatch";
import { DROP_PRESS, holeFloor, newBall, radii, restingRadius, step } from "@/components/amaze-ball/physics";
import { DOWN, GRAVITY } from "@/components/amaze-ball/levels";
import { toVector3 } from "@/components/amaze-ball/meshes";
import { buildSphere } from "@/components/amaze-ball/sphere";
import { createStage } from "@/components/amaze-ball/stage";
import { turnToStart } from "@/components/amaze-ball/start";
import { createControls } from "@/components/amaze-ball/controls";
import { createSound } from "@/components/amaze-ball/sound";
import { createMazeSource } from "@/components/amaze-ball/maze-source";
import { knockLevel, rollLevel } from "@/components/amaze-ball/sound-cues";
import { elapsed, paused, resumed, started, STOPPED } from "@/components/amaze-ball/stopwatch";

/**
 * A run of the game: the maze on the stage (stage.ts), the hand turning it,
 * the steel ball rolling in it, the clock, the sounds, and what the page is
 * told.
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
  /** The game paused itself: the page was hidden, or the GPU taken, mid-run. */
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
  /** Something the game cannot recover from by itself, said for the player. */
  onError(message: string): void;
};

export type Game = {
  /**
   * Show a level's maze. It is made in a worker first, so the last maze
   * stays on screen, untouchable, for the moment that takes.
   */
  load(level: Level, seed: number): void;
  /** Make a maze ahead of time, so loading it later is instant. */
  prefetch(level: Level, seed: number): void;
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
/** How quickly the ball moves between resting on the shell and on the core. */
const SETTLE = 0.05;
/** How long the ball takes to fall into the hole, in seconds. */
const SINK_SECONDS = 0.52;
/** How long the ball must sit over a hole turned the wrong way before it is pointed out. */
const HINT_DELAY = 0.7;
/** How long sound may wait on a click or tap before that is pointed out, in ms. */
const LOCK_DELAY = 1200;
/** How long the GPU may stay taken before the player is told to reload, in ms. */
const RESTORE_WAIT = 4000;
/**
 * A game on `canvas`, which fills the page, its sphere fitted into `room`,
 * the box the page leaves it between its controls.
 */
export function createGame(canvas: HTMLCanvasElement, room: HTMLElement, events: GameEvents): Game {
  const stage = createStage(canvas, room);
  const { sphere, phone } = stage;
  const mazes = createMazeSource();
  const sound: Sound = createSound();

  // The run.
  let parts: SphereParts | null = null;
  let r: Radii | null = null;
  let ball: Ball | null = null;
  const startTurn = new THREE.Quaternion();
  let phase: Phase = "ready";
  let watch: Stopwatch = STOPPED;
  let radial = 0;
  let sinkT = 0;
  const sinkFrom = new THREE.Vector3();
  const sinkTo = new THREE.Vector3();

  // The sphere: where the hand has put it, where it is, where it was a step
  // ago, and how it is turning, in its own frame.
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
  let compiled = false;
  let disposed = false;
  let needsRender = true;
  const shownTurn = new THREE.Quaternion();
  const shownBall = new THREE.Vector3();

  // What the frames tell the page and the speakers.
  let muted = false;
  let hintShown = false;
  let hintSince = 0;
  let lockedSince = 0;
  let lockShown = false;
  let shownTenth = -1;
  let frameKnock = 0;
  let frameSpeed = 0;

  const begin = () => {
    phase = "playing";
    watch = started(performance.now());
    shownTenth = -1;
    events.onStart();
  };

  const controls: Controls = createControls({
    element: canvas,
    camera: stage.camera,
    target,
    sphere: stage.onScreen,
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

  const setHint = (show: boolean) => {
    if (show === hintShown) return;
    hintShown = show;
    events.onHoleHint(show);
  };

  const draw = () => {
    if (!parts) return;
    stage.draw(parts, phase === "sinking" || phase === "solved");
  };

  const resize = () => {
    stage.fit();
    // Resizing clears the canvas: draw again now, not a frame later, or
    // every step of a resize flashes empty.
    if (parts && compiled && !contextLost) draw();
    else needsRender = true;
  };
  const observer = new ResizeObserver(resize);

  /** Everything back to the moment before the first touch, on the maze already built. */
  const toStart = () => {
    if (!parts || !r) return;
    ball = newBall(parts.course);
    radial = restingRadius(r, "shell");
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

  /** Put a maze in the sphere in place of the last, and reset the run. */
  const swapIn = (level: Level, maze: Maze, occlusion: Uint8Array) => {
    if (parts) {
      sphere.remove(parts.group);
      parts.dispose();
    }
    parts = buildSphere(level, maze, stage.materials, { occlusion });
    r = radii(parts.course);
    sphere.add(parts.group);
    turnToStart(maze, startTurn);
    toStart();
    if (!compiled) {
      // The first maze: compile every shader at once before the first frame
      // asks for them one by one.
      stage
        .compile()
        .catch(() => {})
        .finally(() => {
          compiled = true;
          needsRender = true;
        });
    }
  };

  let loading = 0;
  const load = (level: Level, seed: number) => {
    const ticket = ++loading;
    // The run on the maze being replaced ends now, not when the new maze
    // arrives: its clock must not tick on over the new maze's 0:00.0, nor
    // its ball drop in and count as a time on the new maze. The old maze
    // stays on screen, still and untouchable, for the moment that takes.
    if (parts) {
      phase = "ready";
      watch = STOPPED;
      controls.setEnabled(false);
      sound.roll(0);
      setHint(false);
    }
    mazes
      .get(level, seed)
      .then(({ maze, shading }) => {
        // A later load, or the game gone, wins.
        if (ticket !== loading || disposed) return;
        swapIn(level, maze, shading);
      })
      .catch(() => {
        if (ticket === loading && !disposed) events.onError("This maze could not be built. Reload the page to try again.");
      });
  };

  const gravityWorld = toVector3(DOWN).normalize().multiplyScalar(GRAVITY);
  const inverse = new THREE.Quaternion();
  const delta = new THREE.Quaternion();
  const gravity = new THREE.Vector3();
  const lead = new THREE.Quaternion();

  /** Advance everything by one fixed step. */
  const simulate = (h: number) => {
    if (!parts || !ball || !r) return;
    const { course } = parts;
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
      const want = THREE.MathUtils.lerp(restingRadius(r, "shell"), restingRadius(r, "core"), onCore);
      radial += (want - radial) * (1 - Math.exp(-h / SETTLE));
      const u = ball.u;
      ballAt.set(u[0], u[1], u[2]).multiplyScalar(radial);

      frameSpeed = Math.hypot(ball.v[0], ball.v[1], ball.v[2]) * r.mid;
      frameKnock = Math.max(frameKnock, knockLevel(report.impact * r.mid));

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
        sinkTo.copy(toVector3(course.hole)).multiplyScalar(holeFloor(r, course));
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

  const frame = (time: number) => {
    raf = requestAnimationFrame(frame);
    const dt = Math.min(MAX_FRAME, Math.max(0, (time - (lastFrame || time)) / 1000));
    lastFrame = time;
    if (!visible || contextLost || !compiled || !parts || !ball) return;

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

  /** Mid-run, the game pauses itself when it must, and says so. */
  const pauseForThePage = () => {
    if (phase !== "playing") return;
    pause();
    events.onPaused();
  };

  // Away from the tab mid-run: no rumble playing to nobody, and the time
  // away is not part of the run.
  const onVisibility = () => {
    visible = document.visibilityState === "visible";
    if (!visible) {
      pauseForThePage();
      sound.roll(0);
    }
    needsRender = true;
  };

  // A phone may take the GPU back (low memory, a long time in the
  // background). three.js rebuilds what it holds a copy of; the stage
  // renders again what it cannot. If it never comes back, say so.
  let restoreTimer = 0;
  const onContextLost = (event: Event) => {
    event.preventDefault();
    contextLost = true;
    pauseForThePage();
    restoreTimer = window.setTimeout(() => {
      if (contextLost) events.onError("The browser took the graphics away from this page. Reload it to play on.");
    }, RESTORE_WAIT);
  };
  const onContextRestored = () => {
    window.clearTimeout(restoreTimer);
    stage.restore();
    contextLost = false;
    needsRender = true;
  };

  document.addEventListener("visibilitychange", onVisibility);
  canvas.addEventListener("webglcontextlost", onContextLost);
  canvas.addEventListener("webglcontextrestored", onContextRestored);
  stage.fit();
  // The room can change without the page doing so: a stylesheet's layout
  // for a phone turned sideways, say.
  observer.observe(canvas);
  observer.observe(room);
  raf = requestAnimationFrame(frame);

  return {
    load,
    prefetch(level, seed) {
      // A maze that fails here fails again, and says so, when it is loaded.
      mazes.get(level, seed).catch(() => {});
    },
    pause,
    resume,
    restart: toStart,
    setTheme(value) {
      stage.setTheme(value);
      needsRender = true;
    },
    setMuted(value) {
      muted = value;
      sound.setMuted(value);
    },
    dispose() {
      disposed = true;
      cancelAnimationFrame(raf);
      window.clearTimeout(restoreTimer);
      document.removeEventListener("visibilitychange", onVisibility);
      canvas.removeEventListener("webglcontextlost", onContextLost);
      canvas.removeEventListener("webglcontextrestored", onContextRestored);
      window.removeEventListener("pointerup", wakeSound);
      window.removeEventListener("touchend", wakeSound);
      window.removeEventListener("click", wakeSound);
      observer.disconnect();
      controls.dispose();
      sound.dispose();
      mazes.dispose();
      if (parts) {
        sphere.remove(parts.group);
        parts.dispose();
        parts = null;
      }
      stage.dispose();
    },
  };
}
