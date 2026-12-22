// Bundle src/plugin.ts -> io.github.livedeck.sdPlugin/bin/plugin.js (ESM, Node 20+), and copy the Live control
// surface (live/AbletonOSC + our extension) into io.github.livedeck.sdPlugin/remote-script/LiveDeck, which the
// plugin installs into Live's User Library on first run.
import { build } from "esbuild";
import { cpSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { basename } from "node:path";

const plugin = "io.github.livedeck.sdPlugin";
const out = `${plugin}/bin`;
mkdirSync(out, { recursive: true });
await build({
  entryPoints: ["src/plugin.ts"],
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node20",
  outfile: `${out}/plugin.js`,
  sourcemap: process.argv.includes("--dev") ? "inline" : false,
  logLevel: "info",
  banner: { js: "import { createRequire } from 'module'; const require = createRequire(import.meta.url);" },
});
writeFileSync(`${out}/package.json`, JSON.stringify({ type: "module" }));

const SKIP = new Set(["logs", "__pycache__", "tests", "client", "run-console.py", ".gitignore", "CONTRIBUTING.md"]);
const script = `${plugin}/remote-script/LiveDeck`;
rmSync(`${plugin}/remote-script`, { recursive: true, force: true });
cpSync("../live/AbletonOSC", script, { recursive: true, filter: (src) => !SKIP.has(basename(src)) && !src.endsWith(".pyc") });
console.log(`Copied the Live control surface to ${script}`);
