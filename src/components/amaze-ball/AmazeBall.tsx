"use client";

import type { ReactNode } from "react";
import { useEffect, useRef, useState } from "react";
import { ArrowCounterClockwise, Moon, Pause, Play, Shuffle, SpeakerHigh, SpeakerSlash, Sun } from "@phosphor-icons/react";
import type { Game } from "@/components/amaze-ball/game";
import type { LevelId } from "@/components/amaze-ball/levels";
import type { Theme } from "@/components/amaze-ball/theme";
import { createGame } from "@/components/amaze-ball/game";
import { LEVELS, levelById } from "@/components/amaze-ball/levels";
import { bestKey, formatTime, readStored, writeStored } from "@/components/amaze-ball/store";
import { BACKDROP, systemTheme, THEME_ATTRIBUTE } from "@/components/amaze-ball/theme";
import styles from "@/components/amaze-ball/AmazeBall.module.css";

export const APP_NAME = "Amaze Ball";

type Status = "ready" | "playing" | "paused" | "solved";

/** Where a key is text being typed, not a shortcut. */
const typing = (target: EventTarget | null) =>
  target instanceof HTMLElement && (/^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName) || target.isContentEditable);

/** Space already presses a focused button or link; it is a shortcut only elsewhere. */
const pressesControl = (target: EventTarget | null) => target instanceof HTMLElement && /^(BUTTON|A)$/.test(target.tagName);

/**
 * A modal card over the game. Focus moves into it when it opens (to the
 * control marked `data-autofocus`), stays in it while open, and goes back
 * to where it was when it closes.
 */
function Dialog({ label, children }: { label: string; children: ReactNode }) {
  const ref = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    ref.current?.querySelector<HTMLElement>("[data-autofocus]")?.focus();
    return () => opener?.focus();
  }, []);

  const keepFocus = (event: React.KeyboardEvent) => {
    if (event.key !== "Tab" || !ref.current) return;
    const stops = [...ref.current.querySelectorAll<HTMLElement>("button:not([disabled])")];
    if (stops.length === 0) return;
    const first = stops[0];
    const last = stops[stops.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };

  return (
    <div className={styles.dialogLayer}>
      <section ref={ref} className={styles.dialog} role="dialog" aria-modal="true" aria-label={label} onKeyDown={keepFocus}>
        {children}
      </section>
    </div>
  );
}

/**
 * The game's page: the sphere filling the window, and around it only what a
 * player needs: the clock and its pause and reset, the level, and the
 * buttons for a new maze, the sound and light or dark.
 *
 * Rendered in the browser only (see AmazeBallLoader), so what is stored can
 * be read as the page starts rather than after a first frame without it.
 */
