import * as THREE from "three";
import { isTextEntry, ownsArrowKeys } from "@/components/amaze-ball/keys";

/**
 * Turning the sphere by hand.
 *
 * A drag is an arcball: the point of the shell under the pointer stays under
 * it, so the sphere feels held rather than steered. Grabbing outside the
 * sphere, or dragging with Shift held, twists it about the line of sight,
 * and on a touch screen so does turning two fingers. Let go mid-turn and it
 * carries on for a moment, slowing as a real one would in the hand.
 *
 * On a trackpad, scrolling with two fingers turns it the way a drag would,
 * the surface following the fingers (under macOS's natural scrolling, the
 * default), and the system's own momentum carries it on after they lift.
 * Twisting two fingers twists it in Safari, the one browser that tells a
 * page about a trackpad rotation (its non-standard GestureEvent); Chrome and
 * Firefox never do, so there Shift and scroll twists instead. A pinch is
 * refused, so it cannot zoom the page out from under the game.
 *
 * All of this moves `target`; the scene eases the sphere toward it.
 */
export type Controls = {
  update(dt: number): void;
  /** Forget any throw still turning and any key still held. */
  reset(): void;
  /** While off (the game paused), nothing the hand does turns the sphere. */
  setEnabled(enabled: boolean): void;
  dispose(): void;
};

export type ControlOptions = {
  element: HTMLElement;
  camera: THREE.Camera;
  target: THREE.Quaternion;
  /** The sphere's centre and radius on screen, in CSS pixels. */
  sphere(): { x: number; y: number; r: number };
  /**
   * The sphere was turned. `activates` is whether the input counts as a
   * gesture that may start sound: a scroll or a trackpad twist does not.
   */
  onGrab(activates: boolean): void;
};

/**
 * The line under the game's buttons saying how to turn the ball, for the
 * hand the player has: fingers on a touch screen; on a computer, a drag or
 * two fingers scrolling on a trackpad, and a twist as the browser allows
 * (only Safari tells a page about a trackpad's rotation).
 */
export function howToTurn(touch: boolean, trackpadTwist: boolean): string {
  if (touch) return "Drag to turn the ball. Twist two fingers to twist it.";
  const twist = trackpadTwist ? "Twist two fingers to twist it." : "Shift and scroll to twist it.";
  return `Drag, or scroll with two fingers, to turn the ball. ${twist}`;
}

/** Safari's trackpad and touch gesture event, which no DOM typing has. */
type GestureEvent = Event & { rotation: number; scale: number };

/** A scroll's size in pixels, whatever unit the browser gave it in. */
export function wheelPixels(event: { deltaX: number; deltaY: number; deltaMode: number }, page: { width: number; height: number }) {
  const scale = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? page.height : 1;
  return {
    x: event.deltaX * (event.deltaMode === 2 ? page.width : scale),
    y: event.deltaY * scale,
  };
}

const KEY_RATE = 1.9;
const SPIN_DECAY = 5;
/** Fastest a throw may leave the sphere turning, radians per second. */
const MAX_SPIN = 12;
/** The most one wheel event may turn the sphere, in radians. */
export const MAX_WHEEL_TURN = 0.45;

