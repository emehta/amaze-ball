import * as THREE from "three";

/**
 * Turning the sphere by hand.
 *
 * A drag is an arcball: the point of the shell under the pointer stays under
 * it, so the sphere feels held rather than steered. Grabbing outside the
 * sphere, or dragging with Shift held, twists it about the line of sight,
 * and on a touch screen so does turning two fingers. Let go mid-turn and it
 * carries on for a moment, slowing as a real one would in the hand.
 *
 * All of this moves `target`; the scene eases the sphere toward it.
 */
export type Controls = {
  update(dt: number): void;
  /** Forget any throw still turning and any key still held. */
  reset(): void;
  dispose(): void;
};

export type ControlOptions = {
  element: HTMLElement;
  camera: THREE.Camera;
  target: THREE.Quaternion;
  /** The sphere's centre and radius on screen, in CSS pixels. */
  sphere(): { x: number; y: number; r: number };
  onGrab(): void;
};

const KEY_RATE = 1.9;
const SPIN_DECAY = 5;
/** Fastest a throw may leave the sphere turning, radians per second. */
const MAX_SPIN = 12;

export function createControls({ element, camera, target, sphere, onGrab }: ControlOptions): Controls {
  const pointers = new Map<number, { x: number; y: number }>();
  let last: { x: number; y: number } | null = null;
  let lastAngle = 0;
  let twisting = false;
  const spin = new THREE.Vector3();
  let lastMove = 0;
  const keys = new Set<string>();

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
    if (event.button !== 0 && event.pointerType === "mouse") return;
    element.setPointerCapture?.(event.pointerId);
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    last = centroid();
    lastMove = performance.now();
    spin.set(0, 0, 0);
    twisting = event.shiftKey && pointers.size === 1;
    lastAngle = pointers.size >= 2 ? pairAngle() : aroundCentre(last);
    onGrab();
  };

  const onMove = (event: PointerEvent) => {
    const was = pointers.get(event.pointerId);
    if (!was) return;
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
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.target instanceof HTMLElement && /^(INPUT|TEXTAREA|SELECT)$/.test(event.target.tagName)) return;
    if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "q", "e", "Q", "E"].includes(event.key)) {
      keys.add(event.key.toLowerCase());
      event.preventDefault();
      onGrab();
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

  element.addEventListener("pointerdown", onDown);
  element.addEventListener("pointermove", onMove);
  element.addEventListener("pointerup", onUp);
  element.addEventListener("pointercancel", onUp);
  window.addEventListener("keydown", onKeyDown);
  window.addEventListener("keyup", onKeyUp);
  window.addEventListener("blur", onBlur);

  return {
    update(dt) {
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
    dispose() {
      element.removeEventListener("pointerdown", onDown);
      element.removeEventListener("pointermove", onMove);
      element.removeEventListener("pointerup", onUp);
      element.removeEventListener("pointercancel", onUp);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
    },
  };
}
