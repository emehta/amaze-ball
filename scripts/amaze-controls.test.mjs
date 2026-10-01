/**
 * Which way the sphere turns for each input, checked without a trackpad:
 * the controls are driven with the events a browser would send, and the
 * front and top of the sphere are followed.
 *
 *   npm test
 */
import assert from "node:assert/strict";

// Just enough of a browser for the controls to register their listeners.
const listeners = {};
globalThis.window = {
  addEventListener: (type, fn) => (listeners[type] = fn),
  removeEventListener: () => {},
  innerWidth: 1000,
  innerHeight: 800,
};
const element = {
  addEventListener: (type, fn) => (listeners[`element:${type}`] = fn),
  removeEventListener: () => {},
  setPointerCapture: () => {},
};

const THREE = await import("three");
const await_controls = await import("@/components/amaze-ball/controls");
const { createControls, wheelPixels } = await_controls;

let failures = 0;
function check(name, fn) {
  try {
    fn();
    console.log(`ok   ${name}`);
  } catch (error) {
    failures++;
    console.log(`FAIL ${name}\n     ${error.message}`);
  }
}

/** A fresh sphere, seen straight on: view axes are world axes. */
function setup() {
  const camera = new THREE.PerspectiveCamera();
  const target = new THREE.Quaternion();
  const grabs = [];
  createControls({ element, camera, target, sphere: () => ({ x: 500, y: 400, r: 200 }), onGrab: (activates) => grabs.push(activates) });
  const at = (x, y, z) => new THREE.Vector3(x, y, z).applyQuaternion(target);
  return { target, grabs, front: () => at(0, 0, 1), top: () => at(0, 1, 0) };
}

let prevented = 0;
const wheel = (fields) => listeners.wheel({ deltaX: 0, deltaY: 0, deltaMode: 0, ctrlKey: false, shiftKey: false, preventDefault: () => prevented++, ...fields });
const pointer = (type, x, y) => listeners[`element:${type}`]({ pointerId: 1, clientX: x, clientY: y, button: 0, pointerType: "mouse", shiftKey: false });

check("two fingers up turns the front of the sphere up, as dragging it up does", () => {
  // macOS's natural scrolling: fingers moving up send a positive deltaY.
  const scrolled = setup();
  wheel({ deltaY: 60 });
  const dragged = setup();
  pointer("pointerdown", 500, 400);
  pointer("pointermove", 500, 340);
  pointer("pointerup", 500, 340);
  assert.ok(scrolled.front().y > 0.2, `front went to y=${scrolled.front().y.toFixed(3)}`);
  assert.ok(dragged.front().y > 0.2);
  assert.ok(scrolled.front().distanceTo(dragged.front()) < 0.02, "a scroll and a drag of the same distance turn it alike");
});

check("two fingers sideways turns it about the upright axis, following the fingers", () => {
  const s = setup();
  wheel({ deltaX: -60 });
  assert.ok(s.front().x > 0.2, "fingers to the right bring the front round to the right");
  assert.ok(Math.abs(s.top().x) < 1e-9 && Math.abs(s.top().z) < 1e-9, "the top stays the top");
});

check("twisting two fingers clockwise on a Safari trackpad twists the sphere clockwise", () => {
  const s = setup();
  listeners.gesturestart({ rotation: 0, preventDefault: () => {} });
  listeners.gesturechange({ rotation: 20, preventDefault: () => {} });
  listeners.gesturechange({ rotation: 40, preventDefault: () => {} });
  // Clockwise as you look at it: the top swings to the right.
  assert.ok(s.top().x > 0.5, `top went to x=${s.top().x.toFixed(3)}`);
  assert.ok(Math.abs(s.front().z - 1) < 1e-9, "a twist leaves the front facing you");
  assert.ok(Math.abs(Math.atan2(s.top().x, s.top().y) - (40 * Math.PI) / 180) < 1e-6, "by exactly as far as the fingers turned");
  assert.deepEqual(s.grabs, [false, false], "a twist cannot start sound");
});

check("a Safari gesture that arrives as pointers too (an iPhone) twists once, not twice", () => {
  const s = setup();
  pointer("pointerdown", 500, 400);
  listeners.gesturestart({ rotation: 0, preventDefault: () => {} });
  listeners.gesturechange({ rotation: 30, preventDefault: () => {} });
  assert.ok(Math.abs(s.top().x) < 1e-9, "the gesture event is ignored while fingers are down as pointers");
  pointer("pointerup", 500, 400);
});

check("Shift and scroll twists, for the browsers that never report a twist", () => {
  const s = setup();
  wheel({ deltaY: 50, shiftKey: true });
  assert.ok(Math.abs(s.top().x) > 0.1);
  assert.ok(Math.abs(s.front().z - 1) < 1e-9);
});

check("one enormous scroll turns the sphere a little, the right way, never backwards", () => {
  // A page-at-a-time wheel notch, or events a busy browser ran together.
  const { MAX_WHEEL_TURN } = await_controls;
  for (const event of [{ deltaY: 5000 }, { deltaY: 3, deltaMode: 2 }]) {
    const s = setup();
    wheel(event);
    const turned = s.target.angleTo(new THREE.Quaternion());
    assert.ok(turned <= MAX_WHEEL_TURN + 1e-9, `turned ${turned.toFixed(3)} rad in one event`);
    assert.ok(s.front().y > 0, "the right way: fingers up, front up");
  }
});

check("a pinch is refused and turns nothing", () => {
  const s = setup();
  const before = prevented;
  wheel({ deltaY: 30, ctrlKey: true });
  assert.equal(prevented, before + 1, "the page must not zoom");
  assert.equal(s.target.angleTo(new THREE.Quaternion()), 0);
});

check("a scroll does not count as a gesture that can start sound", () => {
  const s = setup();
  wheel({ deltaY: 10 });
  pointer("pointerdown", 500, 400);
  pointer("pointerup", 500, 400);
  assert.deepEqual(s.grabs, [false, true]);
});

check("wheel sizes come out in pixels, whatever unit they were sent in", () => {
  const page = { width: 1000, height: 800 };
  assert.deepEqual(wheelPixels({ deltaX: 3, deltaY: -2, deltaMode: 0 }, page), { x: 3, y: -2 });
  assert.deepEqual(wheelPixels({ deltaX: 0, deltaY: 3, deltaMode: 1 }, page), { x: 0, y: 48 });
  assert.deepEqual(wheelPixels({ deltaX: 1, deltaY: 1, deltaMode: 2 }, page), { x: 1000, y: 800 });
});

check("the line under the buttons names the gestures this device has, and only those", () => {
  const { howToTurn } = await_controls;
  const phone = howToTurn(true, true);
  assert.match(phone, /^Drag/);
  assert.match(phone, /Twist two fingers/);
  assert.doesNotMatch(phone, /scroll|Shift/i, "a phone has no scroll wheel or Shift");
  const safari = howToTurn(false, true);
  assert.match(safari, /scroll with two fingers/);
  assert.match(safari, /Twist two fingers/);
  assert.doesNotMatch(safari, /Shift/);
  const other = howToTurn(false, false);
  assert.match(other, /scroll with two fingers/);
  assert.match(other, /Shift and scroll/);
  assert.doesNotMatch(other, /Twist two fingers/, "only Safari reports a trackpad twist");
  for (const line of [phone, safari, other]) assert.doesNotMatch(line, /[\u2013\u2014]/, "no dashes");
});

if (failures) {
  console.log(`\n${failures} failed`);
  process.exit(1);
}