export default function AmazeBall() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const gameRef = useRef<Game | null>(null);
  const clockRef = useRef<HTMLSpanElement | null>(null);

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
  const [pausedAt, setPausedAt] = useState(0);
  const [holeHint, setHoleHint] = useState(false);
  const [soundLocked, setSoundLocked] = useState(false);
  const [touch] = useState(() => window.matchMedia("(pointer: coarse)").matches);
  // Safari is the one browser that reports a trackpad twist to a page.
  const [trackpadTwist] = useState(() => "GestureEvent" in window);
  const secondsRef = useRef(0);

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
        onPaused() {
          setPausedAt(secondsRef.current);
          setStatus("paused");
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
        onSolved(seconds) {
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
  }, [level, seed]);

  useEffect(() => {
    gameRef.current?.setMuted(muted);
  }, [muted]);

  // The clock reads nothing whenever a run has not begun.
  useEffect(() => {
    if (status !== "ready") return;
    secondsRef.current = 0;
    if (clockRef.current) clockRef.current.textContent = formatTime(0);
  }, [status, level, seed]);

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

  const toReady = () => {
    setStatus("ready");
    setResult(null);
    setHoleHint(false);
  };

  const reset = () => {
    gameRef.current?.restart();
    toReady();
  };

  const pause = () => {
    if (status !== "playing") return;
    gameRef.current?.pause();
    setPausedAt(secondsRef.current);
    setStatus("paused");
  };

  const resume = () => {
    if (status !== "paused") return;
    gameRef.current?.resume();
    setStatus("playing");
  };

  const chooseLevel = (id: LevelId) => {
    if (id === levelId) return;
    toReady();
    setLevelId(id);
  };

  const newMaze = () => {
    toReady();
    setSeeds((s) => ({ ...s, [levelId]: Math.floor(Math.random() * 1_000_000) }));
  };

  // P or Space pauses and resumes, Escape pauses (or resumes), R resets.
  const keyActions = useRef({ pause, resume, reset, status });
  useEffect(() => {
    keyActions.current = { pause, resume, reset, status };
  });
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey || event.repeat || typing(event.target)) return;
      const { pause: p, resume: r, reset: back, status: now } = keyActions.current;
      const key = event.key.toLowerCase();
      if (key === "escape" || key === "p" || (key === " " && !pressesControl(event.target))) {
        if (now === "playing") p();
        else if (now === "paused") r();
        else return;
        event.preventDefault();
      } else if (key === "r" && now !== "ready") {
        back();
        event.preventDefault();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const next = LEVELS[LEVELS.findIndex((l) => l.id === levelId) + 1];
  const running = status === "playing" || status === "paused";

  return (
    <main className={styles.root}>
      <canvas
        ref={canvasRef}
        className={styles.canvas}
        data-paused={status === "paused"}
        aria-label={`${APP_NAME}: the ${level.name} maze, inside a clear ball. Scroll or drag to turn it, or use the arrow keys, and Q and E to twist. P pauses, R resets.`}
      />
      <p className={styles.noWebgl}>This game needs WebGL, which this browser has turned off.</p>

      <header className={styles.top}>
        <h1 className={styles.title}>{APP_NAME}</h1>
        <div className={styles.timer}>
          <div className={styles.timerButtons}>
            <button
              type="button"
              className={styles.small}
              onClick={status === "paused" ? resume : pause}
              disabled={!running}
              aria-label={status === "paused" ? "Resume" : "Pause"}
              title={status === "paused" ? "Resume (P)" : "Pause (P)"}
            >
              {status === "paused" ? <Play size={15} weight="fill" /> : <Pause size={15} weight="fill" />}
            </button>
            <button
              type="button"
              className={styles.small}
              onClick={reset}
              disabled={status === "ready"}
              aria-label="Reset: the ball back to the start and the clock to nothing"
              title="Reset (R)"
            >
              <ArrowCounterClockwise size={15} weight="bold" />
            </button>
          </div>
          <div className={styles.clock} aria-live="off">
            <span ref={clockRef} className={styles.time} data-paused={status === "paused"}>
              {formatTime(0)}
            </span>
            <span className={styles.best}>{bestHere !== undefined ? `Best ${formatTime(bestHere)}` : " "}</span>
          </div>
        </div>
      </header>

      <div className={styles.hintArea} aria-live="polite">
        {status === "paused" ? null : holeHint ? (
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
          <p className={styles.hint}>{touch ? "Tap once to hear it" : "Click once to hear it"}</p>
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

      {status === "paused" ? (
        <Dialog label="Paused">
          <p className={styles.dialogLabel}>Paused</p>
          <p className={styles.dialogTime}>{formatTime(pausedAt)}</p>
          <p className={styles.dialogNote}>{level.name}</p>
          <div className={styles.dialogActions}>
            <button type="button" className={styles.secondary} onClick={reset}>
              Reset
            </button>
            <button type="button" className={styles.primary} onClick={resume} data-autofocus>
              Resume
            </button>
          </div>
        </Dialog>
      ) : null}

      {status === "solved" && result ? (
        <Dialog label="Solved">
          <p className={styles.dialogLabel}>{result.record ? "New best" : "Solved"}</p>
          <p className={styles.dialogTime}>{formatTime(result.seconds)}</p>
          <p className={styles.dialogNote}>
            {level.name}
            {bestHere !== undefined && bestHere < result.seconds ? ` · Best ${formatTime(bestHere)}` : ""}
          </p>
          <div className={styles.dialogActions}>
            <button type="button" className={styles.secondary} onClick={reset}>
              Play again
            </button>
            {next ? (
              <button type="button" className={styles.primary} onClick={() => chooseLevel(next.id)} data-autofocus>
                {next.name}
              </button>
            ) : (
              <button type="button" className={styles.primary} onClick={newMaze} data-autofocus>
                New maze
              </button>
            )}
          </div>
        </Dialog>
      ) : null}
    </main>
  );
}
