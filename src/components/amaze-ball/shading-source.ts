import { generateMaze } from "@/components/amaze-ball/maze";
import { buildCourse } from "@/components/amaze-ball/physics";
import { coreShading } from "@/components/amaze-ball/shading";

/**
 * Where the game gets a maze's core shading: from a Web Worker, so baking
 * one never blocks the page, and from a small cache, so a maze already
 * seen, or asked for ahead of time, comes back at once. Where there is no
 * worker (an old browser, or Node in the tests), it bakes on the main
 * thread instead, a turn of the event loop later.
 */
export type ShadingSource = {
  /** The shading for maze `seed` on an `n`-cell grid; the same promise for the same maze. */
  get(n: number, seed: number): Promise<Uint8Array>;
  dispose(): void;
};

/** Mazes kept: the four levels and a few new mazes, about 300 KB each. */
const KEEP = 8;

export function createShadingSource(): ShadingSource {
  const cache = new Map<string, Promise<Uint8Array>>();
  const waiting = new Map<number, { n: number; seed: number; resolve(data: Uint8Array): void }>();
  let worker: Worker | null | undefined;
  let next = 0;

  const bakeHere = (n: number, seed: number) =>
    new Promise<Uint8Array>((resolve) => {
      setTimeout(() => {
        const maze = generateMaze(n, seed);
        resolve(coreShading(maze, buildCourse(maze)));
      }, 0);
    });

  const start = () => {
    try {
      worker = new Worker(new URL("./occlusion.worker.ts", import.meta.url), { type: "module" });
      worker.onmessage = (event: MessageEvent<{ id: number; data: Uint8Array }>) => {
        const ask = waiting.get(event.data.id);
        waiting.delete(event.data.id);
        ask?.resolve(event.data.data);
      };
      // A worker that cannot start or throws: bake here, now and from now on.
      worker.onerror = () => {
        worker?.terminate();
        worker = null;
        for (const [id, ask] of waiting) {
          waiting.delete(id);
          bakeHere(ask.n, ask.seed).then(ask.resolve);
        }
      };
    } catch {
      worker = null;
    }
  };

  return {
    get(n, seed) {
      const key = `${n}:${seed}`;
      const known = cache.get(key);
      if (known) {
        // Most recently used last, so the oldest is the one let go.
        cache.delete(key);
        cache.set(key, known);
        return known;
      }
      if (worker === undefined) start();
      const baking = worker
        ? new Promise<Uint8Array>((resolve) => {
            const id = ++next;
            waiting.set(id, { n, seed, resolve });
            worker?.postMessage({ id, n, seed });
          })
        : bakeHere(n, seed);
      cache.set(key, baking);
      while (cache.size > KEEP) cache.delete(cache.keys().next().value as string);
      return baking;
    },
    dispose() {
      worker?.terminate();
      worker = null;
      waiting.clear();
      cache.clear();
    },
  };
}
