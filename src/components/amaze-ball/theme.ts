/**
 * Light and dark. The choice is the player's, stored with the rest of the
 * game's memory; until they make one, it follows the system.
 *
 * The page's first frame must already be the right colour, before any of
 * the game's code has loaded, so `prepaintScript` is inlined into the page
 * and read by the browser as it parses: it marks `<html>` with the theme,
 * which the stylesheet reads, and paints `<html>`, the body and the
 * browser's bars the backdrop colour.
 */
export type Theme = "light" | "dark";

export const THEME_ATTRIBUTE = "data-amaze-theme";

/** The backdrop at the middle of the page, for the browser's bars and the first frame. */
export const BACKDROP: Record<Theme, string> = { light: "#f1efeb", dark: "#121214" };

export const STORAGE_KEY = "amaze-ball:v1";

export function systemTheme(): Theme {
  try {
    return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  } catch {
    return "light";
  }
}

export const prepaintScript = `(() => {
  try {
    const root = document.documentElement;
    let theme = null;
    try {
      theme = JSON.parse(localStorage.getItem(${JSON.stringify(STORAGE_KEY)}) || "{}").theme;
    } catch {}
    if (theme !== "light" && theme !== "dark") {
      theme = matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
    }
    const colour = theme === "dark" ? ${JSON.stringify(BACKDROP.dark)} : ${JSON.stringify(BACKDROP.light)};
    root.setAttribute(${JSON.stringify(THEME_ATTRIBUTE)}, theme);
    root.style.backgroundColor = colour;
    root.style.colorScheme = theme;
    // Safari tints its bars from the body, others from theme-color.
    if (document.body) document.body.style.backgroundColor = colour;
    let meta = document.querySelector('meta[name="theme-color"][data-amaze-ball]');
    if (!meta) {
      meta = document.createElement("meta");
      meta.setAttribute("name", "theme-color");
      meta.setAttribute("data-amaze-ball", "");
      document.head.appendChild(meta);
    }
    meta.setAttribute("content", colour);
  } catch {}
})();`;
