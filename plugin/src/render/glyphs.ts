/**
 * Key icons, drawn for this plugin in the manner of Live's own controls: flat, thin even strokes, square ends.
 * Each is centred on 0,0 in a box of about 60 units. `c` is the ink, `k` the key colour behind it.
 */
const line = (d: string, c: string, w = 4.5) =>
  `<path d="${d}" fill="none" stroke="${c}" stroke-width="${w}" stroke-linejoin="round"/>`;
const fill = (d: string, c: string) => `<path d="${d}" fill="${c}"/>`;
const rect = (x: number, y: number, w: number, h: number, c: string) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${c}"/>`;
const box = (x: number, y: number, w: number, h: number, c: string, s = 4.5, r = 2) =>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="none" stroke="${c}" stroke-width="${s}"/>`;
const dot = (x: number, y: number, r: number, c: string) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${c}"/>`;
const ring = (x: number, y: number, r: number, c: string, w = 4.5) =>
  `<circle cx="${x}" cy="${y}" r="${r}" fill="none" stroke="${c}" stroke-width="${w}"/>`;

const plusAt = (x: number, y: number, c: string) => line(`M${x - 8} ${y} H${x + 8} M${x} ${y - 8} V${y + 8}`, c);
const keyboard = (c: string, k: string, y = -18) =>
  rect(-30, y, 60, 36, c) + [-18, -6, 6, 18].map((x) => rect(x - 0.9, y + 4, 1.8, 28, k)).join("")
  + [-18, -6, 18].map((x) => rect(x - 4, y + 3, 8, 17, k)).join("");
const faders = (c: string) => [-20, 0, 20].map((x, i) =>
  line(`M${x} -26 V26`, c, 3.5) + rect(x - 8, [6, -14, -2][i], 16, 9, c)).join("");

