import type { V3 } from "@/components/amaze-ball/vec";
import { angleBetween, cross, dot, normalize, sub, tangent } from "@/components/amaze-ball/vec";
import { seededRandom } from "@/components/amaze-ball/random";

/**
 * The maze, drawn on a sphere.
 *
 * The sphere is divided like a cube blown up into a ball: each of the six
 * faces carries an n by n grid, spaced by equal angles rather than equal
 * distances so the cells stay close to one size. Every grid line is a straight
 * line on its cube face, and a straight line seen from the centre is a great
 * circle, so every wall is an arc of a great circle. That keeps both the
 * drawing and the collision exact: no wall is an approximation of a curve.
 *
 * Grid points are named by integer cube coordinates in [-n, n] (steps of 2),
 * so a point shared by two or three faces is the same point from each of
 * them, without comparing floats.
 */

export type Cell = {
  /** Unit vector through the cell's middle. */
  center: V3;
  /** The cell's four edges, as indexes into `Grid.edges`. */
  edges: number[];
};

export type Edge = {
  /** The two grid points it runs between, as indexes into `Grid.points`. */
  a: number;
  b: number;
  /** The two cells it separates. */
  cells: [number, number];
};

export type Grid = {
  n: number;
  /** Unit vectors of the grid points. */
  points: V3[];
  cells: Cell[];
  edges: Edge[];
};

/** Each face as [outward normal, first grid axis, second grid axis]. */
const FACES: [V3, V3, V3][] = [
  [[1, 0, 0], [0, 0, -1], [0, 1, 0]],
  [[-1, 0, 0], [0, 0, 1], [0, 1, 0]],
  [[0, 1, 0], [1, 0, 0], [0, 0, -1]],
  [[0, -1, 0], [1, 0, 0], [0, 0, 1]],
  [[0, 0, 1], [1, 0, 0], [0, 1, 0]],
  [[0, 0, -1], [-1, 0, 0], [0, 1, 0]],
];

/** A cube coordinate in [-n, n] to its equal-angle position on the face. */
function warp(c: number, n: number): number {
  return Math.tan((Math.PI / 4) * (c / n));
}

function cubeToSphere(p: V3, n: number): V3 {
  return normalize([warp(p[0], n), warp(p[1], n), warp(p[2], n)]);
}

function cubePoint(face: number, a: number, b: number, n: number): V3 {
  const [normal, u, v] = FACES[face];
  return [
    normal[0] * n + u[0] * a + v[0] * b,
    normal[1] * n + u[1] * a + v[1] * b,
    normal[2] * n + u[2] * a + v[2] * b,
  ];
}

export function buildGrid(n: number): Grid {
  const points: V3[] = [];
  const pointIndex = new Map<string, number>();
  const edges: Edge[] = [];
  const edgeIndex = new Map<string, number>();
  const cells: Cell[] = [];

  const point = (face: number, i: number, j: number): number => {
    const p = cubePoint(face, 2 * i - n, 2 * j - n, n);
    const key = p.join(",");
    let index = pointIndex.get(key);
    if (index === undefined) {
      index = points.length;
      points.push(cubeToSphere(p, n));
      pointIndex.set(key, index);
    }
    return index;
  };

  for (let face = 0; face < 6; face++) {
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) {
        const id = cells.length;
        const corners = [point(face, i, j), point(face, i + 1, j), point(face, i + 1, j + 1), point(face, i, j + 1)];
        const cell: Cell = { center: cubeToSphere(cubePoint(face, 2 * i + 1 - n, 2 * j + 1 - n, n), n), edges: [] };
        for (let k = 0; k < 4; k++) {
          const a = corners[k];
          const b = corners[(k + 1) % 4];
          const key = a < b ? `${a}:${b}` : `${b}:${a}`;
          let e = edgeIndex.get(key);
          if (e === undefined) {
            e = edges.length;
            edges.push({ a: Math.min(a, b), b: Math.max(a, b), cells: [id, -1] });
            edgeIndex.set(key, e);
          } else {
            edges[e].cells[1] = id;
          }
          cell.edges.push(e);
        }
        cells.push(cell);
      }
    }
  }

  return { n, points, cells, edges };
}

