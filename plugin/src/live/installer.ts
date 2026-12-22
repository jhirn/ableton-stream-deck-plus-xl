/**
 * Installs the bundled Live control surface (AbletonOSC + the Live Deck extension) into Live's User Library
 * Remote Scripts folder on first run and after plugin updates. Overwrites only when the bundled version is newer.
 */
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export const SCRIPT_NAME = "LiveDeck";

export interface InstallResult {
  status: "installed" | "updated" | "current" | "newer-installed" | "error";
  version: string;
  target: string;
  installedVersion?: string;
  error?: string;
}

/** The User Library from Live's Library.cfg (`<UserLibrary>`: ProjectPath + ProjectName). */
export function parseLibraryCfg(xml: string): string | null {
  const block = /<UserLibrary>([\s\S]*?)<\/UserLibrary>/.exec(xml)?.[1];
  if (!block) return null;
  const attr = (tag: string) => new RegExp(`<${tag}\\s+Value="([^"]*)"`).exec(block)?.[1];
  const path = attr("ProjectPath"), name = attr("ProjectName");
  if (!path) return null;
  return join(decodeXml(path), decodeXml(name ?? "User Library"));
}

function decodeXml(s: string): string {
  return s.replace(/&(amp|lt|gt|quot|apos);/g, (_, e) => ({ amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" })[e as string]!);
}

/** The newest Library.cfg among Live's preference folders (the Live version used last). */
export function findUserLibrary(prefsDir = join(homedir(), "Library/Preferences/Ableton"), home = homedir()): string {
  let best: { mtime: number; lib: string } | null = null;
  let dirs: string[] = [];
  try {
    dirs = readdirSync(prefsDir).filter((d) => d.startsWith("Live "));
  } catch {
    // no Live preferences: fall back to the default location
  }
  for (const d of dirs) {
    const cfg = join(prefsDir, d, "Library.cfg");
    try {
      const mtime = statSync(cfg).mtimeMs;
      const lib = parseLibraryCfg(readFileSync(cfg, "utf8"));
      if (lib && (!best || mtime > best.mtime)) best = { mtime, lib };
    } catch {
      // folder without a Library.cfg
    }
  }
  return best?.lib ?? join(home, "Music/Ableton/User Library");
}

/** Compare dotted versions numerically: 1 if a > b, -1 if a < b, 0 if equal. */
export function compareVersions(a: string, b: string): number {
  const pa = a.split(/[.-]/).map((x) => parseInt(x, 10) || 0), pb = b.split(/[.-]/).map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return d > 0 ? 1 : -1;
  }
  return 0;
}

export function scriptVersion(dir: string): string | null {
  try {
    return String(JSON.parse(readFileSync(join(dir, "livedeck.json"), "utf8")).version);
  } catch {
    return null;
  }
}

/** Copy `bundled` to <User Library>/Remote Scripts/LiveDeck unless the installed copy is as new. Keeps its logs. */
export function installRemoteScript(bundled: string, userLibrary = findUserLibrary()): InstallResult {
  const target = join(userLibrary, "Remote Scripts", SCRIPT_NAME);
  const version = scriptVersion(bundled) ?? "0";
  try {
    const installed = existsSync(target) ? scriptVersion(target) : null;
    if (installed !== null) {
      const cmp = compareVersions(version, installed);
      if (cmp === 0) return { status: "current", version, target, installedVersion: installed };
      if (cmp < 0) return { status: "newer-installed", version, target, installedVersion: installed };
    }
    mkdirSync(join(userLibrary, "Remote Scripts"), { recursive: true });
    const tmp = `${target}.installing-${process.pid}`;
    rmSync(tmp, { recursive: true, force: true });
    cpSync(bundled, tmp, { recursive: true });
    if (existsSync(target)) {
      if (existsSync(join(target, "logs"))) renameSync(join(target, "logs"), join(tmp, "logs"));
      rmSync(target, { recursive: true, force: true });
    }
    renameSync(tmp, target);
    return { status: installed === null ? "installed" : "updated", version, target, installedVersion: installed ?? undefined };
  } catch (e) {
    return { status: "error", version, target, error: e instanceof Error ? e.message : String(e) };
  }
}

/** What the deck shows until Live runs the current script. */
export function setupMessage(r: InstallResult): string | null {
  switch (r.status) {
    case "installed":
      return "Restart Live, then pick LiveDeck in Settings › Link, Tempo & MIDI › Control Surface (Input and Output: None).";
    case "updated":
      return "LiveDeck control surface updated: restart Live to load it.";
    case "error":
      return `Couldn't install the LiveDeck control surface (${r.error}). See live/README.md to install it by hand.`;
    default:
      return null;
  }
}
