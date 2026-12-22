/**
 * PNGs for the profile's own Stream Deck keys (page switches, folders), drawn by the same renderer as the
 * plugin's keys. Called by tools/build_profile.py:
 *   node --import tsx scripts/native-icons.ts <models.json> <outdir> [--default-theme]
 * models.json: { "<name>": KeyModel }. Uses Live's current theme and font, unless --default-theme (published build).
 * Needs rsvg-convert (brew install librsvg).
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { findUserLibrary } from "../src/live/installer.js";
import { keySvg, setTheme, type KeyModel } from "../src/render/svg.js";
import { loadFont } from "../src/render/text.js";
import { readLiveLook } from "../src/render/theme.js";

const [models, out, flag] = process.argv.slice(2);
const look = flag === "--default-theme" ? null : readLiveLook(findUserLibrary());
if (look) {
  setTheme(look.theme);
  loadFont(look.font);
}
mkdirSync(out, { recursive: true });
const all = Object.entries(JSON.parse(readFileSync(models, "utf8")) as Record<string, KeyModel>);
for (const [name, m] of all) execFileSync("rsvg-convert", ["-o", join(out, `${name}.png`)], { input: keySvg(m) });
console.log(`${all.length} key images, theme: ${look?.name ?? "default"}`);
