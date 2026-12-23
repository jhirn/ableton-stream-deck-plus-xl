import { test } from "node:test";
import assert from "node:assert/strict";
import { VOLUME_TICKS } from "../src/logic/scale.js";
import { dataUrl, dialSvg, esc, fitSize, keySvg, pickerTabs, wrap } from "../src/render/svg.js";
import { setTheme } from "../src/render/svg.js";
import { GLYPHS } from "../src/render/glyphs.js";
import { DEFAULT_THEME, parseTheme, themeNameIn } from "../src/render/theme.js";

const wellFormed = (svg: string) => {
  assert.ok(svg.startsWith("<svg") && svg.endsWith("</svg>"));
  const open = (svg.match(/<(text|g|svg)\b/g) ?? []).length;
  const close = (svg.match(/<\/(text|g|svg)>/g) ?? []).length;
  assert.equal(open, close);
};

test("keys: title, lit and glyph variants are valid SVG", () => {
  for (const m of [{ title: "PLAY", glyph: "play" as const, lit: true }, { title: "Audio Effect Rack", label: "3" },
    { blank: true }, { glyph: "right2" as const, dim: true, label: "1–6" }, { title: "<&>" }]) {
    wellFormed(keySvg(m));
  }
  assert.ok(keySvg({ title: "<&>" }).includes("&lt;&amp;&gt;"));
});

test("dials: value, bipolar, meter, rows", () => {
  wellFormed(dialSvg({ title: "VOL", owner: "Bass", value: "-6.0 dB", progress: 0.7, meter: { level: [0.95, 0.4], hold: [1, 0.5] }, ticks: VOLUME_TICKS }));
  wellFormed(dialSvg({ title: "PAN", value: "12L", progress: 0.3, bipolar: true }));
  wellFormed(dialSvg({ title: "Main", value: "", rows: [
    { label: "MAIN", value: "0.0 dB", progress: 0.85, active: true },
    { label: "CUE", value: "-inf dB", progress: 0, active: false }] }));
  assert.ok(dialSvg({ title: "x", value: "y", progress: NaN }).includes('width="0.0"'));
});

test("text fitting", () => {
  assert.ok(fitSize("A very long parameter name", 100, 28) < 28);
  assert.equal(fitSize("OK", 100, 28), 28);
  const w = wrap("Audio Effect Rack", 128, 30, 3);
  assert.ok(w.lines.length >= 2 && w.lines.length <= 3);
  assert.deepEqual(wrap("A\nB", 128, 30).lines, ["A", "B"]);
  assert.equal(esc(`"'`), "&quot;&apos;");
  assert.ok(dataUrl("<svg/>").startsWith("data:image/svg+xml"));
});

test("theme: roles become the theme's colours; ink contrasts with the fill", () => {
  const theme = parseTheme('<Theme><SurfaceBackground Value="#26383f" /><ChosenDefault Value="#ffc658" /></Theme>');
  assert.equal(theme.bg, "#26383f");
  assert.equal(theme.text, DEFAULT_THEME.text);                     // missing elements keep the default
  setTheme(theme);
  assert.ok(keySvg({ glyph: "loop", lit: true }).includes("#ffc658"));
  assert.ok(keySvg({ glyph: "loop" }).includes("#26383f"));
  setTheme(DEFAULT_THEME);
  for (const g of GLYPHS) {
    const svg = keySvg({ glyph: g });
    wellFormed(svg);
    assert.ok(!/undefined|NaN|\u0001/.test(svg), g);
  }
});

test("theme name: the length-prefixed string in Preferences.cfg, not a longer or shorter one", () => {
  const str = (s: string) => Buffer.concat([Buffer.from([s.length, 0, 0, 0]), Buffer.from(s, "utf16le")]);
  const cfg = Buffer.concat([Buffer.from("xx"), str("Riparian Valley"), str("Riparian"), Buffer.from("yy")]);
  assert.equal(themeNameIn(cfg, ["Immaterial", "Riparian"]), "Riparian");
  assert.equal(themeNameIn(cfg, ["Immaterial"]), null);
});

test("timeline: the bar fills up to the playhead; the start triangle stays inside the strip", () => {
  const at = (playhead: number, start: number) => dialSvg({ title: "Playhead", value: "",
    timeline: { start, end: 100, playhead, loop: { start: 0, end: 10, on: false }, markers: [50] } });
  assert.match(at(50, 0), /<rect x="15\.0" y="78" width="85\.0" height="8" fill="#00d38d"/);
  assert.match(at(0, 0), /<path d="M20\.0 68 /);
  assert.match(at(0, 100), /<path d="M180\.0 68 /);
});

test("track picker: returns and Main always at the right end, a gap before them, tracks shrink to fit", () => {
  for (const n of [1, 4, 8, 12, 17, 30, 45, 120]) for (const pinned of [1, 3, 7, 13]) for (let index = 0; index < n + pinned; index++) {
    const at = `${n} tracks, ${pinned} pinned, ${index} selected`;
    const tabs = pickerTabs(n + pinned, pinned, index), left = tabs.filter((t) => t.i < n), right = tabs.filter((t) => t.i >= n);
    assert.equal(right.length, pinned, at);
    assert.equal(right.at(-1)!.x + right.at(-1)!.w, 196, at);
    assert.ok(tabs.some((t) => t.i === index), at);
    assert.ok(tabs.every((t, k) => t.w >= 2 && (!k || t.x > tabs[k - 1].x + tabs[k - 1].w)), at);
    if (left.length) assert.ok(left[0].x === 4 && right[0].x - left.at(-1)!.x - left.at(-1)!.w >= 10, at);
    if (n <= 30 && pinned <= 7) assert.equal(left.length, n, at);
  }
  assert.equal(pickerTabs(5, 3, 0)[1].w, 13);
});