/** The cell on the other side of `edge` from `cell`. */
export function across(grid: Grid, edge: number, cell: number): number {
  const [x, y] = grid.edges[edge].cells;
  return x === cell ? y : x;
}

/**
 * Which cell a unit vector falls in: the face is its largest component, and
 * the position on the face undoes the equal-angle spacing.
 */
export function cellAt(grid: Grid, u: V3): number {
  const { n } = grid;
  let face = 0;
  let best = -Infinity;
  for (let f = 0; f < 6; f++) {
    const d = dot(u, FACES[f][0]);
    if (d > best) {
      best = d;
      face = f;
    }
  }
  const [, ua, va] = FACES[face];
  const a = Math.atan2(dot(u, ua), best) / (Math.PI / 4);
  const b = Math.atan2(dot(u, va), best) / (Math.PI / 4);
  const i = Math.min(n - 1, Math.max(0, Math.floor(((a + 1) / 2) * n)));
  const j = Math.min(n - 1, Math.max(0, Math.floor(((b + 1) / 2) * n)));
  return face * n * n + i * n + j;
}

export { seededRandom } from "@/components/amaze-ball/random";

/** A maze's walls: which edges of its grid the ball may pass. */
export type Walls = {
  grid: Grid;
  /** For each edge, whether the ball may pass it. */
  open: boolean[];
};

export type Maze = Walls & {
  start: number;
  end: number;
  /** The cells from start to end, both included. */
  path: number[];
};

/**
 * How hard a level's mazes are, as ranges every maze of the level falls in:
 * the cells on the route from the start to the hole, both counted, and the
 * effort finding the hole takes (see `effort`).
 */
export type Difficulty = {
  route: readonly [number, number];
  effort: readonly [number, number];
};

/**
 * A perfect maze's walls (exactly one route between any two cells), grown
 * from a random cell. Most of the time the newest cell is extended, which
 * carves the long winding corridors of a real maze ball; now and then a
 * random one is, which adds side branches to take a wrong turn into.
 */
export function growWalls(grid: Grid, random: () => number, branching = 0.2): boolean[] {
  const open = new Array<boolean>(grid.edges.length).fill(false);
  const visited = new Array<boolean>(grid.cells.length).fill(false);
  const first = Math.floor(random() * grid.cells.length);
  const active = [first];
  visited[first] = true;
  while (active.length > 0) {
    const index = random() < branching ? Math.floor(random() * active.length) : active.length - 1;
    const cell = active[index];
    const choices = grid.cells[cell].edges.filter((e) => !visited[across(grid, e, cell)]);
    if (choices.length === 0) {
      active.splice(index, 1);
      continue;
    }
    const edge = choices[Math.floor(random() * choices.length)];
    const next = across(grid, edge, cell);
    open[edge] = true;
    visited[next] = true;
    active.push(next);
  }
  return open;
}

/**
 * A level's maze: its walls, and a start and a hole, both dead ends, joined
 * by a route as long and a search as hard as the level asks for.
 *
 * How hard a maze is lies less in its walls, which are all alike, than in
 * which two cells are joined. The first version joined the two farthest
 * apart, and a route like that runs through most of the sphere: Medium's
 * was 79 cells long, Expert's 201. Two cells picked at random are anything
 * from trivial to that. So pairs of dead ends are measured (`effort`), and
 * the pair nearest the middle of the level's range is the maze.
 */
export function generateMaze(n: number, seed: number, difficulty: Difficulty, grid: Grid = buildGrid(n)): Maze {
  if (grid.n !== n) throw new Error(`a grid of ${grid.n}, not ${n}`);
  // Now and then a maze's walls join no two dead ends the way the level
  // asks (one with few, very long corridors, say): grow it again, from a
  // seed of its own seed's, so every maze of a level is one of that level.
  let best: Maze | null = null;
  let bestScore = Infinity;
  for (let attempt = 0; attempt < REGROWS; attempt++) {
    const random = seededRandom(attempt === 0 ? seed : (seed ^ Math.imul(attempt, 0x9e3779b1)) >>> 0);
    const walls: Walls = { grid, open: growWalls(grid, random) };
    const { start, end, score } = chooseEnds(walls, random, difficulty);
    if (score < bestScore) {
      best = { ...walls, start, end, path: routeBetween(walls, start, end) };
      bestScore = score;
    }
    if (score < IN_RANGE) break;
  }
  return best as Maze;
}

