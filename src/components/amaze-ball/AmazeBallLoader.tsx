"use client";

import dynamic from "next/dynamic";
import styles from "@/components/amaze-ball/AmazeBall.module.css";

/**
 * The game runs in the browser only: it draws with WebGL and reads what this
 * browser remembers, and neither exists on the server. Loading it here also
 * keeps three.js out of every other page's bundle. Until it arrives the page
 * is the game's own backdrop, never the colour of whatever site it sits in.
 */
const AmazeBall = dynamic(() => import("@/components/amaze-ball/AmazeBall"), {
  ssr: false,
  loading: () => <main className={styles.root} aria-busy="true" />,
});

export default function AmazeBallLoader() {
  return <AmazeBall />;
}
