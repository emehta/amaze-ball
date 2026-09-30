import { generateMaze } from "@/components/amaze-ball/maze";
import { buildCourse } from "@/components/amaze-ball/physics";
import { coreShading } from "@/components/amaze-ball/shading";

/**
 * Bakes a maze's core shading off the main thread: 70 to 80 ms on a
 * desktop, three or four times that on a phone, which as part of a level
 * switch froze the page. The map goes back transferred, not copied.
 */
type Ask = { id: number; n: number; seed: number };

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<Ask>) => void) | null;
  postMessage(message: { id: number; data: Uint8Array }, transfer: Transferable[]): void;
};

scope.onmessage = (event) => {
  const { id, n, seed } = event.data;
  const maze = generateMaze(n, seed);
  const data = coreShading(maze, buildCourse(maze));
  scope.postMessage({ id, data }, [data.buffer]);
};
