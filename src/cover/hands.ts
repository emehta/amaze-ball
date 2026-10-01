import type { Hands } from "@/cover/choreography";

/**
 * How each ball is played in the cover film, found by scripts/plan-cover.mjs
 * (a search over the hand's moves, through the game's own physics) and
 * written here by it. Run it again whenever a level's maze or the physics
 * changes; scripts/cover.test.mjs fails until then.
 */
export const HANDS: Hands = {
  easy: { arrival: { turn: 0, tip: 30 }, moves: [{ axis: "twist", degrees: -45 }, { axis: "twist", degrees: -25 }, { axis: "tip", degrees: -65 }, { axis: "twist", degrees: 25 }], hole: 24 },
  medium: { arrival: { turn: 270, tip: 0 }, moves: [{ axis: "tip", degrees: -65 }, { axis: "turn", degrees: -65 }, { axis: "tip", degrees: -45 }], hole: 85 },
  hard: { arrival: { turn: 300, tip: -30 }, moves: [{ axis: "tip", degrees: -25 }, { axis: "twist", degrees: 65 }, { axis: "turn", degrees: 65 }], hole: 133 },
  expert: { arrival: { turn: 0, tip: 0 }, moves: [{ axis: "twist", degrees: 45 }, { axis: "twist", degrees: 65 }, { axis: "twist", degrees: -65 }], hole: 195 },
};
