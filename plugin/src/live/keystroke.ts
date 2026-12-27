/**
 * Keystrokes into Live, for the few commands its API lacks (Undo History, plug-in windows, Group/Wrap in Rack,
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

// ---------------------------------------------------------------------------------------------
// Menu items (Freeze, Flatten, Computer MIDI Keyboard): no API and no default shortcut, so click Live's own menu.
// English menu names; same macOS permission as keystrokes.
// ---------------------------------------------------------------------------------------------
const LIVE_PROCESS = `first application process whose bundle identifier is "com.ableton.live"`;
const quoted = (n: string) => `"${n.replace(/["\\]/g, "\\$&")}"`;
/** "Item", or "Submenu>Item" -> the menu item in the menu `mbi` holds. */
const menuItem = (n: string) => n.split(">").reduce((at, part) => `menu item ${quoted(part)} of menu 1 of ${at}`, "mbi");

/** Click the first of `names` found in any of Live's menus. */
export function clickMenuScript(names: string[]): string {
  return `tell application id "com.ableton.live" to activate
tell application "System Events" to tell (${LIVE_PROCESS})
${names.map((n) => `  repeat with mbi in menu bar items of menu bar 1
    try
      click ${menuItem(n)}
      return "ok"
    end try
  end repeat`).join("\n")}
end tell
return "missing"`;
}

/** "on" / "off" from a menu item's checkmark, "missing" if there's no such item. Doesn't bring Live forward. */
export function menuCheckScript(name: string): string {
  return `tell application "System Events" to tell (${LIVE_PROCESS})
  repeat with mbi in menu bar items of menu bar 1
    try
      set m to value of attribute "AXMenuItemMarkChar" of ${menuItem(name)}
      if m is missing value or m is "" then return "off"
      return "on"
    end try
  end repeat
end tell
return "missing"`;
}

function osa(script: string): Promise<string> {
  return new Promise((resolve, reject) =>
    execFile("osascript", ["-e", script], (err, out) => (err ? reject(err) : resolve(String(out).trim()))));
}

export async function clickMenu(names: string[], log: (m: string) => void = () => {}): Promise<boolean> {
  try {
    const r = await osa(clickMenuScript(names));
    if (r !== "ok") log(`menu item not found: ${names.join(" / ")}`);
    return r === "ok";
  } catch (e) {
    log(`menu click failed (macOS permission for Stream Deck?): ${String(e)}`);
    return false;
  }
}

export async function menuChecked(name: string): Promise<boolean | null> {
  try {
    const r = await osa(menuCheckScript(name));
    return r === "on" ? true : r === "off" ? false : null;
  } catch {
    return null;
  }
}
