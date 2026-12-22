/** Writes the plugin's icons (action list, default key images, plugin/category icons) as SVG. */
import { mkdirSync, writeFileSync } from "node:fs";
import { dialSvg, keySvg, type KeyModel } from "../src/render/svg.js";

const ROOT = "io.github.livedeck.sdPlugin/imgs";
const W = "#ffffff";

/** Monochrome white glyphs on transparent, 20×20 viewBox (action list). */
const LIST: Record<string, string> = {
  "song-dial": `<circle cx="10" cy="10" r="7" fill="none" stroke="${W}" stroke-width="2"/><path d="M10 10 L10 4" stroke="${W}" stroke-width="2"/>`,
  "mixer-dial": `<path d="M5 3 V17 M10 3 V17 M15 3 V17" stroke="${W}" stroke-width="1.5"/><rect x="3" y="11" width="4" height="3" fill="${W}"/><rect x="8" y="6" width="4" height="3" fill="${W}"/><rect x="13" y="9" width="4" height="3" fill="${W}"/>`,
  "main-cue-dial": `<path d="M3 7 H17 M3 13 H17" stroke="${W}" stroke-width="2"/><circle cx="12" cy="7" r="2" fill="${W}"/><circle cx="7" cy="13" r="2" fill="${W}"/>`,
  "param-dial": `<circle cx="10" cy="10" r="7" fill="none" stroke="${W}" stroke-width="2" stroke-dasharray="30 14"/><circle cx="10" cy="10" r="2" fill="${W}"/>`,
  "meter-dial": `<path d="M3 15 A8 8 0 0 1 17 15" fill="none" stroke="${W}" stroke-width="2"/><path d="M10 16 L14 8" stroke="${W}" stroke-width="2"/>`,
  transport: `<path d="M5 4 L16 10 L5 16 Z" fill="${W}"/>`,
  command: `<rect x="3" y="3" width="14" height="14" rx="3" fill="none" stroke="${W}" stroke-width="2"/><circle cx="10" cy="10" r="2" fill="${W}"/>`,
  track: `<rect x="3" y="5" width="6" height="10" rx="1" fill="${W}"/><rect x="11" y="5" width="6" height="10" rx="1" fill="none" stroke="${W}" stroke-width="1.5"/>`,
  "block-nav": `<path d="M8 4 L3 10 L8 16 M17 4 L12 10 L17 16" fill="none" stroke="${W}" stroke-width="2"/>`,
  device: `<rect x="2" y="5" width="16" height="10" rx="2" fill="none" stroke="${W}" stroke-width="2"/><circle cx="7" cy="10" r="2" fill="${W}"/><circle cx="13" cy="10" r="2" fill="${W}"/>`,
  bank: `<rect x="3" y="4" width="14" height="3" fill="${W}"/><rect x="3" y="9" width="14" height="3" fill="${W}" opacity=".6"/><rect x="3" y="14" width="14" height="3" fill="${W}" opacity=".3"/>`,
  "track-edit": `<circle cx="6" cy="7" r="3" fill="${W}"/><circle cx="14" cy="7" r="3" fill="${W}" opacity=".6"/><circle cx="10" cy="14" r="3" fill="${W}" opacity=".3"/>`,
  loader: `<path d="M10 3 V13 M5 9 L10 14 L15 9 M4 17 H16" fill="none" stroke="${W}" stroke-width="2"/>`,
};

const KEYS: Record<string, KeyModel | "dial"> = {
  "song-dial": "dial", "mixer-dial": "dial", "meter-dial": "dial", "main-cue-dial": "dial", "param-dial": "dial",
  transport: { glyph: "play" }, command: { glyph: "list" }, track: { title: "1", lit: true },
  "block-nav": { glyph: "right" }, device: { glyph: "device" }, bank: { title: "Bank" },
  loader: { glyph: "insert" }, "track-edit": { glyph: "color" },
};

const svg = (inner: string, size = 20) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 20 20">${inner}</svg>`;

mkdirSync(`${ROOT}/actions`, { recursive: true });
mkdirSync(`${ROOT}/plugin`, { recursive: true });
for (const [name, inner] of Object.entries(LIST)) {
  writeFileSync(`${ROOT}/actions/${name}.svg`, svg(inner));
  const k = KEYS[name];
  writeFileSync(`${ROOT}/actions/${name}-key.svg`, k === "dial"
    ? dialSvg({ title: name.replace("-dial", ""), value: "Live Deck", progress: 0.6 })
    : keySvg(k));
}
writeFileSync(`${ROOT}/plugin/category.svg`, svg(`<circle cx="10" cy="10" r="7.5" fill="none" stroke="${W}" stroke-width="2"/><path d="M7 6 L14 10 L7 14 Z" fill="${W}"/>`, 28));
// marketplace.png comes from tools/plugin_icon.py (PNG required)
console.log("icons written to", ROOT);