/** How many times a maze may be grown again before the closest yet is taken. */
const REGROWS = 8;

/** Cells whose walls leave exactly one way out. */
export function deadEnds(walls: Walls): number[] {
  const ends: number[] = [];
  walls.grid.cells.forEach((cell, id) => {
    if (cell.edges.filter((e) => walls.open[e]).length === 1) ends.push(id);
  });
  return ends;
}

/** How many starts are measured before the best pair yet may be taken. */
const STARTS_TRIED = 12;
/** A pair scoring under this is inside both of the level's ranges. */
const IN_RANGE = 1000;

/**
 * The pair of dead ends nearest the middle of the level's effort range,
 * among routes of the level's length, and its score: under `IN_RANGE` for a
 * pair inside both ranges, more the further outside them it lies.
 */
function chooseEnds(walls: Walls, random: () => number, difficulty: Difficulty): { start: number; end: number; score: number } {
  const ends = deadEnds(walls);
  // Starts in an order of the seed's own, so no part of the grid is favoured.
  for (let i = ends.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [ends[i], ends[j]] = [ends[j], ends[i]];
  }
  const sight = sightFor(walls.grid.n);
  const middle = (difficulty.effort[0] + difficulty.effort[1]) / 2;
  let best = { start: ends[0], end: ends[ends.length - 1], score: Infinity };
  for (let k = 0; k < ends.length; k++) {
    const start = ends[k];
    const { distance, previous } = spread(walls, start);
    for (const end of ends) {
      if (end === start) continue;
      // Ranked by the route's length first, then by the effort, then by how
      // near the middle of the range it is; only a route of the right length
      // is worth searching.
      const routeMiss = outside(distance[end] + 1, difficulty.route);
      let score = 1e6 + routeMiss;
      if (routeMiss === 0) {
        const path = walk(previous, start, end);
        const e = searchSteps(walls, start, end, sight) + turnsAlong(walls.grid, path);
        score = outside(e, difficulty.effort) * IN_RANGE + Math.abs(e - middle);
      }
      if (score < best.score) best = { start, end, score };
    }
    if (k + 1 >= STARTS_TRIED && best.score < IN_RANGE) break;
  }
  return best;
}

/** How far `value` lies outside `[lo, hi]`, or 0 inside it. */
function outside(value: number, [lo, hi]: readonly [number, number]): number {
  return value < lo ? lo - value : value > hi ? value - hi : 0;
}

/** Every cell's distance from `from` through the maze, and the cell before it on the way. */
function spread(walls: Walls, from: number): { distance: Int32Array; previous: Int32Array } {
  const { grid, open } = walls;
  const count = grid.cells.length;
  const distance = new Int32Array(count).fill(-1);
  const previous = new Int32Array(count).fill(-1);
  const queue = new Int32Array(count);
  distance[from] = 0;
  queue[0] = from;
  let tail = 1;
  for (let head = 0; head < tail; head++) {
    const cell = queue[head];
    for (const e of grid.cells[cell].edges) {
      if (!open[e]) continue;
      const next = across(grid, e, cell);
      if (distance[next] >= 0) continue;
      distance[next] = distance[cell] + 1;
      previous[next] = cell;
      queue[tail++] = next;
    }
  }
  return { distance, previous };
}

function walk(previous: Int32Array, start: number, end: number): number[] {
  const path = [end];
  while (path[path.length - 1] !== start) {
    const before = previous[path[path.length - 1]];
    if (before < 0) throw new Error(`no route from cell ${start} to cell ${end}`);
    path.push(before);
  }
  return path.reverse();
}

