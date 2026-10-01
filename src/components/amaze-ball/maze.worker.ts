import type { PlanReply, PlanRequest } from "@/components/amaze-ball/maze-plan";
import { planMaze } from "@/components/amaze-ball/maze-plan";

/**
 * Makes mazes off the main thread: growing one and measuring pairs of its
 * dead ends for the level's difficulty takes a few milliseconds on a
 * desktop, and baking its shading 70 to 80; on a phone, three or four times
 * that, which as part of a level switch froze the page. The result goes
 * back transferred, not copied.
 */
const scope = self as unknown as {
  onmessage: ((event: MessageEvent<PlanRequest>) => void) | null;
  postMessage(message: PlanReply, transfer?: Transferable[]): void;
};

scope.onmessage = (event) => {
  const { id, n, seed, difficulty } = event.data;
  try {
    const plan = planMaze(n, seed, difficulty);
    scope.postMessage({ id, plan }, [plan.open.buffer, plan.shading.buffer]);
  } catch (error) {
    scope.postMessage({ id, error: error instanceof Error ? error.message : String(error) });
  }
};
