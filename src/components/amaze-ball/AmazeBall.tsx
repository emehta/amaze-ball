"use client";

import type { KeyboardEvent as ReactKeyboardEvent, ReactNode } from "react";
import { useEffect, useEffectEvent, useRef, useState, useSyncExternalStore } from "react";
import { ArrowCounterClockwise, Moon, Pause, Play, Shuffle, SpeakerHigh, SpeakerSlash, Sun } from "@phosphor-icons/react";
import type { Game } from "@/components/amaze-ball/game";
import type { LevelId } from "@/components/amaze-ball/levels";
import type { Theme } from "@/components/amaze-ball/theme";
import { howToTurn } from "@/components/amaze-ball/controls";
import { createGame } from "@/components/amaze-ball/game";
import { isTextEntry, spacePresses } from "@/components/amaze-ball/keys";
import { LEVELS, levelById, MAZES_VERSION } from "@/components/amaze-ball/levels";
import { bestKey, formatTime, readStored, writeStored } from "@/components/amaze-ball/store";
import { BACKDROP, systemTheme, THEME_ATTRIBUTE } from "@/components/amaze-ball/theme";
import styles from "@/components/amaze-ball/AmazeBall.module.css";

export const APP_NAME = "Amaze Ball";

type Status = "ready" | "playing" | "paused" | "solved";

/** A media query as a store React can read, and follow as it changes. */
function mediaStore(query: string) {
  return {
    subscribe(onChange: () => void) {
      const list = window.matchMedia(query);
      list.addEventListener("change", onChange);
      return () => list.removeEventListener("change", onChange);
    },
    matches: () => window.matchMedia(query).matches,
  };
}

/** The system's light or dark. */
const SCHEME = mediaStore("(prefers-color-scheme: dark)");
const lightOnTheServer = (): Theme => "light";

/** Whether the main pointer is a finger. It can change: a tablet can gain a trackpad. */
const TOUCH = mediaStore("(pointer: coarse)");
const noTouchOnTheServer = () => false;

/**
 * A modal card over the game, as a native <dialog>: shown modal, so the page
 * behind it is inert and Escape cancels it, with the focus on the control
 * marked `data-autofocus`, and back where it was when it closes.
 */