/** The route between two cells: in a perfect maze, the only one. */
export function routeBetween(walls: Walls, start: number, end: number): number[] {
  return walk(spread(walls, start).previous, start, end);
}

/** The places a route changes direction, each a new tilt of the sphere. */
export function turnsAlong(grid: Grid, path: number[]): number {
  let turns = 0;
  for (let i = 1; i + 1 < path.length; i++) {
    const here = grid.cells[path[i]].center;
    const into = tangent(sub(here, grid.cells[path[i - 1]].center), here);
    const out = tangent(sub(grid.cells[path[i + 1]].center, here), here);
    if (angleBetween(normalize(into), normalize(out)) > Math.PI / 4) turns++;
  }
  return turns;
}

/**
 * How far round the sphere a player sees from the ball, which sits on the
 * lower front: about the front face, 50 degrees each way.
 */
const SIGHT = (50 * Math.PI) / 180;

/** That sight in cells of an `n` grid. */
export function sightFor(n: number): number {
  return Math.max(1, Math.round(SIGHT / (Math.PI / 2 / n)));
}

/**
 * The cells rolled through by a player who heads for the hole: at every
 * fork they try first the opening that leads nearest it, and since they can
 * see `sight` cells ahead, they never roll into a branch seen to end short
 * of the hole. A wrong turn counts both ways, in and back out; with none,
 * this is the route's length less one.
 */
export function searchSteps(walls: Walls, start: number, end: number, sight: number): number {
  const { grid, open } = walls;
  const hole = grid.cells[end].center;
  // Openings that mirror each other lie exactly as near the hole, and only
  // rounding tells them apart, and differently in different browsers (the
  // last bit of Math.tan is not the same in V8 and JavaScriptCore): rounded
  // off, ties go to the higher cell, so a seed is the same maze everywhere.
  const nearness = (cell: number) => Math.round(dot(grid.cells[cell].center, hole) * 1e9);
  // Depth first, each cell kept with its openings still to try, the one
  // nearest the hole last so that it comes off first.
  const stack: { cell: number; untried: number[] }[] = [];
  const enter = (cell: number, from: number) => {
    const untried: number[] = [];
    for (const e of grid.cells[cell].edges) {
      if (!open[e]) continue;
      const next = across(grid, e, cell);
      if (next !== from && !visiblyEnds(walls, next, cell, end, sight)) untried.push(next);
    }
    untried.sort((a, b) => nearness(a) - nearness(b) || a - b);
    stack.push({ cell, untried });
  };
  enter(start, -1);
  let steps = 0;
  while (stack.length > 0) {
    const top = stack[stack.length - 1];
    if (top.cell === end) break;
    const next = top.untried.pop();
    steps++;
    if (next === undefined) stack.pop();
    else enter(next, top.cell);
  }
  return steps;
}

/** Whether the branch through `cell`, entered from `from`, ends within `sight` cells without reaching `end`. */
function visiblyEnds(walls: Walls, cell: number, from: number, end: number, sight: number): boolean {
  const { grid, open } = walls;
  const stack = [cell, from, 1];
  while (stack.length > 0) {
    const depth = stack.pop() as number;
    const parent = stack.pop() as number;
    const here = stack.pop() as number;
    if (here === end) return false;
    for (const e of grid.cells[here].edges) {
      if (!open[e]) continue;
      const next = across(grid, e, here);
      if (next === parent) continue;
      if (depth >= sight) return false;
      stack.push(next, here, depth + 1);
    }
  }
  return true;
}

/**
 * How much playing a maze asks, in cells: those a hole-seeking player rolls
 * through (`searchSteps`), and one more for each turn on the route, since
 * each takes a new tilt of the sphere. The first version's mazes, measured
 * this way: Easy 96 (a 37-cell route), which played well; Medium 184, hard
 * going; Hard and Expert 269 and 518, close to impossible.
 */
export function effort(maze: Maze): number {
  return searchSteps(maze, maze.start, maze.end, sightFor(maze.grid.n)) + turnsAlong(maze.grid, maze.path);
}