const G = {
  // transport
  play: (c) => fill("M-19 -23 L23 0 L-19 23 Z", c),
  stop: (c) => rect(-19, -19, 38, 38, c),
  record: (c) => dot(0, 0, 20, c),
  "session-record": (c) => ring(0, 0, 17, c),
  plus: (c) => line("M-20 0 H20 M0 -20 V20", c),
  minus: (c) => line("M-20 0 H20", c),
  loop: (c) => line("M-6 17 H-22 a5 5 0 0 1 -5 -5 V-12 a5 5 0 0 1 5 -5 H22 a5 5 0 0 1 5 5 V12 a5 5 0 0 1 -5 5 H16", c) + fill("M-2 17 L14 6 V28 Z", c),
  "punch-in": (c) => line("M-28 -13 H-12 L12 13 H28", c),
  "punch-out": (c) => line("M-28 13 H-12 L12 -13 H28", c),
  metronome: (c) => ring(-15, 0, 10.5, c, 4) + dot(15, 0, 12.5, c),
  "start-point": (c) => rect(-20, -24, 4.5, 48, c) + fill("M-11 -20 L20 0 L-11 20 Z", c),
  "zoom-in": (c) => ring(-5, -5, 18, c) + line("M8 8 L25 25", c, 6) + line("M-14 -5 H4 M-5 -14 V4", c, 4),
  "zoom-out": (c) => ring(-5, -5, 18, c) + line("M8 8 L25 25", c, 6) + line("M-14 -5 H4", c, 4),
  zoom: (c) => ring(-6, -6, 16, c) + line("M6 6 L24 24", c, 6),
  follow: (c) => line("M-30 0 H-12", c) + fill("M-14 -11 L2 0 L-14 11 Z", c) + line("M9 0 H17 M23 0 H31", c),
  draw: (c) => fill("M-16 12 L-13 1 L9 -21 L18 -12 L-4 10 Z", c) + rect(-20, 18, 40, 4, c),
  "midi-keys": (c, k) => keyboard(c, k),
  capture: (c) => line("M-23 -10 V-20 H-11 M11 -20 H23 V-10 M23 10 V20 H11 M-11 20 H-23 V10", c),
  "automation-arm": (c) => ring(-14, 14, 8.5, c, 4) + ring(14, -14, 8.5, c, 4) + line("M-8 8 L8 -8", c, 4),
  "automation-mode": (c) => line("M-30 14 H-20 L-6 -13 L10 9 L20 -9 H30", c, 4) + dot(-20, 14, 6, c) + dot(-6, -13, 6, c) + dot(10, 9, 6, c) + dot(20, -9, 6, c),
  "re-enable-automation": (c) => line("M26 0 H-6", c) + fill("M-26 0 L-5 -13 V13 Z", c),
  "back-to-arranger": (c) => // clips in lanes, and an arrow back to them
    rect(-32, -20, 26, 9, c) + rect(-2, -20, 14, 9, c) + rect(-32, -5, 14, 9, c) + rect(-32, 10, 22, 9, c)
    + line("M28 -16 V2 a6 6 0 0 1 -6 6 H-2 M8 -4 L-4 8 L8 20", c, 5),
  "start-stop-sync": (c) => fill("M-28 -14 L-4 0 L-28 14 Z", c) + rect(6, -12, 24, 24, c),
  // editing
  undo: (c) => line("M-22 -8 H8 a14 14 0 0 1 14 14 V18", c) + line("M-9 -21 L-22 -8 L-9 5", c),
  redo: (c) => line("M22 -8 H-8 a14 14 0 0 0 -14 14 V18", c) + line("M9 -21 L22 -8 L9 5", c),
  history: (c) => line("M-20 -24 V20 H-6 M-20 -2 H-6", c) + rect(-26, -28, 30, 9, c) + rect(-4, -7, 28, 9, c) + rect(-4, 15, 28, 9, c),
  duplicate: (c, k) => box(-25, -23, 32, 32, c) + `<rect x="-9" y="-7" width="32" height="32" rx="2" fill="${k}" stroke="${c}" stroke-width="4.5"/>`,
  "new-midi": (c) => plusAt(-19, 0, c) + box(-2, -20, 32, 40, c, 4) + rect(4, -12, 12, 5, c) + rect(12, -3, 12, 5, c) + rect(6, 6, 14, 5, c),
  "new-audio": (c) => plusAt(-19, 0, c) + box(-2, -20, 32, 40, c, 4) + line("M5 -4 V4 M10.5 -10 V10 M16 -6 V6 M21.5 -12 V12", c, 3.2),
  freeze: (c) => [0, 60, 120].map((a) => `<g transform="rotate(${a})">${line("M0 -27 V27 M-7 -23 L0 -15 L7 -23 M-7 23 L0 15 L7 23", c, 3.6)}</g>`).join(""),
  flatten: (c) => line("M-26 18 H26 M0 -24 V6 M-10 -4 L0 7 L10 -4", c),
  color: (c) => [-1, 0, 1].flatMap((x) => [0, 1].map((y) => rect(x * 19 - 7.5, y * 19 - 17, 15, 15, c))).join(""),
  rename: (c) => line("M-26 -14 H2 M-12 -14 V18", c, 5) + line("M10 -23 H26 M10 23 H26 M18 -23 V23", c, 3.4),
  // navigation
  left: (c) => line("M8 -18 L-10 0 L8 18", c, 5),
  right: (c) => line("M-8 -18 L10 0 L-8 18", c, 5),
  left2: (c) => line("M-1 -18 L-19 0 L-1 18 M19 -18 L1 0 L19 18", c, 5),
  right2: (c) => line("M1 -18 L19 0 L1 18 M-19 -18 L-1 0 L-19 18", c, 5),
  up: (c) => line("M-18 8 L0 -10 L18 8", c, 5),
  down: (c) => line("M-18 -8 L0 10 L18 -8", c, 5),
  "move-left": (c) => line("M26 0 H-14 M-1 -13 L-14 0 L-1 13 M-25 -20 V20", c),
  "move-right": (c) => line("M-26 0 H14 M1 -13 L14 0 L1 13 M25 -20 V20", c),
  check: (c) => line("M-18 1 L-5 14 L19 -13", c, 6),
  // devices and browser
  power: (c) => line("M-11 -13 a17.5 17.5 0 1 0 22 0 M0 -24 V-2", c),
  window: (c) => box(-26, -20, 52, 40, c) + rect(-26, -20, 52, 10, c),
  windows: (c, k) => box(-28, -23, 40, 30, c) + rect(-28, -23, 40, 9, c)
    + `<rect x="-12" y="-7" width="40" height="30" rx="2" fill="${k}" stroke="${c}" stroke-width="4.5"/>` + rect(-12, -7, 40, 9, c),
  "hot-swap": (c) => line("M-22 -2 a22 20 0 0 1 38 -12 M22 2 a22 20 0 0 1 -38 12", c) + fill("M22 -25 V-6 H4 Z", c) + fill("M-22 25 V6 H-4 Z", c),
  macros: (c) => [-17, 17].flatMap((x) => [-15, 17].map((y) =>
    line(`M${x - 7} ${y + 8} a11 11 0 1 1 14 0 M${x} ${y} L${x + 6} ${y - 7}`, c, 3.6))).join(""),
  rack: (c) => box(-27, -21, 54, 42, c) + box(-16, -10, 13, 20, c, 3.6, 1) + box(5, -10, 13, 20, c, 3.6, 1),
  device: (c) => box(-28, -20, 56, 40, c) + rect(-28, -20, 56, 9, c) + ring(-11, 4, 6.5, c, 3.4) + ring(11, 4, 6.5, c, 3.4),
  insert: (c) => box(-28, -20, 38, 40, c) + rect(-28, -20, 38, 9, c) + line("M14 4 H32 M23 -5 V13", c),
  list: (c) => line("M-22 -14 H22 M-22 0 H22 M-22 14 H22", c),
  instruments: (c) => box(-28, -20, 56, 40, c) + line("M-14 3 V18 M0 3 V18 M14 3 V18 M-28 0 H28", c, 4),
  "audio-effects": (c) => [[-27, 5], [-18, 13], [-9, 22], [0, 10], [9, 26], [18, 14], [27, 6]].map(([x, h]) => line(`M${x} ${-h} V${h}`, c, 4)).join(""),
  "midi-effects": (c) => line("M-28 -16 H28 M-28 0 H28 M-28 16 H28", c, 3.2) + rect(-20, -21, 20, 10, c) + rect(4, -5, 18, 10, c) + rect(-12, 11, 22, 10, c),
  collapse: (c) => fill("M-18 -11 H18 L0 14 Z", c),
  delete: (c) => line("M-16 -16 L16 16 M16 -16 L-16 16", c, 5),
  rescan: (c) => line("M20 -10 A22 22 0 1 0 22 6", c) + fill("M24 -26 V-5 H4 Z", c),
  // modes
  main: (c) => line("M-27 -17 H27 M-27 0 H27 M-27 17 H27", c, 3) + rect(-27, -22, 25, 10, c) + rect(-6, -5, 33, 10, c) + rect(-18, 12, 22, 10, c),
  mixer: faders,
  clips: (c) => box(-27, -20, 54, 40, c) + fill("M-9 -11 L12 0 L-9 11 Z", c),
  track: (c) => box(-13, -28, 26, 56, c) + rect(-13, -28, 26, 11, c) + line("M0 -8 V20", c, 3.4) + rect(-7, 4, 14, 7, c),
  controls: (c) => box(-13, -28, 26, 56, c) + rect(-13, -28, 26, 11, c) + line("M0 -8 V20", c, 3.4) + rect(-7, 4, 14, 7, c),
  returns: (c) => line("M-26 -16 H10 a14 14 0 0 1 0 28 H-8", c) + fill("M-22 12 L-4 0 V24 Z", c),
  tracks: (c) => [-20, 0, 20].map((x) => box(x - 7, -22, 14, 44, c, 3.6, 1)).join(""),
  arrangement: (c) => line("M-24 -14 H24 M-24 0 H24 M-24 14 H24", c),
  session: (c) => line("M-14 -22 V22 M0 -22 V22 M14 -22 V22", c),
  browser: (c) => box(-27, -20, 54, 40, c) + rect(-27, -20, 17, 40, c),
} satisfies Record<string, (c: string, k: string) => string>;

export type Glyph = keyof typeof G;
export const GLYPHS = Object.keys(G) as Glyph[];

export function glyph(g: Glyph, ink: string, key: string, cx: number, cy: number, scale = 1): string {
  return `<g transform="translate(${cx} ${cy}) scale(${scale})">${(G[g] as (c: string, k: string) => string)(ink, key)}</g>`;
}
