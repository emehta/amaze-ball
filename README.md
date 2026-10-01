# Amaze Ball

A maze inside a clear ball. Turn the sphere and roll the steel ball through
the maze, from the ring where it starts to the hole where it ends.

Played at [eshaanm.net/projects/amaze-ball](https://eshaanm.net/projects/amaze-ball).

## Playing it

- **Scroll with two fingers** on a trackpad to turn the sphere: the surface
  follows your fingers, and the system's momentum carries it on after they
  lift.
- **Twist two fingers** on a trackpad to twist it, in Safari. Safari is the
  only browser that reports a trackpad rotation to a web page (its
  non-standard `GestureEvent`); in Chrome and Firefox, **Shift and scroll**
  twists instead.
- **Drag** to turn it with a mouse or a finger. The point under your finger
  or pointer stays under it, so it feels held rather than steered. Let go
  mid-turn and it carries on for a moment.
- **Twist** with two fingers on a phone, or drag with Shift held (or drag
  outside the sphere) on a computer.
- **Keys:** the arrow keys turn it, Q and E twist it.

The line under the buttons says how to turn the ball with what this device
has: a finger on a phone or tablet, and on a computer a drag or a
two-finger scroll, with the twist that browser allows. On a phone turned
sideways the controls stand beside the sphere instead of under it, so the
sphere keeps the height of the screen; the stylesheet places an empty box
for the sphere (`.room`), and the stage fits the sphere to that box.
- **Pause** with the button beside the clock, or P, Space or Escape; the
  clock stops, nothing moves or sounds, and it picks up where it left off.
  Switching to another tab mid-run pauses it too. **Reset** (the button
  beside pause, or R) puts the ball back at the start and the clock to
  nothing, so a best time is always a whole run.

A browser starts sound only on a click, a tap or a key, never on a scroll,
so if you only ever scroll, the game says to click once. On an iPhone the
game claims the "playback" audio session (`navigator.audioSession`, or a
tenth of a second of silence through an `<audio>` element on iOS before
16.4), because Web Audio otherwise plays in the "ambient" session, which the
silent switch mutes.
- The ball drops into the hole only with the hole turned upward, as in the
  real toy. Roll over it with the hole facing down and it rolls on past.

Four levels, after the toy's colours: Easy (red), Medium (orange), Hard
(blue) and Expert (green). Each is one fixed maze until you ask for a new
one; the best time on each maze is kept in this browser. Each level's grid
is finer than the last, and its route longer and less direct:

| Level | Grid | Route | Effort |
| --- | --- | --- | --- |
| Easy | 4 by 4 a face, 96 cells | 10 to 14 cells | 16 to 26 |
| Medium | 5 by 5, 150 cells | 16 to 21 | 36 to 52 |
| Hard | 6 by 6, 216 cells | 22 to 28 | 62 to 86 |
| Expert | 7 by 7, 294 cells | 30 to 38 | 100 to 135 |

Every maze of a level, a new one included, falls inside both ranges (see
How it works for what effort measures).

## How it works

The maze is drawn on a **cube-sphere**: each of a cube's six faces carries
an n by n grid, spaced by equal angles, blown up into a ball. Every grid line
is a straight line on its face, and a straight line seen from the centre is
a great circle, so every wall is an exact arc of a great circle. The maze is
a perfect one (one route between any two cells) grown with a growing-tree
algorithm.

How hard a maze is lies less in its walls than in which two cells are the
start and the hole. The first version used the two farthest apart, and that
route runs through most of the sphere: 79 cells on Medium, 201 on Expert.
Now both are dead ends, chosen for the level by **effort**: the cells a
player rolls through who heads for the hole, trying first whichever opening
leads nearest it, and who sees about 50 degrees round the sphere, so never
rolls into a branch seen to end short of it, plus one for every turn on the
route. A wrong turn counts both ways. Measured like that, the first version
asked 96 on Easy, which played well, 184 on Medium, hard going, and 269 and
518 on Hard and Expert, close to impossible. If a maze's walls join no two
dead ends the way its level asks, it is grown again from a seed of its seed.

The sphere starts with the start facing you and the way out of it running
off to the side and a little uphill, so the ball waits at the ring for your
first turn.

The ball rolls in the gap between the core and the clear shell, which is
just wider than it, so it moves across the sphere and never in or out. The
physics runs in the sphere's own frame, where the walls stand still: turning
the sphere swings gravity round and adds the pull of the turning itself (the
Euler, Coriolis and centrifugal terms), which is what makes the maze slide
under a ball that wants to stay put. A rolling ball accelerates at 5/7 of a
sliding one. Steps are split so the ball never moves more than a fraction of
its radius at once, which is what stops it passing through a wall at speed.

The picture is three.js, lit like a product photograph: a softbox room
reflected in everything, one key light casting real shadows, and occlusion
baked into the core where the walls meet it. The steel ball reflects the
actual maze around it, rendered each frame from where it sits.

Sound is made as it plays (Web Audio): a roll that rises with speed, a tick
off each wall, a clunk into the hole.

## Tests

```bash
npm test
```

Plain `node` asserts, no framework, for what would be wrong without showing
it: that every maze is a perfect one, with dead ends at both ends of its
route, that every maze of a level (150 seeds of each are checked) is as long
and as hard as the level says, and each level harder than the last, that
every gap is wide enough for the ball, that the joined walls sit exactly on
the maze's walls, that the ball never passes through a wall while the sphere
is spun hard for ten simulated minutes, that it waits at the start until the
sphere is turned, and that an autoplayer, turning the sphere at a person's
pace and through the page's own physics, finishes every level and three new
mazes of each. `scripts/autoplay.mjs` runs that player on one maze (a level
and a seed), with a trace:

```bash
TRACE=1 node --import ./scripts/alias-loader.mjs scripts/autoplay.mjs hard 1000
```

## Running it

```bash
npm install
npm run dev
```

| Script | Does |
| --- | --- |
| `npm run dev` | Dev server |
| `npm run build` | Production build |
| `npm start` | Serve the build |
| `npm run lint` | ESLint |
| `npm run typecheck` | `tsc --noEmit` |
| `npm test` | The maze and physics tests |

## Layout

| Path | What it is |
| --- | --- |
| `src/components/amaze-ball/maze.ts` | The cube-sphere grid, the walls, the start and hole chosen by effort, walls as arcs, the occlusion bake |
| `src/components/amaze-ball/physics.ts` | The ball: gravity, the turning frame, walls, the hole; the radii everything is measured in |
| `src/components/amaze-ball/levels.ts` | The four levels and their difficulty, gravity, which way is down |
| `src/components/amaze-ball/start.ts` | How the sphere is turned as a maze begins |
| `src/components/amaze-ball/meshes.ts` | Walls, posts and materials, built to the physics' measurements |
| `src/components/amaze-ball/sphere.ts` | One maze ball: materials made once and repainted per maze, geometry per maze, and the shell |
| `src/components/amaze-ball/stage.ts` | The set: renderer, studio light, the sphere fitted to the page's room for it, floor, the ball's reflection probe, drawing |
| `src/components/amaze-ball/game.ts` | A run: the fixed-step loop, phases, pause, input, sound, what the page is told |
| `src/components/amaze-ball/maze-source.ts`, `maze-plan.ts`, `maze.worker.ts`, `shading.ts` | Mazes made in a Web Worker (grown, measured, the core's shading baked), cached and prefetched |
| `src/components/amaze-ball/controls.ts`, `keys.ts` | Drag, trackpad, twist, throw, keys, and the line under the buttons that names them for this device; whose a key press is |
| `src/components/amaze-ball/sound.ts`, `sound-cues.ts` | The synthesised sounds; when one plays, and how loud |
| `src/components/amaze-ball/stopwatch.ts` | The run's clock, counting only while the game is played |
| `src/components/amaze-ball/studio.ts` | The studio the sphere is lit and reflected in |
| `src/components/amaze-ball/store.ts`, `theme.ts` | What the browser remembers; light and dark, set before the first frame |
| `src/components/amaze-ball/AmazeBall.tsx` | The page: clock, pause and reset, levels, buttons, the cards |

## Performance

Measured on an M1 Pro (Chrome, Metal), Expert level, the whole draw:

| | 2560x1600 | 1280x800 |
| --- | --- | --- |
| A frame | 4.7 ms | 4.8 ms at 2x pixel ratio |
| Switching level (maze already baked) | 16 to 18 ms, no shader compiled | |

A frame is drawn only when something on screen moved, so a paused game or
a ball at rest draws nothing. The steel ball is a plain mirror (a PBR
material had its reflection prefiltered every frame); the shell reflects
rather than refracts (refraction rendered the scene a second time every
frame); materials outlive mazes, so switching level links no shaders; and
the shading bake runs in a worker, so it never blocks the page.

## The project cover

The card for Amaze Ball on eshaanm.net/projects is a 20.8 s loop rendered
from this repo: the four balls in a line on a glossy black table, rolling
one place at a time, right to left. As each comes to rest in a pool of
light, a hand takes it, a few tilts and twists, and the steel ball inside
rolls through its maze by itself: carried up in a pocket, running down a
corridor, round the corners, until it ends in a dead end. That dead end is
its hole; the hand turns it up toward the camera and the ball drops in.
After the green one, the red one rolls in again.

Every moment of the steel ball is the game's own physics, under gravity
straight down. Nothing holds it in place while the maze turns under it,
which is how the first cover was made, and it read as the maze moving
round a ball that never moved.

- `src/cover/hand.ts`: the hand. A move turns the sphere about one of the
  camera's axes (tip, turn or twist), eased in and out, then holds it while
  the ball rolls on; the physics runs every frame of it.
- `src/cover/hands.ts`: how each ball is played (the turn it arrives in,
  the moves, the hole), found by `scripts/plan-cover.mjs`, a beam search
  over moves that prefers the ball rolling through the maze and across the
  picture at once, in view, and needs it dropped into a dead end at least
  three cells on. Run it with `--write` after changing a maze or the
  physics.
- `src/cover/choreography.ts`: every frame as numbers (where each ball
  stands, how it is turned, where its steel ball is), from the hands. Pure,
  and checked by `scripts/cover.test.mjs`: the loop closes without a jump,
  the balls roll rather than slide and never touch, and each steel ball
  rolls at least three cells' width by itself in view, never through a
  wall, and drops only once its hole faces up.
- `src/cover/stage.ts`, at `/cover`: the set, built from the same parts as
  the game (`sphere.ts`), and `window.STAGE.seek(frame)`.
- `scripts/render-cover.mjs <master.mkv> --master` renders every frame in
  headless Chrome on the GPU at twice the card's size into a lossless
  800x1000 master, and `scripts/encode-cover.sh <master.mkv> <out>` makes
  the BT.709 H.264 clip and the WebP still the card uses.

## Where it lives

The same `src/components/amaze-ball` files run inside
[emehta/personal-hub](https://github.com/emehta/personal-hub) at
`/projects/amaze-ball`, the way CHNG Cam does. Change both together.

`package.json` pins `eslint-plugin-react-hooks` to 7.0.1, which is what the
site resolves, so the same files pass the same lint rules in both.