/**
 * A wall as the physics and the drawing see it: one arc of a great circle,
 * starting at `from`, turning about `normal` (so `normal x from` points along
 * it) for `angle` radians. Runs of walls on the same line are joined, which
 * leaves fewer seams to draw and fewer arcs to test.
 */
export type Arc = {
  from: V3;
  to: V3;
  normal: V3;
  angle: number;
  /** Its middle and half its length, for a cheap test of "nowhere near". */
  middle: V3;
  reach: number;
};

/** Longest a joined run may grow; a full circle has no ends to measure from. */
const MAX_ARC = (2 * Math.PI) / 3;

export function makeArc(from: V3, to: V3): Arc {
  const angle = angleBetween(from, to);
  return {
    from,
    to,
    normal: normalize(cross(from, to)),
    angle,
    middle: normalize([from[0] + to[0], from[1] + to[1], from[2] + to[2]]),
    reach: angle / 2,
  };
}

export function wallArcs(maze: Walls): Arc[] {
  const { grid, open } = maze;
  const walls = grid.edges.map((_, e) => e).filter((e) => !open[e]);
  const byPoint = new Map<number, number[]>();
  for (const e of walls) {
    for (const p of [grid.edges[e].a, grid.edges[e].b]) {
      const list = byPoint.get(p);
      if (list) list.push(e);
      else byPoint.set(p, [e]);
    }
  }
  const planeOf = (e: number) => normalize(cross(grid.points[grid.edges[e].a], grid.points[grid.edges[e].b]));
  const used = new Set<number>();
  const arcs: Arc[] = [];

  for (const seed of walls) {
    if (used.has(seed)) continue;
    used.add(seed);
    const plane = planeOf(seed);
    const chain = [grid.edges[seed].a, grid.edges[seed].b];
    let total = angleBetween(grid.points[chain[0]], grid.points[chain[1]]);

    // Grow the run from whichever end has a wall carrying on along the line.
    for (const atEnd of [true, false]) {
      for (;;) {
        const tip = atEnd ? chain[chain.length - 1] : chain[0];
        const next = (byPoint.get(tip) ?? []).find(
          (e) => !used.has(e) && Math.abs(dot(planeOf(e), plane)) > 1 - 1e-9,
        );
        if (next === undefined) break;
        const edge = grid.edges[next];
        const other = edge.a === tip ? edge.b : edge.a;
        const step = angleBetween(grid.points[tip], grid.points[other]);
        if (total + step > MAX_ARC) break;
        used.add(next);
        total += step;
        if (atEnd) chain.push(other);
        else chain.unshift(other);
      }
    }

    arcs.push(makeArc(grid.points[chain[0]], grid.points[chain[chain.length - 1]]));
  }
  return arcs;
}

/** The grid points any wall ends at or passes through, where a post stands. */
export function wallPosts(maze: Walls): V3[] {
  const seen = new Set<number>();
  maze.grid.edges.forEach((edge, e) => {
    if (maze.open[e]) return;
    seen.add(edge.a);
    seen.add(edge.b);
  });
  return [...seen].map((p) => maze.grid.points[p]);
}

/**
 * How much light reaches each point of the core's surface, from 0 to 1,
 * as an equirectangular map `width` by `height` (rows from the +y pole down).
 * The corner where a wall meets the core is darker, and a corner of two
 * walls darker still, which is what gives the moulding its depth; lit only
 * by the lights, the core reads as flat colour.
 *
 * `wall` is a wall's half thickness and `reach` how far the shade spreads
 * from its face, both as angles.
 */