function Dialog({ label, onCancel, children }: { label: string; onCancel(): void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement | null>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (!dialog.open) dialog.showModal();
    dialog.querySelector<HTMLElement>("[data-autofocus]")?.focus();
    return () => {
      if (dialog.open) dialog.close();
      opener?.focus();
    };
  }, []);

  return (
    <dialog
      ref={ref}
      className={styles.dialog}
      aria-label={label}
      onCancel={(event) => {
        event.preventDefault();
        onCancel();
      }}
    >
      {children}
    </dialog>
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
  const roomRef = useRef<HTMLDivElement | null>(null);
  const gameRef = useRef<Game | null>(null);
  const clockRef = useRef<HTMLSpanElement | null>(null);
  const levelRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const secondsRef = useRef(0);

  const [initial] = useState(readStored);
  const [levelId, setLevelId] = useState<LevelId>(initial.level);
  const [seeds, setSeeds] = useState(initial.seeds);
  const [best, setBest] = useState(initial.best);
  const [muted, setMuted] = useState(initial.muted);
  const [played, setPlayed] = useState(initial.played);
  const [themeChoice, setThemeChoice] = useState<Theme | null>(initial.theme);
  const system = useSyncExternalStore(SCHEME.subscribe, systemTheme, lightOnTheServer);
  const theme = themeChoice ?? system;
  const [status, setStatus] = useState<Status>("ready");
  const [result, setResult] = useState<{ seconds: number; record: boolean } | null>(null);
  const [pausedAt, setPausedAt] = useState(0);
  const [holeHint, setHoleHint] = useState(false);
  const [soundLocked, setSoundLocked] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const touch = useSyncExternalStore(TOUCH.subscribe, TOUCH.matches, noTouchOnTheServer);
  // Safari is the one browser that reports a trackpad twist to a page.
  const [trackpadTwist] = useState(() => "GestureEvent" in window);

  const level = levelById(levelId);
  const seed = seeds[levelId];
  const key = bestKey(levelId, seed);
  const bestHere = best[key];

  useEffect(() => {
    writeStored({ mazes: MAZES_VERSION, level: levelId, seeds, best, muted, played, theme: themeChoice });
  }, [levelId, seeds, best, muted, played, themeChoice]);

  // What the game tells the page, reading the page's latest state.
  const onSolved = useEffectEvent((seconds: number) => {
    const previous = best[key];
    const record = previous === undefined || seconds < previous;
    if (record) setBest((b) => ({ ...b, [key]: seconds }));
    setResult({ seconds, record: record && previous !== undefined });
    setStatus("solved");
  });

  useEffect(() => {
    const canvas = canvasRef.current;
    const room = roomRef.current;
    if (!canvas || !room) return;
    let game: Game;
    try {
      game = createGame(canvas, room, {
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
        onHoleHint: setHoleHint,
        onSoundLocked: setSoundLocked,
        onSolved: (seconds) => onSolved(seconds),
        onError: setFailure,
      });
    } catch {
      // No WebGL at all: the stylesheet shows the message under the canvas.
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

  // Every level's maze baked ahead, so switching level never waits.
  useEffect(() => {
    for (const l of LEVELS) gameRef.current?.prefetch(l, seeds[l.id]);
  }, [seeds]);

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

  // The level picker is a radio group: one stop for Tab, and the arrows,
  // Home and End move the choice (and the focus) along it.
  const onLevelKey = (event: ReactKeyboardEvent) => {
    const at = LEVELS.findIndex((l) => l.id === levelId);
    const to =
      event.key === "ArrowRight" || event.key === "ArrowDown"
        ? (at + 1) % LEVELS.length
        : event.key === "ArrowLeft" || event.key === "ArrowUp"
          ? (at - 1 + LEVELS.length) % LEVELS.length
          : event.key === "Home"
            ? 0
            : event.key === "End"
              ? LEVELS.length - 1
              : -1;
    if (to < 0) return;
    event.preventDefault();
    chooseLevel(LEVELS[to].id);
    levelRefs.current[to]?.focus();
  };

  // P or Space pauses and resumes, Escape pauses, R resets. Escape in a card
  // is the card's own (it resumes, or plays again).
  const onKey = useEffectEvent((event: KeyboardEvent) => {
    if (event.metaKey || event.ctrlKey || event.altKey || event.repeat || isTextEntry(event.target)) return;
    const key = event.key.toLowerCase();
    if (key === "escape" && document.querySelector("dialog[open]")) return;
    if (key === "escape" || key === "p" || (key === " " && !spacePresses(event.target))) {
      if (status === "playing") pause();
      else if (status === "paused") resume();
      else return;
      event.preventDefault();
    } else if (key === "r" && status !== "ready") {
      reset();
      event.preventDefault();
    }
  });
  useEffect(() => {
    const listener = (event: KeyboardEvent) => onKey(event);
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, []);

  const next = LEVELS[LEVELS.findIndex((l) => l.id === levelId) + 1];
  const running = status === "playing" || status === "paused";

  return (
    <main className={styles.root}>
      <canvas
        ref={canvasRef}
        className={styles.canvas}
        role="img"
        aria-label={`${APP_NAME}: the ${level.name} maze, inside a clear ball. Scroll or drag to turn it, or use the arrow keys, and Q and E to twist. P pauses, R resets.`}
      />
      <p className={styles.noWebgl}>This game needs WebGL, which this browser has turned off.</p>
      {/* Where the sphere goes, between the controls: the stage fits it to this box. */}
      <div ref={roomRef} className={styles.room} aria-hidden="true" />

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

      <footer className={styles.bottom}>
        {/* Over the buttons, whatever the moment calls for. */}
        <div className={styles.hintArea} aria-live="polite">
          {status === "paused" ? null : holeHint ? (
            <p className={styles.hint}>Turn the hole upward to drop the ball in</p>
          ) : !played && status === "ready" ? (
            <p className={styles.hint}>Roll the steel ball from the ring into the hole</p>
          ) : soundLocked ? (
            <p className={styles.hint}>{touch ? "Tap once to hear it" : "Click once to hear it"}</p>
          ) : null}
        </div>
        <div className={styles.levels} role="radiogroup" aria-label="Level" onKeyDown={onLevelKey}>
          {LEVELS.map((l, i) => (
            <button
              key={l.id}
              ref={(el) => {
                levelRefs.current[i] = el;
              }}
              type="button"
              role="radio"
              aria-checked={l.id === levelId}
              tabIndex={l.id === levelId ? 0 : -1}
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
            aria-label="Sound"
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
        <p className={styles.howTo}>{howToTurn(touch, trackpadTwist)}</p>
      </footer>

      {failure ? (
        // Something the page cannot recover from: in front of everything,
        // and nothing to do but reload.
        // Keyed, each card: in one place in the tree, React would otherwise
        // reuse the open one for the next, and never move the focus to it.
        <Dialog key="stopped" label="Amaze Ball stopped" onCancel={() => {}}>
          <p className={styles.dialogLabel}>Stopped</p>
          <p className={styles.dialogMessage}>{failure}</p>
          <div className={styles.dialogActions}>
            <button type="button" className={styles.primary} onClick={() => window.location.reload()} data-autofocus>
              Reload
            </button>
          </div>
        </Dialog>
      ) : status === "paused" ? (
        <Dialog key="paused" label="Paused" onCancel={resume}>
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
      ) : status === "solved" && result ? (
        <Dialog key="solved" label="Solved" onCancel={reset}>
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
