/**
 * Whose a key press is. The page's shortcuts and the sphere's arrow keys
 * both listen on the window, and must leave alone keys meant for whatever
 * has the focus: text being typed, and the arrows a radio group or similar
 * control moves its selection with.
 */

/** Text being typed: every key is the field's. */
export function isTextEntry(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && (/^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName) || target.isContentEditable);
}

/** Roles whose arrow keys move within the control (ARIA authoring practices). */
const ARROW_ROLES = new Set(["radio", "radiogroup", "slider", "listbox", "option", "menu", "menuitem", "tab", "tablist", "spinbutton"]);

/** A control that uses the arrow keys itself. */
export function ownsArrowKeys(target: EventTarget | null): boolean {
  if (isTextEntry(target)) return true;
  if (!(target instanceof HTMLElement)) return false;
  const role = target.getAttribute("role") ?? target.closest("[role]")?.getAttribute("role") ?? "";
  return ARROW_ROLES.has(role);
}

/** Space presses a focused button or link, so there it is not a shortcut. */
export function spacePresses(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && /^(BUTTON|A|SUMMARY)$/.test(target.tagName);
}