export function occlusionMap(maze: Walls, wall: number, reach: number, width: number, height: number): Uint8Array {
  const { grid, open } = maze;
  const light = new Float32Array(width * height).fill(1);
  const pad = wall + reach * 4;
  const TAU = 2 * Math.PI;
  const sinLon = new Float64Array(width);
  const cosLon = new Float64Array(width);
  for (let i = 0; i < width; i++) {
    const lon = ((i + 0.5) / width - 0.5) * TAU;
    sinLon[i] = Math.sin(lon);
    cosLon[i] = Math.cos(lon);
  }

  // Each wall shades only the texels near it, so walk those rather than
  // testing every wall from every texel.
  grid.edges.forEach((edge, e) => {
    if (open[e]) return;
    const arc = makeArc(grid.points[edge.a], grid.points[edge.b]);
    const [nx, ny, nz] = arc.normal;
    const [fx, fy, fz] = arc.from;
    const [tx, ty, tz] = arc.to;
    const [ax, ay, az] = cross(arc.normal, arc.from);
    let tMin = Infinity;
    let tMax = -Infinity;
    const lons: number[] = [];
    for (let k = 0; k <= 8; k++) {
      const t = (arc.angle * k) / 8;
      const along = cross(arc.normal, arc.from);
      const p = normalize([
        arc.from[0] * Math.cos(t) + along[0] * Math.sin(t),
        arc.from[1] * Math.cos(t) + along[1] * Math.sin(t),
        arc.from[2] * Math.cos(t) + along[2] * Math.sin(t),
      ]);
      const theta = Math.acos(Math.max(-1, Math.min(1, p[1])));
      tMin = Math.min(tMin, theta);
      tMax = Math.max(tMax, theta);
      lons.push(Math.atan2(p[0], p[2]));
    }
    // Unwrap the longitudes so a wall across the seam is one span.
    for (let k = 1; k < lons.length; k++) {
      while (lons[k] - lons[k - 1] > Math.PI) lons[k] -= TAU;
      while (lons[k] - lons[k - 1] < -Math.PI) lons[k] += TAU;
    }
    const lonMin = Math.min(...lons);
    const lonMax = Math.max(...lons);
    const j0 = Math.max(0, Math.floor(((tMin - pad) / Math.PI) * height));
    const j1 = Math.min(height - 1, Math.ceil(((tMax + pad) / Math.PI) * height));
    for (let j = j0; j <= j1; j++) {
      const theta = ((j + 0.5) / height) * Math.PI;
      const st = Math.sin(theta);
      const ct = Math.cos(theta);
      const lonPad = pad / Math.max(st, 0.02);
      let i0: number;
      let i1: number;
      if (lonMax - lonMin + 2 * lonPad >= TAU) {
        i0 = 0;
        i1 = width - 1;
      } else {
        i0 = Math.floor(((lonMin - lonPad) / TAU + 0.5) * width);
        i1 = Math.ceil(((lonMax + lonPad) / TAU + 0.5) * width);
      }
      for (let ii = i0; ii <= i1; ii++) {
        const i = ((ii % width) + width) % width;
        // The texel's direction, and the nearest point of the wall's arc to
        // it, worked inline: this loop runs a few hundred thousand times.
        const ux = st * sinLon[i];
        const uy = ct;
        const uz = st * cosLon[i];
        const side = ux * nx + uy * ny + uz * nz;
        const qx = ux - nx * side;
        const qy = uy - ny * side;
        const qz = uz - nz * side;
        const t = Math.atan2(qx * ax + qy * ay + qz * az, qx * fx + qy * fy + qz * fz);
        let cx: number;
        let cy: number;
        let cz: number;
        if (t >= 0 && t <= arc.angle) {
          const l = Math.hypot(qx, qy, qz) || 1;
          cx = qx / l;
          cy = qy / l;
          cz = qz / l;
        } else if (ux * fx + uy * fy + uz * fz > ux * tx + uy * ty + uz * tz) {
          cx = fx;
          cy = fy;
          cz = fz;
        } else {
          cx = tx;
          cy = ty;
          cz = tz;
        }
        const d = ux * cx + uy * cy + uz * cz;
        const clearance = Math.acos(d > 1 ? 1 : d) - wall;
        if (clearance > pad) continue;
        light[j * width + i] *= 1 - 0.5 * Math.exp(-(clearance > 0 ? clearance : 0) / reach);
      }
    }
  });

  const out = new Uint8Array(width * height);
  for (let k = 0; k < out.length; k++) out[k] = Math.round(Math.max(0.3, light[k]) * 255);
  return out;
}