export function createControls({ element, camera, target, sphere, onGrab }: ControlOptions): Controls {
  const pointers = new Map<number, { x: number; y: number }>();
  let last: { x: number; y: number } | null = null;
  let lastAngle = 0;
  let twisting = false;
  const spin = new THREE.Vector3();
  let lastMove = 0;
  const keys = new Set<string>();
  let enabled = true;

  const scratch = new THREE.Quaternion();
  const axis = new THREE.Vector3();

  /** A screen point on the arcball, in the camera's frame. */
  const onBall = (x: number, y: number): THREE.Vector3 => {
    const s = sphere();
    const px = (x - s.x) / s.r;
    const py = -(y - s.y) / s.r;
    const d = px * px + py * py;
    return d <= 1 ? new THREE.Vector3(px, py, Math.sqrt(1 - d)) : new THREE.Vector3(px, py, 0).normalize();
  };

  const turn = (viewAxis: THREE.Vector3, angle: number, dt: number) => {
    if (!(angle > 1e-7)) return;
    axis.copy(viewAxis).applyQuaternion(camera.quaternion).normalize();
    scratch.setFromAxisAngle(axis, angle);
    target.premultiply(scratch).normalize();
    if (dt > 0) {
      // Keep a short memory of how fast it is turning, for the throw.
      const rate = axis.clone().multiplyScalar(angle / Math.max(dt, 1 / 240));
      spin.lerp(rate, 0.5);
      if (spin.length() > MAX_SPIN) spin.setLength(MAX_SPIN);
    }
  };

  const drag = (from: { x: number; y: number }, to: { x: number; y: number }, dt: number) => {
    const a = onBall(from.x, from.y);
    const b = onBall(to.x, to.y);
    const cross = new THREE.Vector3().crossVectors(a, b);
    const len = cross.length();
    if (len < 1e-9) return;
    turn(cross.divideScalar(len), Math.atan2(len, a.dot(b)), dt);
  };

  const twist = (delta: number, dt: number) => {
    // Clockwise on screen is a turn about the line of sight toward the viewer, negated.
    turn(new THREE.Vector3(0, 0, delta < 0 ? 1 : -1), Math.abs(delta), dt);
  };

  const centroid = () => {
    let x = 0;
    let y = 0;
    for (const p of pointers.values()) {
      x += p.x;
      y += p.y;
    }
    return { x: x / pointers.size, y: y / pointers.size };
  };

  const pairAngle = () => {
    const [a, b] = [...pointers.values()];
    return Math.atan2(b.y - a.y, b.x - a.x);
  };

  const aroundCentre = (p: { x: number; y: number }) => {
    const s = sphere();
    return Math.atan2(p.y - s.y, p.x - s.x);
  };

  const onDown = (event: PointerEvent) => {
    if (!enabled) return;
    if (event.button !== 0 && event.pointerType === "mouse") return;
    element.setPointerCapture?.(event.pointerId);
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    last = centroid();
    lastMove = performance.now();
    spin.set(0, 0, 0);
    twisting = event.shiftKey && pointers.size === 1;
    lastAngle = pointers.size >= 2 ? pairAngle() : aroundCentre(last);
    onGrab(event.pointerType === "mouse" || event.pointerType === "pen");
  };

  const onMove = (event: PointerEvent) => {
    const was = pointers.get(event.pointerId);
    if (!was || !enabled) return;
    // Pens and fingers report moves that go nowhere (a change of pressure);
    // those must not count as the hand still turning it.
    if (was.x === event.clientX && was.y === event.clientY) return;
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const now = performance.now();
    const dt = (now - lastMove) / 1000;
    lastMove = now;
    const here = centroid();
    if (pointers.size >= 2) {
      const angle = pairAngle();
      let delta = angle - lastAngle;
      if (delta > Math.PI) delta -= 2 * Math.PI;
      if (delta < -Math.PI) delta += 2 * Math.PI;
      lastAngle = angle;
      twist(delta, dt);
      if (last) drag(last, here, dt);
    } else if (twisting) {
      const angle = aroundCentre(here);
      let delta = angle - lastAngle;
      if (delta > Math.PI) delta -= 2 * Math.PI;
      if (delta < -Math.PI) delta += 2 * Math.PI;
      lastAngle = angle;
      twist(delta, dt);
    } else if (last) {
      drag(last, here, dt);
    }
    last = here;
  };

  const onUp = (event: PointerEvent) => {
    if (!pointers.delete(event.pointerId)) return;
    // A finger held still before lifting throws nothing.
    if (performance.now() - lastMove > 70) spin.set(0, 0, 0);
    last = pointers.size ? centroid() : null;
    if (pointers.size >= 2) lastAngle = pairAngle();
  };

  const onKeyDown = (event: KeyboardEvent) => {
    // Leave shortcuts alone (and macOS sends no keyup while Cmd is held,
    // so a key taken here would never be let go).
    if (event.metaKey || event.ctrlKey || event.altKey || !enabled) return;
    // Arrows in the level picker move the selection, not the sphere; and
    // nothing typed into a field is a turn.
    if (event.key.startsWith("Arrow") ? ownsArrowKeys(event.target) : isTextEntry(event.target)) return;
    if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "q", "e", "Q", "E"].includes(event.key)) {
      keys.add(event.key.toLowerCase());
      event.preventDefault();
      onGrab(true);
    }
  };
  const onKeyUp = (event: KeyboardEvent) => {
    if (event.key === "Meta") keys.clear();
    keys.delete(event.key.toLowerCase());
  };
  const onBlur = () => {
    keys.clear();
    pointers.clear();
    last = null;
  };

  const onWheel = (event: WheelEvent) => {
    // Always refused: the page has nothing to scroll, a pinch would zoom
    // it, and a sideways swipe would go back a page.
    event.preventDefault();
    if (event.ctrlKey || !enabled) return;
    const { x, y } = wheelPixels(event, { width: window.innerWidth, height: window.innerHeight });
    if (x === 0 && y === 0) return;
    const r = sphere().r;
    if (event.shiftKey) {
      // Shift turns a vertical scroll sideways on some systems: take whichever came.
      const amount = Math.abs(x) > Math.abs(y) ? x : y;
      twist(Math.sign(amount) * Math.min(MAX_WHEEL_TURN, Math.abs(amount) / r), 0);
    } else {
      // The surface follows the fingers: the same turn as dragging the
      // middle of the sphere by the scroll's distance, the other way.
      const mx = -x;
      const my = -y;
      const length = Math.hypot(mx, my);
      // A notch of a page-at-a-time wheel, or events a busy browser has run
      // together, can be hundreds of pixels at once: cap the turn per event.
      turn(new THREE.Vector3(my / length, mx / length, 0), Math.min(MAX_WHEEL_TURN, length / r), 0);
    }
    onGrab(false);
  };

  let gestureRotation = 0;
  const onGestureStart = (event: Event) => {
    event.preventDefault();
    gestureRotation = (event as GestureEvent).rotation || 0;
  };
  const onGestureChange = (event: Event) => {
    event.preventDefault();
    const rotation = (event as GestureEvent).rotation || 0;
    const delta = rotation - gestureRotation;
    gestureRotation = rotation;
    // On an iPhone the same two fingers already arrive as pointers, and
    // twist the sphere through them.
    if (pointers.size > 0 || !enabled) return;
    twist((delta * Math.PI) / 180, 0);
    onGrab(false);
  };
  const onGestureEnd = (event: Event) => event.preventDefault();

  window.addEventListener("wheel", onWheel, { passive: false });
  window.addEventListener("gesturestart", onGestureStart, { passive: false } as AddEventListenerOptions);
  window.addEventListener("gesturechange", onGestureChange, { passive: false } as AddEventListenerOptions);
  window.addEventListener("gestureend", onGestureEnd, { passive: false } as AddEventListenerOptions);
  element.addEventListener("pointerdown", onDown);
  element.addEventListener("pointermove", onMove);
  element.addEventListener("pointerup", onUp);
  element.addEventListener("pointercancel", onUp);
  window.addEventListener("keydown", onKeyDown);
  window.addEventListener("keyup", onKeyUp);
  window.addEventListener("blur", onBlur);

  return {
    update(dt) {
      if (!enabled) return;
      if (keys.size) {
        const k = KEY_RATE * dt;
        if (keys.has("arrowup")) turn(new THREE.Vector3(-1, 0, 0), k, 0);
        if (keys.has("arrowdown")) turn(new THREE.Vector3(1, 0, 0), k, 0);
        if (keys.has("arrowleft")) turn(new THREE.Vector3(0, -1, 0), k, 0);
        if (keys.has("arrowright")) turn(new THREE.Vector3(0, 1, 0), k, 0);
        if (keys.has("q")) turn(new THREE.Vector3(0, 0, 1), k, 0);
        if (keys.has("e")) turn(new THREE.Vector3(0, 0, -1), k, 0);
      }
      if (pointers.size === 0 && spin.lengthSq() > 1e-4) {
        const rate = spin.length();
        scratch.setFromAxisAngle(axis.copy(spin).divideScalar(rate), rate * dt);
        target.premultiply(scratch).normalize();
        spin.multiplyScalar(Math.exp(-SPIN_DECAY * dt));
      }
    },
    reset() {
      spin.set(0, 0, 0);
      keys.clear();
    },
    setEnabled(value) {
      enabled = value;
      if (!value) {
        spin.set(0, 0, 0);
        keys.clear();
        pointers.clear();
        last = null;
      }
    },
    dispose() {
      element.removeEventListener("pointerdown", onDown);
      element.removeEventListener("pointermove", onMove);
      element.removeEventListener("pointerup", onUp);
      element.removeEventListener("pointercancel", onUp);
      window.removeEventListener("wheel", onWheel);
      window.removeEventListener("gesturestart", onGestureStart);
      window.removeEventListener("gesturechange", onGestureChange);
      window.removeEventListener("gestureend", onGestureEnd);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
    },
  };
}
