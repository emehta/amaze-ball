"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowCounterClockwise, Moon, Shuffle, SpeakerHigh, SpeakerSlash, Sun } from "@phosphor-icons/react";
import type { Game } from "@/components/amaze-ball/game";
import type { LevelId } from "@/components/amaze-ball/levels";
import type { Theme } from "@/components/amaze-ball/theme";
import { createGame } from "@/components/amaze-ball/game";
import { LEVELS, levelById } from "@/components/amaze-ball/levels";
import { bestKey, formatTime, readStored, writeStored } from "@/components/amaze-ball/store";
import { BACKDROP, systemTheme, THEME_ATTRIBUTE } from "@/components/amaze-ball/theme";
import styles from "@/components/amaze-ball/AmazeBall.module.css";

export const APP_NAME = "Amaze Ball";

type Status = "ready" | "playing" | "solved";

/**
 * The game's page: the sphere filling the window, and around it only what a
 * player needs, the level, the clock, and three buttons.
 *
 * Rendered in the browser only (see AmazeBallLoader), so what is stored can
 * be read as the page starts rather than after a first frame without it.
 */
export default function AmazeBall() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const gameRef = useRef<Game | null>(null);
  const clockRef = useRef<HTMLSpanElement | null>(null);
  const secondsRef = useRef(0);

  const [initial] = useState(readStored);
  const [levelId, setLevelId] = useState<LevelId>(initial.level);
  const [seeds, setSeeds] = useState(initial.seeds);
  const [best, setBest] = useState(initial.best);
  const [muted, setMuted] = useState(initial.muted);
  const [played, setPlayed] = useState(initial.played);
  const [themeChoice, setThemeChoice] = useState<Theme | null>(initial.theme);
  const [system, setSystem] = useState<Theme>(systemTheme);
  const theme = themeChoice ?? system;
  const [status, setStatus] = useState<Status>("ready");
  const [result, setResult] = useState<{ seconds: number; record: boolean } | null>(null);
  const [holeHint, setHoleHint] = useState(false);
  const [soundLocked, setSoundLocked] = useState(false);
  const [touch] = useState(() => window.matchMedia("(pointer: coarse)").matches);
  // Safari is the one browser that reports a trackpad twist to a page.
  const [trackpadTwist] = useState(() => "GestureEvent" in window);

  const level = levelById(levelId);
  const seed = seeds[levelId];
  const key = bestKey(levelId, seed);
  const bestHere = best[key];
  const keyRef = useRef(key);
  const bestRef = useRef(best);

  useEffect(() => {
    keyRef.current = key;
    bestRef.current = best;
  }, [key, best]);

  useEffect(() => {
    writeStored({ level: levelId, seeds, best, muted, played, theme: themeChoice });
  }, [levelId, seeds, best, muted, played, themeChoice]);

  // Until a choice is made, follow the system as it changes.
  useEffect(() => {
    const query = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = () => setSystem(query.matches ? "dark" : "light");
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let game: Game;
    try {
      game = createGame(canvas, {
        onStart() {
          setStatus("playing");
          setPlayed(true);
        },
        onTick(seconds) {
          secondsRef.current = seconds;
          if (clockRef.current) clockRef.current.textContent = formatTime(seconds);
        },
        onHoleHint(show) {
          setHoleHint(show);
        },
        onSoundLocked(locked) {
          setSoundLocked(locked);
        },
        onSolved() {
          const seconds = secondsRef.current;
          const previous = bestRef.current[keyRef.current];
          const record = previous === undefined || seconds < previous;
          if (record) setBest((b) => ({ ...b, [keyRef.current]: seconds }));
          setResult({ seconds, record: record && previous !== undefined });
          setStatus("solved");
        },
      });
    } catch {
      // No WebGL: the fallback message below says so.
      canvas.dataset.failed = "true";
      return;
    }
    gameRef.current = game;
    return () => {
      game.dispose();
      gameRef.current = null;
    };
  }, []);

  useEffect(() => {
    gameRef.current?.load(level, seed);
    secondsRef.current = 0;
    if (clockRef.current) clockRef.current.textContent = formatTime(0);
  }, [level, seed]);

  useEffect(() => {
    gameRef.current?.setMuted(muted);
  }, [muted]);

  // The theme on <html> (which the stylesheet reads), the page and the
  // browser's bars in its backdrop colour, and the scene lit to match.
  useEffect(() => {
    const root = document.documentElement;
    root.setAttribute(THEME_ATTRIBUTE, theme);
    root.style.backgroundColor = BACKDROP[theme];
    root.style.colorScheme = theme;
    document.body.style.backgroundColor = BACKDROP[theme];
    let meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"][data-amaze-ball]');
    if (!meta) {
      meta = document.createElement("meta");
      meta.name = "theme-color";
      meta.dataset.amazeBall = "";
      document.head.append(meta);
    }
    meta.content = BACKDROP[theme];
    gameRef.current?.setTheme(theme);
  }, [theme]);

  useEffect(
    () => () => {
      const root = document.documentElement;
      root.removeAttribute(THEME_ATTRIBUTE);
      root.style.removeProperty("background-color");
      root.style.removeProperty("color-scheme");
      document.body.style.removeProperty("background-color");
      document.querySelector('meta[name="theme-color"][data-amaze-ball]')?.remove();
    },
    [],
  );

  const resetClock = () => {
    secondsRef.current = 0;
    if (clockRef.current) clockRef.current.textContent = formatTime(0);
    setStatus("ready");
    setResult(null);
    setHoleHint(false);
  };

  const restart = () => {
    gameRef.current?.restart();
    resetClock();
  };

  const chooseLevel = (id: LevelId) => {
    if (id === levelId) return;
    resetClock();
    setLevelId(id);
  };

  const newMaze = () => {
    resetClock();
    setSeeds((s) => ({ ...s, [levelId]: Math.floor(Math.random() * 1_000_000) }));
  };

  const next = LEVELS[LEVELS.findIndex((l) => l.id === levelId) + 1];

  return (
    <main className={styles.root}>
      <canvas
        ref={canvasRef}
        className={styles.canvas}
        aria-label={`${APP_NAME}: the ${level.name} maze, inside a clear ball. Drag to turn it, or use the arrow keys, and Q and E to twist.`}
      />
      <p className={styles.noWebgl}>This game needs WebGL, which this browser has turned off.</p>

      <header className={styles.top}>
        <h1 className={styles.title}>{APP_NAME}</h1>
        <div className={styles.clock} aria-live="off">
          <span ref={clockRef} className={styles.time}>
            {formatTime(0)}
          </span>
          <span className={styles.best}>{bestHere !== undefined ? `Best ${formatTime(bestHere)}` : " "}</span>
        </div>
      </header>

      <div className={styles.hintArea} aria-live="polite">
        {holeHint ? (
          <p className={styles.hint}>Turn the hole upward to drop the ball in</p>
        ) : !played && status === "ready" ? (
          touch ? (
            <p className={styles.hint}>
              Drag to turn the ball, two fingers to twist
              <span className={styles.hintSub}>Roll the steel ball from the ring to the hole</span>
            </p>
          ) : (
            <p className={styles.hint}>
              Scroll with two fingers to turn the ball, or drag it
              <span className={styles.hintSub}>
                {trackpadTwist ? "Twist two fingers to twist it." : "Shift and scroll to twist it."} Roll the steel ball from the ring to the hole.
              </span>
            </p>
          )
        ) : soundLocked ? (
          <p className={styles.hint}>Click once to hear it</p>
        ) : null}
      </div>

      <footer className={styles.bottom}>
        <div className={styles.levels} role="radiogroup" aria-label="Level">
          {LEVELS.map((l) => (
            <button
              key={l.id}
              type="button"
              role="radio"
              aria-checked={l.id === levelId}
              className={styles.level}
              data-active={l.id === levelId}
              onClick={() => chooseLevel(l.id)}
            >
              <span className={styles.dot} style={{ background: l.color }} aria-hidden="true" />
              {l.name}
            </button>
          ))}
        </div>
        <div className={styles.actions}>
          <button type="button" className={styles.icon} onClick={restart} aria-label="Start again" title="Start again">
            <ArrowCounterClockwise size={18} weight="bold" />
          </button>
          <button type="button" className={styles.icon} onClick={newMaze} aria-label="New maze" title="New maze">
            <Shuffle size={18} weight="bold" />
          </button>
          <button
            type="button"
            className={styles.icon}
            onClick={() => setMuted((m) => !m)}
            aria-label={muted ? "Turn sound on" : "Turn sound off"}
            aria-pressed={!muted}
            title={muted ? "Sound off" : "Sound on"}
          >
            {muted ? <SpeakerSlash size={18} weight="bold" /> : <SpeakerHigh size={18} weight="bold" />}
          </button>
          <button
            type="button"
            role="switch"
            aria-checked={theme === "dark"}
            aria-label="Dark mode"
            title={theme === "dark" ? "Dark" : "Light"}
            className={styles.switch}
            onClick={() => setThemeChoice(theme === "dark" ? "light" : "dark")}
          >
            <span className={styles.switchEnd} data-end="light" aria-hidden="true">
              <Sun size={16} weight="bold" />
            </span>
            <span className={styles.switchEnd} data-end="dark" aria-hidden="true">
              <Moon size={16} weight="bold" />
            </span>
            <span className={styles.knob} aria-hidden="true">
              {theme === "dark" ? <Moon size={16} weight="fill" /> : <Sun size={16} weight="fill" />}
            </span>
          </button>
        </div>
      </footer>

      {status === "solved" && result ? (
        <div className={styles.solvedLayer}>
          <section className={styles.solved} aria-live="assertive" aria-label="Solved">
            <p className={styles.solvedLabel}>{result.record ? "New best" : "Solved"}</p>
            <p className={styles.solvedTime}>{formatTime(result.seconds)}</p>
            <p className={styles.solvedBest}>
              {level.name}
              {bestHere !== undefined && bestHere < result.seconds ? ` · Best ${formatTime(bestHere)}` : ""}
            </p>
            <div className={styles.solvedActions}>
              <button type="button" className={styles.secondary} onClick={restart}>
                Play again
              </button>
              {next ? (
                <button type="button" className={styles.primary} onClick={() => chooseLevel(next.id)}>
                  {next.name}
                </button>
              ) : (
                <button type="button" className={styles.primary} onClick={newMaze}>
                  New maze
                </button>
              )}
            </div>
          </section>
        </div>
      ) : null}
    </main>
  );
}
