/**
 * Colours and font from the Live theme in use, so the deck looks like Live's own controls.
 *
 * Live's API doesn't expose the theme. Its name is in Preferences.cfg (binary: a length-prefixed UTF-16 string)
 * and the colours are in the theme's .ask file (XML) in the app bundle or the User Library. The font is read from
 * the installed app too; nothing of Live's is shipped with the plugin.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";

/** Colour roles -> element of the theme file. */
const ROLES = {
  bg: "SurfaceBackground", inset: "ControlBackground", line: "SurfaceHighlight", text: "ControlForeground",
  dim: "TextDisabled", ink: "ControlOnForeground", on: "ChosenDefault", alt: "ChosenAlternative",
  play: "ChosenPlay", rec: "ChosenRecord", solo: "ChosenPreListen", alert: "ChosenAlert", range: "RangeDefault",
  freeze: "FreezeColor", meterLow: "BelowZeroDecibel2", meterMid: "BelowZeroDecibel1", meterHigh: "ZeroDecibel",
} as const;
export type Role = keyof typeof ROLES;
export type Theme = Record<Role, string>;

/** Used until a theme is found (and for the published icons): a neutral dark grey. */
export const DEFAULT_THEME: Theme = {
  bg: "#363636", inset: "#1e1e1e", line: "#464646", text: "#b5b5b5", dim: "#757575", ink: "#070707",
  on: "#ffad56", alt: "#03c3d5", play: "#00d38d", rec: "#ff5559", solo: "#3c6ab6", alert: "#e76942",
  range: "#03c3d5", freeze: "#4391e6", meterLow: "#00f758", meterMid: "#ffd100", meterHigh: "#ff0a0a",
};

export function parseTheme(xml: string): Theme {
  const out = { ...DEFAULT_THEME };
  for (const role of Object.keys(ROLES) as Role[]) {
    const m = new RegExp(`<${ROLES[role]}\\s+Value="(#[0-9a-fA-F]{6})`).exec(xml);   // the first is the standard meter
    if (m) out[role] = m[1].toLowerCase();
  }
  return out;
}

/** The theme name in Preferences.cfg: the first length-prefixed string that names a theme we have a file for. */
export function themeNameIn(cfg: Buffer, names: string[]): string | null {
  let best: { at: number; name: string } | null = null;
  for (const name of names) {
    const len = Buffer.alloc(4);
    len.writeUInt32LE(name.length);
    const at = cfg.indexOf(Buffer.concat([len, Buffer.from(name, "utf16le")]));
    if (at >= 0 && (!best || at < best.at)) best = { at, name };
  }
  return best?.name ?? null;
}

const list = (dir: string): string[] => {
  try { return readdirSync(dir).map((f) => join(dir, f)); } catch { return []; }
};
const mtime = (f: string): number => { try { return statSync(f).mtimeMs; } catch { return 0; } };
const newest = (files: string[]): string | null =>
  files.map((f) => ({ f, t: mtime(f) })).filter((x) => x.t > 0).sort((a, b) => b.t - a.t)[0]?.f ?? null;

/** Preferences.cfg of the Live version used last. */
export function preferencesFile(home = homedir()): string | null {
  return newest(list(join(home, "Library/Preferences/Ableton")).filter((d) => basename(d).startsWith("Live "))
    .map((d) => join(d, "Preferences.cfg")));
}

export interface LiveLook { name: string; theme: Theme; font: string | null }

export function readLiveLook(userLibrary: string, home = homedir()): LiveLook | null {
  const prefs = preferencesFile(home);
  const app = newest([...list("/Applications"), ...list(join(home, "Applications"))]
    .filter((f) => /\/Ableton Live .*\.app$/.test(f)));
  if (!prefs || !app) return null;
  const res = join(app, "Contents/App-Resources");
  const files = new Map<string, string>();
  for (const f of [...list(join(userLibrary, "Themes")), ...list(join(res, "Themes"))]) {
    if (f.endsWith(".ask")) files.set(basename(f, ".ask"), f);
  }
  const name = themeNameIn(readFileSync(prefs), [...files.keys()]);
  const font = join(res, "Fonts/AbletonSansSmall-Regular.ttf");
  return { name: name ?? "default", font: mtime(font) ? font : null,
    theme: name ? parseTheme(readFileSync(files.get(name)!, "utf8")) : DEFAULT_THEME };
}
