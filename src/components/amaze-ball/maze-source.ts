import type { Level } from "@/components/amaze-ball/levels";
import type { MazePlan, PlanReply, PlanRequest, ReadyMaze } from "@/components/amaze-ball/maze-plan";
import { planMaze, readyMaze } from "@/components/amaze-ball/maze-plan";

/**
 * Where the game gets its mazes. Growing a maze, choosing its start and hole
 * for the level's difficulty and baking its core's shading take a Web
 * Worker, so none of it blocks the page, and a small cache keeps the result,
 * so a maze already seen, or asked for ahead of time, comes back at once.
 * Where there is no worker (an old browser, or Node in the tests), the same
 * work is done on the main thread instead, a turn of the event loop later.
 */
export type MazeSource = {
  /** A level's maze `seed`: the same promise for the same maze. */
  get(level: Level, seed: number): Promise<ReadyMaze>;
  dispose(): void;
};

/** Mazes kept: the four levels and a few new mazes, about 300 KB each. */
const KEEP = 8;

export function createMazeSource(): MazeSource {
  const cache = new Map<string, Promise<ReadyMaze>>();
  const waiting = new Map<number, { request: PlanRequest; resolve(plan: MazePlan): void; reject(error: Error): void }>();
  let worker: Worker | null | undefined;
  let next = 0;

  const planHere = (request: PlanRequest) =>
    new Promise<MazePlan>((resolve, reject) => {
      setTimeout(() => {
        try {
          resolve(planMaze(request.n, request.seed, request.difficulty));
        } catch (error) {
          reject(error instanceof Error ? error : new Error(String(error)));
        }
      }, 0);
    });

  // A worker that cannot start, or fails: plan here, now and from now on.
  const giveUpOnWorker = () => {
    worker?.terminate();
    worker = null;
    for (const [id, ask] of waiting) {
      waiting.delete(id);
      planHere(ask.request).then(ask.resolve, ask.reject);
    }
  };

  const start = () => {
    try {
      worker = new Worker(new URL("./maze.worker.ts", import.meta.url), { type: "module" });
      worker.onmessage = (event: MessageEvent<PlanReply>) => {
        const reply = event.data;
        const ask = waiting.get(reply.id);
        if (!ask) return;
        waiting.delete(reply.id);
        if ("plan" in reply) ask.resolve(reply.plan);
        else ask.reject(new Error(reply.error));
      };
      worker.onerror = giveUpOnWorker;
      worker.onmessageerror = giveUpOnWorker;
    } catch {
      worker = null;
    }
  };

  const plan = (request: PlanRequest) => {
    if (worker === undefined) start();
    if (!worker) return planHere(request);
    return new Promise<MazePlan>((resolve, reject) => {
      waiting.set(request.id, { request, resolve, reject });
      worker?.postMessage(request);
    });
  };

  return {
    get(level, seed) {
      const key = `${level.id}:${seed}`;
      const known = cache.get(key);
      if (known) {
        // Most recently used last, so the oldest is the one let go.
        cache.delete(key);
        cache.set(key, known);
        return known;
      }
      const ready = plan({ id: ++next, n: level.n, seed, difficulty: level.difficulty }).then((p) => readyMaze(level.n, p));
      // A maze that failed is not kept: asked for again, it is tried again.
      ready.catch(() => {
        if (cache.get(key) === ready) cache.delete(key);
      });
      cache.set(key, ready);
      while (cache.size > KEEP) cache.delete(cache.keys().next().value as string);
      return ready;
    },
    dispose() {
      worker?.terminate();
      worker = null;
      waiting.clear();
      cache.clear();
    },
  };
}
