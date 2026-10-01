/**
 * Plan how the cover film plays each ball: search the turn each sphere
 * arrives in and the hand's moves after it, through the game's own physics,
 * for the ball rolling furthest through its maze by itself while in view,
 * and ending in a dead end at least three cells on, which becomes the hole
 * it is dropped into. Writes src/cover/hands.ts with --write.
 *
 *   node --import ./scripts/alias-loader.mjs scripts/plan-cover.mjs [--write]
 *
 * The search is a beam over moves (tip, turn or twist, by 25, 45 or 65
 * degrees, each followed by a moment's hold), up to four of them, kept
 * within the film's time. A hole is tried wherever a move leaves the ball
 * in a dead end; every finished plan is then played again exactly as the
 * film plays it, hole and all, and only one that still drops is kept.
 */
import { writeFileSync } from "node:fs";

const { generateMaze, cellAt, deadEnds, routeBetween } = await import("@/components/amaze-ball/maze");
const { buildCourse, radii } = await import("@/components/amaze-ball/physics");
const { LEVELS } = await import("@/components/amaze-ball/levels");
const { multiplyQuat } = await import("@/components/amaze-ball/vec");
const C = await import("../src/cover/choreography.ts");
const H = await import("../src/cover/hand.ts");

const ARRIVALS = Array.from({ length: 12 }, (_, i) => i * 30).flatMap((turn) => [-30, 0, 30].map((tip) => ({ turn, tip })));
const VOCABULARY = ["tip", "turn", "twist"].flatMap((axis) => [25, 45, 65].flatMap((d) => [{ axis, degrees: d }, { axis, degrees: -d }]));
const WIDTH = 30;
const DEPTH = 4;
const AWAY = C.HOLE_AWAY;
/** Frames at the end of the roll in, when the sphere is on screen, that count toward seeing the ball. */
const SEEN_ARRIVING = 40;

/** What the search prefers: the ball rolling down its corridors in view; turning the sphere a lot, or losing the ball, counts against. */
function value(frames) {
  const r = H.read(frames, C.TOWARD_CAMERA);
  return 4 * r.natural + 0.5 * r.travel - 0.3 * r.turned - 0.25 * r.hidden;
}

function plan(level) {
  const base = generateMaze(level.n, level.seed, level.difficulty);
  // While searching there is no hole yet: a course whose hole takes nothing.
  const free = { ...buildCourse(base), holeAngle: 0 };
  const r = radii(free);
  const ends = new Set(deadEnds(base));
  const finished = [];
  for (const arrival of ARRIVALS) {
    const start = C.arrivalTurn(level, arrival);
    const { moment: arrived, rollIn, arrival: last } = C.arrive(base, free, r, start);
    // The last of the roll in is on screen too: the ball should be seen arriving.
    const arriving = rollIn.slice(-SEEN_ARRIVING).map((ball, k) => ({
      q: multiplyQuat(C.rolled(C.SPACING * (1 - C.smootherstep((C.ROLL - SEEN_ARRIVING + 1 + k) / C.ROLL))), start),
      ball,
      press: 0,
      dropped: false,
    }));
    const unseenArriving = H.read(arriving, C.TOWARD_CAMERA).hidden;
    const { moment, frames: settled } = C.settle(free, r, arrived, last);
    const from = cellAt(base.grid, moment.u);
    let beam = [{ moment, frames: settled, moves: [] }];
    for (let depth = 0; depth < DEPTH; depth++) {
      const next = [];
      for (const node of beam) {
        for (const move of VOCABULARY) {
          const out = [];
          const after = H.perform(free, r, C.GRAVITY_WORLD, node.moment, move, out);
          const frames = node.frames.concat(out);
          if (frames.length > C.SETTLE + C.MOVES_BUDGET) continue;
          const moves = [...node.moves, move];
          next.push({ moment: after, frames, moves, value: value(frames) });
          const cell = cellAt(base.grid, after.u);
          if (!ends.has(cell) || routeBetween(base, from, cell).length - 1 < AWAY) continue;
          const { course, r: rr } = C.mazeWithHole(level, cell);
          const tail = [];
          const dropAt = C.playDrop(course, rr, after, base.grid.cells[cell].center, tail);
          if (dropAt < 0 || frames.length + dropAt + 1 + C.SINK + C.REST > C.SOLVE) continue;
          finished.push({ hand: { arrival, moves, hole: cell }, value: value(frames.concat(tail.slice(0, dropAt + 1))) - 0.25 * unseenArriving });
        }
      }
      next.sort((a, b) => b.value - a.value);
      beam = next.slice(0, WIDTH);
    }
  }
  finished.sort((a, b) => b.value - a.value);
  // Played again as the film plays it, hole and all, from the roll in.
  for (const candidate of finished) {
    let track;
    try {
      track = C.buildTrack(level, candidate.hand);
    } catch {
      continue;
    }
    // Held to exactly what the cover's test holds it to.
    if (C.faults(track).length > 0) continue;
    const reading = H.read(track.solve.slice(0, track.dropAt + 1), C.TOWARD_CAMERA);
    return { ...candidate, reading, frames: track.dropAt + 1 };
  }
  return null;
}

const hands = {};
for (const level of LEVELS) {
  const started = performance.now();
  const best = plan(level);
  if (!best) throw new Error(`no plan found for ${level.id}`);
  hands[level.id] = best.hand;
  const r = best.reading;
  console.log(
    `${level.id}: arrives turned ${best.hand.arrival.turn} and tipped ${best.hand.arrival.tip}, ${best.hand.moves.map((m) => `${m.axis} ${m.degrees}`).join(", ")}, into cell ${best.hand.hole}` +
      ` | rolls ${r.rolled.toFixed(2)} rad in view (${r.natural.toFixed(2)} of it down the maze), hidden ${r.hidden} frames, drops at frame ${best.frames}` +
      ` | ${((performance.now() - started) / 1000).toFixed(1)} s`,
  );
}

if (process.argv.includes("--write")) {
  const lines = Object.entries(hands).map(([id, h]) => {
    const moves = h.moves.map((m) => `{ axis: "${m.axis}", degrees: ${m.degrees} }`).join(", ");
    return `  ${id}: { arrival: { turn: ${h.arrival.turn}, tip: ${h.arrival.tip} }, moves: [${moves}], hole: ${h.hole} },`;
  });
  const file = `import type { Hands } from "@/cover/choreography";

/**
 * How each ball is played in the cover film, found by scripts/plan-cover.mjs
 * (a search over the hand's moves, through the game's own physics) and
 * written here by it. Run it again whenever a level's maze or the physics
 * changes; scripts/cover.test.mjs fails until then.
 */
export const HANDS: Hands = {
${lines.join("\n")}
};
`;
  writeFileSync(new URL("../src/cover/hands.ts", import.meta.url), file);
  console.log("wrote src/cover/hands.ts");
}
