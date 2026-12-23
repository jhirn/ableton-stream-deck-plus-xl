/**
 * The devices on the Insert page. The plugin ships Live's own (catalog.json); a scan writes the user's, plug-ins
 * included, to ~/Library/Application Support/Live Deck. The scan asks Live's browser over OSC and lets
 * tools/inventory.py sort the result, so it needs the source folder.
 */
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { EMPTY, type Catalog } from "../logic/catalog.js";
import type { Live } from "./live.js";

const USER = join(homedir(), "Library/Application Support/Live Deck/catalog.json");
const SHIPPED = fileURLToPath(new URL("../catalog.json", import.meta.url));
const SORTER = fileURLToPath(new URL("../../../tools/inventory.py", import.meta.url));
/** Places in Live's browser, and how deep to look. Drums lists the kits; the rack folders are sorted by sound. */
const ROOTS: [string, number][] = [["Instruments", 1], ["Drums", 1], ["Audio Effects", 1], ["MIDI Effects", 1], ["Plugins", 3],
  ["Instruments/Instrument Rack", 2], ["Audio Effects/Audio Effect Rack", 2], ["MIDI Effects/MIDI Effect Rack", 2]];
/** A path in the browser and where it came from: "Built-in" or a pack. */
type Found = [path: string, source: string];

export function readCatalog(log: (m: string) => void): Catalog {
  for (const f of [USER, SHIPPED]) {
    try {
      if (existsSync(f)) return { ...EMPTY, ...(JSON.parse(readFileSync(f, "utf8")) as Catalog) };
    } catch (e) { log(`catalog ${f}: ${String(e)}`); }
  }
  return EMPTY;
}

export const canScan = () => existsSync(SORTER);

/** Everything loadable below one place in Live's browser. */
function list(live: Live, root: string, depth: number): Promise<Found[]> {
  return new Promise((resolve, reject) => {
    const found: Found[] = [];
    const end = (f: () => void) => { clearTimeout(timer); live.osc.off("message", on); f(); };
    const on = (m: { address: string; args: unknown[] }) => {
      if (m.args[0] !== root) return;
      if (m.address === "/live/ext/browser/items") {
        for (let i = 1; i + 1 < m.args.length; i += 2) found.push([String(m.args[i]), String(m.args[i + 1])]);
      }
      if (m.address === "/live/ext/browser/list_done") {
        const n = Number(m.args[1]);
        end(() => (n === found.length ? resolve(found) : reject(new Error(`${root}: got ${found.length} of ${n}`))));
      }
    };
    const timer = setTimeout(() => end(() => reject(new Error(`no answer from Live for ${root}`))), 15_000);
    live.osc.on("message", on);
    live.osc.send("/live/ext/browser/list", root, depth);
  });
}

export async function scan(live: Live): Promise<void> {
  const found: Found[] = [];
  for (const [root, depth] of ROOTS) found.push(...await list(live, root, depth));
  await new Promise<void>((resolve, reject) => {
    const c = spawn("/usr/bin/python3", [SORTER, "--paths"], { stdio: ["pipe", "ignore", "pipe"] });
    let err = "";
    c.stderr.on("data", (d) => { err += String(d); });
    c.stdin.on("error", () => {});
    c.on("error", reject);
    c.on("close", (code) => (code === 0 ? resolve() : reject(new Error(err.trim().split("\n").pop() || `exit ${code}`))));
    c.stdin.end(JSON.stringify(found));
  });
}
