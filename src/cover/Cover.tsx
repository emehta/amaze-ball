"use client";

import { useEffect, useRef } from "react";
import { LEVELS } from "@/components/amaze-ball/levels";
import { createStage } from "@/cover/stage";

/**
 * The project cover's stage, COVER_WIDTH by COVER_HEIGHT CSS pixels: the
 * renderer loads this page, calls `window.STAGE.seek(frame)` and
 * screenshots each frame. Square since 7 Oct 2026, the shape of the CHNG
 * Cam card beside it on the site (the owner: the 4:5 card ran "so long").
 */
export const COVER_WIDTH = 800;
export const COVER_HEIGHT = 800;
/** The level's name: how far its foot stands above the bottom of the frame. */
const LABEL_BOTTOM = 56;
export default function Cover() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const labelRefs = useRef<(HTMLSpanElement | null)[]>([]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const stage = createStage(canvas, labelRefs.current.filter((l): l is HTMLSpanElement => l !== null));
    const params = new URLSearchParams(window.location.search);
    stage.seek(Number(params.get("frame") ?? 0));
    (window as unknown as { STAGE: unknown }).STAGE = { ...stage, ready: true };
  }, []);

  return (
    <div
      style={{
        position: "fixed",
        left: 0,
        top: 0,
        width: COVER_WIDTH,
        height: COVER_HEIGHT,
        overflow: "hidden",
        background: "#0b0b0c",
        fontFamily: '-apple-system, BlinkMacSystemFont, "SF Pro Display", "Helvetica Neue", Arial, sans-serif',
      }}
    >
      <canvas ref={canvasRef} style={{ position: "absolute", inset: 0, width: COVER_WIDTH, height: COVER_HEIGHT, display: "block" }} />
      {LEVELS.map((level, i) => (
        <span
          key={level.id}
          ref={(el) => {
            labelRefs.current[i] = el;
          }}
          style={{
            position: "absolute",
            left: 0,
            right: 0,
            bottom: LABEL_BOTTOM,
            textAlign: "center",
            fontSize: 30,
            fontWeight: 600,
            letterSpacing: "0.34em",
            textIndent: "0.34em",
            textTransform: "uppercase",
            color: "rgba(255, 255, 255, 0.72)",
            opacity: 0,
          }}
        >
          {level.name}
        </span>
      ))}
    </div>
  );
}
