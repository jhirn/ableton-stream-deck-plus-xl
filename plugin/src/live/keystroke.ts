/**
 * Keystrokes into Live, for the few commands its API lacks (Undo History, all plug-in windows, Group for instruments,
 * Take Lanes). Sent with AppleScript through System Events, so macOS asks once for Accessibility /
 * "System & App Protection Override" permission for Stream Deck.
 */
import { execFile } from "node:child_process";

export const NAMED_KEYS: Record<string, string> = {
  "undo-history": "cmd+alt+z",
  "plugin-windows": "cmd+alt+p",
  "group": "cmd+g",
  "take-lanes": "cmd+alt+u",
  "hot-swap": "q",
  "browser": "cmd+alt+b",
  "detail-view": "cmd+alt+l",
  "session-arrangement": "tab",
};

const MODS: Record<string, string> = {
  cmd: "command down", command: "command down", "⌘": "command down",
  alt: "option down", opt: "option down", option: "option down", "⌥": "option down",
  shift: "shift down", "⇧": "shift down", ctrl: "control down", control: "control down", "⌃": "control down",
};
const KEY_CODES: Record<string, number> = { tab: 48, return: 36, enter: 36, esc: 53, escape: 53, space: 49,
  delete: 51, left: 123, right: 124, down: 125, up: 126 };

/** "cmd+alt+z" -> the System Events statement. Throws on an unknown modifier. */
export function appleScriptFor(combo: string): string {
  const spec = NAMED_KEYS[combo] ?? combo;
  const parts = spec.toLowerCase().split("+").map((s) => s.trim()).filter(Boolean);
  const key = parts.pop() ?? "";
  const mods = parts.map((p) => {
    const m = MODS[p];
    if (!m) throw new Error(`unknown modifier: ${p}`);
    return m;
  });
  const using = mods.length ? ` using {${mods.join(", ")}}` : "";
  const press = key in KEY_CODES ? `key code ${KEY_CODES[key]}` : `keystroke "${key.replace(/["\\]/g, "\\$&")}"`;
  return `tell application id "com.ableton.live" to activate\ntell application "System Events" to ${press}${using}`;
}

export function sendKeystroke(combo: string, log: (m: string) => void = () => {}): void {
  let script: string;
  try {
    script = appleScriptFor(combo);
  } catch (e) {
    log(String(e));
    return;
  }
  execFile("osascript", ["-e", script], (err) => {
    if (err) log(`keystroke ${combo} failed (macOS permission for Stream Deck?): ${err.message}`);
  });
}
